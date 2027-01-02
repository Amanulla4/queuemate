const crypto = require('crypto');
const { runQuery, getQuery, allQuery, batch } = require('./db');
const { now, TZ } = require('./time');
const google = require('./google');

// Saves each business's visits to its own Google Sheet every night: one tab per month and one with
// totals. Once a month, names and phone numbers of finished months are deleted here, after checking
// that they are in the sheet. A deleted ("closed") month is never written again, because that would
// empty it in the sheet too.

const { SheetError } = google;
const TOTALS = 'Monthly totals';
const CLOSING_DAY = 5; // leaves the owner some days to correct last month's bookings
const DAYS_WITHOUT_SHEET = 30;

const isMonth = (value) => typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
const monthName = (month) => new Date(`${month}-01T00:00:00Z`)
  .toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthBefore = (month) => {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

// The database stores times in UTC
const localTime = (value) => new Date(`${value.replace(' ', 'T')}Z`)
  .toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ });

const WAITED = '(julianday(called_at) - julianday(created_at)) * 1440';
const SERVED = "CASE WHEN status = 'completed' THEN (julianday(completed_at) - julianday(called_at)) * 1440 END";
const HEADER = ['Date', 'Time', 'Type', 'Token', 'Customer', 'Booking phone', 'Service', 'Staff', 'Status', 'Waited (minutes)', 'Served in (minutes)'];

// Queue phone numbers stay out: customers are told theirs is only used for messages about their turn.
// Booking numbers go in, because the owner would otherwise lose them when the month is deleted here.
const monthRows = async (businessId, month) => {
  const walkIns = await allQuery(
    `SELECT token_date AS date, created_at, token_number, customer_name, status, ${WAITED} AS waited, ${SERVED} AS served
     FROM queue_tokens WHERE business_id = ? AND substr(token_date, 1, 7) = ?`,
    [businessId, month]
  );
  const bookings = await allQuery(
    `SELECT a.date, substr(a.time, 1, 5) AS time, a.customer_name, a.customer_phone, a.status, s.name AS service, st.name AS staff
     FROM appointments a LEFT JOIN services s ON s.id = a.service_id LEFT JOIN staff st ON st.id = a.staff_id
     WHERE a.business_id = ? AND substr(a.date, 1, 7) = ?`,
    [businessId, month]
  );
  const round = (n) => (n === null ? '' : Math.round(n));
  return [
    ...walkIns.map((w) => [w.date, localTime(w.created_at), 'Walk-in', w.token_number, w.customer_name || '', '', '', '', w.status, round(w.waited), round(w.served)]),
    ...bookings.map((b) => [b.date, b.time, 'Booking', '', b.customer_name, b.customer_phone || '', b.service || '', b.staff || '', b.status, '', '']),
  ].sort((a, b) => `${a[0]} ${a[1]}`.localeCompare(`${b[0]} ${b[1]}`));
};

const TOTALS_HEADER = ['Month', 'Walk-ins', 'Walk-ins served', 'Skipped', 'Left or removed', 'Average wait (minutes)',
  'Bookings', 'Bookings completed', 'Bookings cancelled', 'No-shows'];
const totalRows = async (businessId) => {
  const walkIns = await allQuery(
    `SELECT substr(token_date, 1, 7) AS month, COUNT(*) AS total, SUM(status = 'completed') AS completed,
       SUM(status = 'skipped') AS skipped, SUM(status = 'cancelled') AS cancelled, AVG(${WAITED}) AS waited
     FROM queue_tokens WHERE business_id = ? GROUP BY month`, [businessId]
  );
  // Future months come later, when they have started
  const bookings = await allQuery(
    `SELECT substr(date, 1, 7) AS month, COUNT(*) AS total, SUM(status = 'completed') AS completed,
       SUM(status = 'cancelled') AS cancelled, SUM(status = 'no-show') AS missed
     FROM appointments WHERE business_id = ? AND substr(date, 1, 7) <= ? GROUP BY month`, [businessId, now().date.slice(0, 7)]
  );
  const months = [...new Set([...walkIns, ...bookings].map((r) => r.month))].filter(Boolean).sort();
  return months.map((month) => {
    const w = walkIns.find((r) => r.month === month) || { total: 0, completed: 0, skipped: 0, cancelled: 0, waited: null };
    const b = bookings.find((r) => r.month === month) || { total: 0, completed: 0, cancelled: 0, missed: 0 };
    return [monthName(month), w.total, w.completed, w.skipped, w.cancelled, w.waited === null ? '' : Math.round(w.waited),
      b.total, b.completed, b.cancelled, b.missed];
  });
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Text is sent as plain text, so a customer name like "=SUM(A1)" can never run as a formula
const toCell = (value) => {
  if (value === '') return {};
  if (typeof value === 'number') return { userEnteredValue: { numberValue: value } };
  if (DATE.test(value)) {
    return {
      userEnteredValue: { numberValue: Date.parse(value) / 86400000 + 25569 }, // days since 30 December 1899
      userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd mmm yyyy' }, horizontalAlignment: 'LEFT' },
    };
  }
  return { userEnteredValue: { stringValue: value } };
};
const headerCell = (value) => ({
  userEnteredValue: { stringValue: value },
  userEnteredFormat: { textFormat: { bold: true }, wrapStrategy: 'WRAP', backgroundColor: { red: 0.88, green: 0.9, blue: 1 } },
});

// The steps that fill one tab. Google does all steps of a save together or none of them.
const fillTab = (tabs, title, header, rows) => {
  const tab = tabs.find((t) => t.title === title);
  const sheetId = tab ? tab.sheetId : crypto.randomInt(1, 2 ** 31 - 1);
  const size = {
    rowCount: Math.max(rows.length + 20, tab?.gridProperties?.rowCount || 0),
    columnCount: Math.max(header.length, tab?.gridProperties?.columnCount || 0),
    frozenRowCount: 1,
  };
  const columns = { sheetId, startColumnIndex: 0, endColumnIndex: header.length };
  return [
    tab
      ? { updateSheetProperties: { properties: { sheetId, gridProperties: size }, fields: 'gridProperties(rowCount,columnCount,frozenRowCount)' } }
      : { addSheet: { properties: { sheetId, title, gridProperties: size } } },
    { updateCells: { range: columns, fields: 'userEnteredValue' } }, // empties the old rows
    {
      updateCells: {
        start: { sheetId, rowIndex: 0, columnIndex: 0 },
        rows: [{ values: header.map(headerCell) }, ...rows.map((row) => ({ values: row.map(toCell) }))],
        fields: 'userEnteredValue,userEnteredFormat',
      },
    },
  ];
};

const monthOf = (date) => date.slice(0, 7);
const daysBefore = (date, days) => new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10);

// Months up to this one that have visits and are not closed
const openMonths = async (businessId, last) => (await allQuery(
  `SELECT DISTINCT month FROM (
     SELECT substr(token_date, 1, 7) AS month FROM queue_tokens WHERE business_id = :id
     UNION SELECT substr(date, 1, 7) FROM appointments WHERE business_id = :id)
   WHERE month <= :last AND month > COALESCE((SELECT closed_month FROM businesses WHERE id = :id), '')
   ORDER BY month`,
  { id: businessId, last }
)).map((r) => r.month);

const getConnection = (businessId) => getQuery(
  'SELECT id, business_name, sheet_id, google_permission, closed_month FROM businesses WHERE id = ?', [businessId]
);

// Writes the months and returns what was written, for checking
const write = async (call, business, months) => {
  const file = await call(`/${business.sheet_id}?fields=sheets.properties`);
  const tabs = (file.sheets || []).map((s) => s.properties);
  const requests = fillTab(tabs, TOTALS, TOTALS_HEADER, await totalRows(business.id));
  const written = [];
  for (const month of months) {
    if (business.closed_month && month <= business.closed_month) continue;
    const rows = await monthRows(business.id, month);
    written.push({ month, rows });
    requests.push(...fillTab(tabs, monthName(month), HEADER, rows));
  }
  await call(`/${business.sheet_id}:batchUpdate`, { requests });
  await runQuery(
    'UPDATE businesses SET sheet_saved_at = CURRENT_TIMESTAMP, sheet_error = NULL WHERE id = ? AND sheet_id = ?',
    [business.id, business.sheet_id]
  );
  return written;
};

const saveMonths = async (businessId, months) => {
  const business = await getConnection(businessId);
  return write(await google.openSheets(business.google_permission), business, months);
};

// Reads a saved month back. True only if every customer and phone number is really in the sheet.
const isInSheet = async (call, sheetId, { month, rows }) => {
  const range = encodeURIComponent(`'${monthName(month)}'!E2:F`);
  const { values = [] } = await call(`/${sheetId}/values/${range}`);
  return rows.every((row, i) => (values[i]?.[0] || '') === row[4] && (values[i]?.[1] || '') === row[5])
    && values.length <= rows.length;
};

// Deletes names and phone numbers up to and including this month. The visits stay, for the counts.
const closeMonth = (businessId, month) => batch([
  {
    sql: `UPDATE queue_tokens SET customer_name = NULL, customer_phone = NULL, key_hash = NULL
          WHERE business_id = ? AND substr(token_date, 1, 7) <= ?`,
    args: [businessId, month],
  },
  {
    sql: "UPDATE appointments SET customer_name = '', customer_phone = NULL WHERE business_id = ? AND substr(date, 1, 7) <= ?",
    args: [businessId, month],
  },
  {
    sql: 'UPDATE businesses SET closed_month = ? WHERE id = ? AND (closed_month IS NULL OR closed_month < ?)',
    args: [month, businessId, month],
  },
]);

// One business in the nightly run
const saveAndClose = async (businessId, today) => {
  const business = await getConnection(businessId);
  const call = await google.openSheets(business.google_permission);
  const written = await write(call, business, await openMonths(businessId, monthOf(daysBefore(today, 1))));
  if (Number(today.slice(8)) < CLOSING_DAY) return;
  for (const month of written) {
    if (month.month >= monthOf(today)) break;
    if (!(await isInSheet(call, business.sheet_id, month))) {
      throw new SheetError(`${monthName(month.month)} could not be checked in your sheet, so nothing was deleted from QueueMate.`);
    }
    await closeMonth(businessId, month.month);
  }
};

// Runs every night after midnight. Each business is done once per day, so calling this again does nothing.
const nightly = async () => {
  const today = now().date;
  const due = 'sheet_id IS NOT NULL AND (sheet_day IS NULL OR sheet_day < ?)';
  for (const { id } of await allQuery(`SELECT id FROM businesses WHERE ${due}`, [today])) {
    const claimed = await runQuery(`UPDATE businesses SET sheet_day = ? WHERE id = ? AND ${due}`, [today, id, today]);
    if (!claimed.changes) continue;
    try {
      await saveAndClose(id, today);
    } catch (err) {
      if (!(err instanceof SheetError)) console.error(`Saving the sheet of business ${id}:`, err.message);
      await runQuery('UPDATE businesses SET sheet_error = ? WHERE id = ?', [
        err instanceof SheetError ? err.message : 'The last save did not work. It will be tried again tonight.', id,
      ]);
    }
  }

  // Without a sheet, a month is deleted 30 days after it has ended
  const last = monthBefore(monthOf(daysBefore(today, DAYS_WITHOUT_SHEET)));
  const rest = await allQuery(
    "SELECT id FROM businesses WHERE sheet_id IS NULL AND COALESCE(closed_month, '') < ?", [last]
  );
  for (const { id } of rest) await closeMonth(id, last);
};

// ---- Connecting ----

const useSheet = async (businessId, sheetId, permission) => {
  const before = await getConnection(businessId);
  const set = (id, value) => runQuery(
    'UPDATE businesses SET sheet_id = ?, google_permission = ? WHERE id = ?', [id, value, businessId]
  );
  try {
    await set(sheetId, permission);
  } catch (err) {
    if (!err.message.includes('UNIQUE')) throw err;
    throw new SheetError('This sheet already belongs to another business. Please use a new one.');
  }
  try {
    await saveMonths(businessId, [...new Set([...await openMonths(businessId, monthOf(now().date)), monthOf(now().date)])]);
  } catch (err) {
    await set(before.sheet_id, before.google_permission);
    throw err;
  }
};

// After "Connect with Google": keep writing to the earlier sheet if it can still be opened, else make one
const connectGoogle = async (businessId, permission) => {
  const business = await getConnection(businessId);
  const call = await google.openSheets(permission);
  let sheetId = null;
  if (business.sheet_id) {
    try {
      await call(`/${business.sheet_id}?fields=spreadsheetId`);
      sheetId = business.sheet_id;
    } catch (err) {
      if (!(err instanceof SheetError)) throw err;
    }
  }
  if (!sheetId) {
    sheetId = (await call('', {
      properties: { title: `QueueMate records - ${business.business_name}` },
      sheets: [{ properties: { title: TOTALS } }], // instead of an empty "Sheet1"
    })).spreadsheetId;
  }
  await useSheet(businessId, sheetId, permission);
};

const disconnect = async (businessId) => {
  const { google_permission: permission } = await getConnection(businessId);
  await runQuery(
    `UPDATE businesses SET sheet_id = NULL, google_permission = NULL, sheet_day = NULL, sheet_saved_at = NULL,
       sheet_error = NULL WHERE id = ?`,
    [businessId]
  );
  if (permission) await google.revoke(permission);
};

const status = async (businessId) => {
  const row = await getQuery(
    'SELECT sheet_id, google_permission, sheet_saved_at, sheet_error, closed_month FROM businesses WHERE id = ?', [businessId]
  );
  return {
    canLogin: google.canLogin,
    email: google.serviceEmail,
    url: row.sheet_id ? `https://docs.google.com/spreadsheets/d/${row.sheet_id}/edit` : null,
    withGoogle: !!row.google_permission,
    savedAt: row.sheet_saved_at,
    error: row.sheet_error,
    closedMonth: row.closed_month,
  };
};

const sheetIdFrom = (link) => (
  typeof link === 'string' && link.length < 500
    ? (link.trim().match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:[/?#]|$)/) || [])[1] || null
    : null
);

module.exports = { SheetError, isMonth, saveMonths, nightly, useSheet, connectGoogle, disconnect, status, sheetIdFrom, monthName };
