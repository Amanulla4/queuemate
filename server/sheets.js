const crypto = require('crypto');
const { runQuery, getQuery, allQuery } = require('./db');
const { now, TZ } = require('./time');

// Saves each business's visits to its own Google Sheet: one tab per month and one with totals.
// A month is always written again in full, so saving twice never makes double rows.

const API = process.env.GOOGLE_SHEETS_URL || 'https://sheets.googleapis.com/v4/spreadsheets';
const TOTALS = 'Monthly totals';

// The key file of the Google service account, pasted into one setting
let account = null;
if (process.env.GOOGLE_SERVICE_ACCOUNT) {
  try {
    const { client_email: email, private_key: key, token_uri: tokenUrl } = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT);
    if (email && key && tokenUrl) account = { email, key, tokenUrl };
  } catch {
    account = null;
  }
  if (!account) console.error('GOOGLE_SERVICE_ACCOUNT is not a complete key file');
}

// An error with a message the owner can act on
class SheetError extends Error {}

const request = async (url, options) => {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new SheetError('Google did not answer. Please try again in a few minutes.');
  }
};

let access = { token: null, until: 0 };
const getAccess = async () => {
  const seconds = Math.floor(Date.now() / 1000);
  if (access.until > seconds + 60) return access.token;
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claim = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: account.email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: account.tokenUrl,
    iat: seconds, exp: seconds + 3600,
  })}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(claim), account.key).toString('base64url');
  const res = await request(account.tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claim}.${signature}` }),
  });
  if (!res.ok) throw new SheetError('Google does not accept the QueueMate key. It has to be set up again.');
  const data = await res.json();
  access = { token: data.access_token, until: seconds + data.expires_in };
  return access.token;
};

const google = async (path, body) => {
  const res = await request(`${API}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${await getAccess()}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (res.ok) return res.json();
  if (res.status === 403) {
    const reason = await res.text();
    if (/SERVICE_DISABLED|has not been used in project/.test(reason)) {
      throw new SheetError('The Google Sheets API is not turned on in the Google Cloud project yet.');
    }
    throw new SheetError(`QueueMate may not write to this sheet. Share it with ${account.email} as Editor.`);
  }
  if (res.status === 404) throw new SheetError('This sheet was not found. Please check the link.');
  if (res.status === 400) throw new SheetError('Google could not save to this file. Please use a normal Google Sheet, not an uploaded Excel file.');
  if (res.status === 429) throw new SheetError('Google is busy. Please try again in a few minutes.');
  throw new Error(`Google Sheets answered ${res.status}`);
};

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
const HEADER = ['Date', 'Time', 'Type', 'Token', 'Customer', 'Service', 'Staff', 'Status', 'Waited (minutes)', 'Served in (minutes)'];

// Phone numbers stay out: customers are told theirs is only used for messages about their turn
const monthRows = async (businessId, month) => {
  const walkIns = await allQuery(
    `SELECT token_date AS date, created_at, token_number, customer_name, status, ${WAITED} AS waited, ${SERVED} AS served
     FROM queue_tokens WHERE business_id = ? AND substr(token_date, 1, 7) = ?`,
    [businessId, month]
  );
  const bookings = await allQuery(
    `SELECT a.date, substr(a.time, 1, 5) AS time, a.customer_name, a.status, s.name AS service, st.name AS staff
     FROM appointments a LEFT JOIN services s ON s.id = a.service_id LEFT JOIN staff st ON st.id = a.staff_id
     WHERE a.business_id = ? AND substr(a.date, 1, 7) = ?`,
    [businessId, month]
  );
  const round = (n) => (n === null ? '' : Math.round(n));
  return [
    ...walkIns.map((w) => [w.date, localTime(w.created_at), 'Walk-in', w.token_number, w.customer_name || '', '', '', w.status, round(w.waited), round(w.served)]),
    ...bookings.map((b) => [b.date, b.time, 'Booking', '', b.customer_name, b.service || '', b.staff || '', b.status, '', '']),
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

const saveMonths = async (businessId, sheetId, months) => {
  if (!account) throw new SheetError('Google Sheets is not set up yet.');
  const file = await google(`${sheetId}?fields=sheets.properties`);
  const tabs = (file.sheets || []).map((s) => s.properties);
  const requests = fillTab(tabs, TOTALS, TOTALS_HEADER, await totalRows(businessId));
  for (const month of months) {
    requests.push(...fillTab(tabs, monthName(month), HEADER, await monthRows(businessId, month)));
  }
  await google(`${sheetId}:batchUpdate`, { requests });
  await runQuery(
    'UPDATE businesses SET sheet_saved_at = CURRENT_TIMESTAMP, sheet_error = NULL WHERE id = ? AND sheet_id = ?',
    [businessId, sheetId]
  );
};

// Runs every night after midnight. Each business is done once per day, so calling this again does nothing.
const saveAll = async () => {
  if (!account) return;
  const today = now().date;
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const months = [yesterday.slice(0, 7)];
  // In the first days of a month, also finish the month before
  if (Number(yesterday.slice(8)) <= 3) months.push(monthBefore(months[0]));

  const due = 'sheet_id IS NOT NULL AND (sheet_day IS NULL OR sheet_day < ?)';
  for (const { id, sheet_id: sheetId } of await allQuery(`SELECT id, sheet_id FROM businesses WHERE ${due}`, [today])) {
    const claimed = await runQuery(`UPDATE businesses SET sheet_day = ? WHERE id = ? AND ${due}`, [today, id, today]);
    if (!claimed.changes) continue;
    try {
      await saveMonths(id, sheetId, months);
    } catch (err) {
      if (!(err instanceof SheetError)) console.error(`Saving the sheet of business ${id}:`, err.message);
      await runQuery('UPDATE businesses SET sheet_error = ? WHERE id = ?', [
        err instanceof SheetError ? err.message : 'The last save did not work. It will be tried again tonight.', id,
      ]);
    }
  }
};

const status = async (businessId) => {
  const row = await getQuery('SELECT sheet_id, sheet_saved_at, sheet_error FROM businesses WHERE id = ?', [businessId]);
  return {
    ready: !!account,
    email: account?.email || null,
    url: row.sheet_id ? `https://docs.google.com/spreadsheets/d/${row.sheet_id}/edit` : null,
    savedAt: row.sheet_saved_at,
    error: row.sheet_error,
  };
};

const sheetIdFrom = (link) => (
  typeof link === 'string' && link.length < 500
    ? (link.trim().match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:[/?#]|$)/) || [])[1] || null
    : null
);

module.exports = { SheetError, isMonth, saveMonths, saveAll, status, sheetIdFrom };
