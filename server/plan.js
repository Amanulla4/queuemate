const { runQuery, getQuery, allQuery, batch } = require('./db');
const { now } = require('./time');
const autopay = require('./autopay');

// The first month is free. Then a business pays by autopay (Razorpay), or by UPI while autopay is not set up,
// and then the founder confirms that the money arrived.
// paid_until is the last day that is covered.

const PRICE = 1499;
const FREE_DAYS = 30;
const GRACE_DAYS = 5; // after the last covered day, before anything is paused
const CHECK_DAYS = 3; // nobody is paused while a payment waits this long for confirmation

// The accounts that see the payments page, by business number. Not by email, because anyone can sign up with any email.
const admins = (process.env.ADMIN_BUSINESS_IDS || '').split(',').map(Number).filter((id) => id > 0);
const isAdmin = (businessId) => admins.includes(businessId);

const addDays = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
// 31 January + 1 month = 28 or 29 February
const addMonth = (date) => {
  const [year, month, day] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10);
};
const freeUntil = () => addDays(now().date, FREE_DAYS);

const getUpi = async () => {
  const row = await getQuery("SELECT value FROM settings WHERE name = 'upi'");
  return row ? JSON.parse(row.value) : null;
};
const setUpi = (id, name) => runQuery(
  "INSERT INTO settings (name, value) VALUES ('upi', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value",
  [JSON.stringify({ id, name })]
);

// Test keys move no real money, so only the founder can try them. With live keys everybody else pays.
const canAutopay = (businessId) => (isAdmin(businessId) ? autopay.mode === 'test' : autopay.mode === 'live');
const canPay = async () => autopay.mode === 'live' || !!await getUpi();

// trial, active, due (unpaid, still working) or paused
const stateOf = ({ id, paid_until: paidUntil, paid, pending_since: pendingSince }, payable) => {
  if (isAdmin(id)) return 'active';
  const late = daysBetween(paidUntil, now().date);
  if (late <= 0) return paid ? 'active' : 'trial';
  // Nobody is paused while there is no way to pay, or while a fresh payment is being checked
  const beingChecked = pendingSince && daysBetween(pendingSince.slice(0, 10), now().date) <= CHECK_DAYS;
  return late <= GRACE_DAYS || !payable || beingChecked ? 'due' : 'paused';
};
const PLAN = `SELECT b.id, b.business_name, b.email, b.phone, b.paid_until,
    EXISTS (SELECT 1 FROM payments p WHERE p.business_id = b.id AND p.status = 'confirmed') AS paid,
    (SELECT created_at FROM payments p WHERE p.business_id = b.id AND p.status = 'pending') AS pending_since,
    EXISTS (SELECT 1 FROM autopay a WHERE a.business_id = b.id AND a.mode = 'live' AND a.status IN ('authenticated', 'active', 'pending')) AS autopay
  FROM businesses b`;

const isPaused = async (businessId) => {
  const row = await getQuery(`${PLAN} WHERE b.id = ?`, [businessId]);
  return !!row && stateOf(row, await canPay()) === 'paused';
};

// For routes that add something new. Looking, finishing today's queue and the Google Sheet always work.
const requirePlan = async (req, res, next) => {
  if (await isPaused(req.businessId)) {
    return res.status(402).json({ error: 'Your plan has ended. Open Subscription to continue.' });
  }
  next();
};

const status = async (businessId) => {
  const upi = await getUpi();
  const row = await getQuery(`${PLAN} WHERE b.id = ?`, [businessId]);
  return {
    price: PRICE,
    admin: isAdmin(businessId),
    state: stateOf(row, await canPay()),
    canPay: await canPay(),
    paidUntil: row.paid_until,
    daysLeft: daysBetween(now().date, row.paid_until),
    pausesOn: addDays(row.paid_until, GRACE_DAYS + 1),
    upi: autopay.mode === 'live' ? null : upi,
    autopay: canAutopay(businessId) ? { test: autopay.mode === 'test', ...await autopay.status(businessId) } : null,
    payments: await allQuery(
      'SELECT id, amount, reference, status, note, created_at, paid_until FROM payments WHERE business_id = ? ORDER BY id DESC LIMIT 12',
      [businessId]
    ),
  };
};

const startAutopay = async (businessId) => {
  if (!canAutopay(businessId)) throw new autopay.AutopayError('Autopay is not open yet.');
  const { paid_until: paidUntil } = await getQuery('SELECT paid_until FROM businesses WHERE id = ?', [businessId]);
  await autopay.start(businessId, PRICE, paidUntil);
};

// The business says that it has paid. Returns an error message or null.
const report = async (businessId, reference) => {
  const used = await getQuery("SELECT business_id FROM payments WHERE reference = ? AND status != 'rejected'", [reference]);
  if (used) return 'This UPI reference number was already sent.';
  const result = await runQuery(
    `INSERT INTO payments (business_id, amount, reference, status)
     SELECT ?, ?, ?, 'pending' WHERE NOT EXISTS (SELECT 1 FROM payments WHERE business_id = ? AND status = 'pending')`,
    [businessId, PRICE, reference, businessId]
  );
  return result.changes ? null : 'Your last payment is still being checked.';
};

// ---- For the founder ----

const overview = async () => {
  const upi = await getUpi();
  const payable = await canPay();
  return {
    price: PRICE,
    upi,
    autopay: autopay.mode,
    pending: await allQuery(
      `SELECT p.id, p.amount, p.reference, p.created_at, b.business_name, b.email, b.phone
       FROM payments p JOIN businesses b ON b.id = p.business_id WHERE p.status = 'pending' ORDER BY p.id`
    ),
    businesses: (await allQuery(`${PLAN} ORDER BY b.id DESC`)).map((b) => ({
      id: b.id, name: b.business_name, email: b.email, phone: b.phone, paidUntil: b.paid_until, state: stateOf(b, payable), autopay: !!b.autopay,
    })),
  };
};

// The month starts after the days that are already covered, or today if the plan has ended
const confirm = async (paymentId) => {
  const row = await getQuery(
    `SELECT p.business_id, b.paid_until FROM payments p JOIN businesses b ON b.id = p.business_id
     WHERE p.id = ? AND p.status = 'pending'`, [paymentId]
  );
  if (!row) return false;
  const today = now().date;
  const until = addMonth(row.paid_until > today ? row.paid_until : today);
  // Both only happen if it is still waiting, so pressing twice adds one month
  const [, payment] = await batch([
    {
      sql: "UPDATE businesses SET paid_until = ? WHERE id = ? AND EXISTS (SELECT 1 FROM payments WHERE id = ? AND status = 'pending')",
      args: [until, row.business_id, paymentId],
    },
    { sql: "UPDATE payments SET status = 'confirmed', paid_until = ? WHERE id = ? AND status = 'pending'", args: [until, paymentId] },
  ]);
  return payment.rowsAffected > 0;
};

const reject = async (paymentId, note) => (await runQuery(
  "UPDATE payments SET status = 'rejected', note = ? WHERE id = ? AND status = 'pending'", [note, paymentId]
)).changes > 0;

module.exports = { isAdmin, freeUntil, requirePlan, isPaused, status, report, overview, confirm, reject, setUpi, startAutopay };
