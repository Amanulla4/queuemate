const { runQuery, getQuery, allQuery } = require('./db');
const { TZ } = require('./time');

// Monthly payments that run by themselves, with Razorpay Subscriptions. The owner approves once on
// Razorpay's own page. QueueMate never believes the browser about a payment: it asks Razorpay.

const API = process.env.RAZORPAY_URL || 'https://api.razorpay.com/v1';
const keyId = process.env.RAZORPAY_KEY_ID?.trim();
const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
const mode = !secret ? null : (keyId?.match(/^rzp_(live|test)_\w+$/) || [])[1] || null;
// Says what is wrong without showing the values
if ((keyId || secret) && !mode) {
  console.error(`Autopay is off: ${!keyId ? 'RAZORPAY_KEY_ID is missing' : !secret ? 'RAZORPAY_KEY_SECRET is missing' : 'RAZORPAY_KEY_ID does not start with rzp_test_ or rzp_live_'}`);
} else if (mode && !/^\w{16,64}$/.test(secret)) {
  console.error(`RAZORPAY_KEY_SECRET does not look like a secret: ${secret.startsWith('rzp_') ? 'it is a key ID' : `${secret.length} characters, or with other signs than letters and digits`}`);
}

const MONTHS = 120; // ten years, or until the owner cancels
const ON = ['authenticated', 'active', 'pending']; // approved by the owner
const FINISHED = ['cancelled', 'completed', 'expired'];

// An error with a message the owner can act on
class AutopayError extends Error {}

const razorpay = async (method, path, body) => {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new AutopayError('Razorpay did not answer. Please try again in a few minutes.');
  }
  const answer = await res.text();
  let data = {};
  try { data = JSON.parse(answer); } catch { /* not JSON */ }
  if (res.status === 401) {
    console.error('Razorpay does not accept RAZORPAY_KEY_ID with RAZORPAY_KEY_SECRET:', answer.slice(0, 300));
    throw new AutopayError('Autopay is not set up correctly yet. Please write to us.');
  }
  if (!res.ok) throw new Error(`Razorpay answered ${res.status}: ${data.error?.description || 'no reason'}`);
  return data;
};

// Every business uses the same plan. Razorpay cannot change a price later, so a new price gets a new plan.
const getPlanId = async (price) => {
  const name = `razorpay_plan_${keyId}_${price}`;
  const known = await getQuery('SELECT value FROM settings WHERE name = ?', [name]);
  if (known) return known.value;
  const plan = await razorpay('POST', '/plans', {
    period: 'monthly', interval: 1, item: { name: 'QueueMate monthly plan', amount: price * 100, currency: 'INR' },
  });
  await runQuery('INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO NOTHING', [name, plan.id]);
  return plan.id;
};

const getRow = (businessId) => getQuery('SELECT * FROM autopay WHERE business_id = ? AND mode = ?', [businessId, mode]);
const localDate = (seconds) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(seconds * 1000));

// Copies the state and the paid months from Razorpay. Doing it twice changes nothing.
const sync = async (row) => {
  const [subscription, invoices] = await Promise.all([
    razorpay('GET', `/subscriptions/${row.subscription_id}`),
    razorpay('GET', `/invoices?subscription_id=${row.subscription_id}&count=100`),
  ]);
  for (const invoice of (invoices.items || []).filter((i) => i.status === 'paid' && i.payment_id && i.billing_end)) {
    const until = localDate(invoice.billing_end);
    await runQuery(
      `INSERT INTO payments (business_id, amount, reference, status, note, paid_until) VALUES (?, ?, ?, 'confirmed', ?, ?)
       ON CONFLICT DO NOTHING`,
      [row.business_id, Math.round(invoice.amount / 100), invoice.payment_id, mode === 'test' ? 'Test, no real money' : 'Autopay', until]
    );
    await runQuery('UPDATE businesses SET paid_until = ? WHERE id = ? AND paid_until < ?', [until, row.business_id, until]);
  }
  await runQuery(
    'UPDATE autopay SET status = ?, next_charge = ?, synced_at = CURRENT_TIMESTAMP WHERE business_id = ? AND subscription_id = ?',
    [subscription.status, subscription.charge_at ? localDate(subscription.charge_at) : null, row.business_id, row.subscription_id]
  );
  return subscription.status;
};

// For the Subscription page. Asks Razorpay at most every four seconds.
const refresh = async (businessId) => {
  if (!mode) return;
  const row = await getQuery(
    `SELECT * FROM autopay WHERE business_id = ? AND mode = ? AND subscription_id IS NOT NULL
       AND (synced_at IS NULL OR synced_at <= datetime('now', '-4 seconds'))`, [businessId, mode]
  );
  if (!row || FINISHED.includes(row.status)) return;
  try {
    await sync(row);
  } catch (err) {
    console.error(`Autopay of business ${businessId}:`, err.message);
  }
};

const nightly = async () => {
  if (!mode) return;
  const rows = await allQuery(
    `SELECT * FROM autopay WHERE mode = ? AND subscription_id IS NOT NULL AND status NOT IN ('cancelled', 'completed', 'expired')
       AND (synced_at IS NULL OR synced_at <= datetime('now', '-12 hours'))`, [mode]
  );
  for (const row of rows) {
    try {
      await sync(row);
    } catch (err) {
      console.error(`Autopay of business ${row.business_id}:`, err.message);
    }
  }
};

// Starts autopay and keeps the address of Razorpay's page. The first payment comes after the days already covered.
const start = async (businessId, price, paidUntil) => {
  const old = await getRow(businessId);
  if (old?.subscription_id && !FINISHED.includes(old.status)) {
    const status = await sync(old);
    if (status === 'created') return; // the same page still works
    if (ON.includes(status)) throw new AutopayError('Autopay is already on.');
  }
  // Only one request can start it, also when the button is pressed twice
  const claimed = await runQuery(
    `INSERT INTO autopay (business_id, mode, status) VALUES (?, ?, 'creating')
     ON CONFLICT (business_id) DO UPDATE SET mode = excluded.mode, status = 'creating', subscription_id = NULL, link = NULL,
       next_charge = NULL, synced_at = NULL, created_at = CURRENT_TIMESTAMP
     WHERE autopay.mode != excluded.mode OR autopay.status IN ('halted', 'paused', 'cancelled', 'completed', 'expired')
       OR (autopay.status = 'creating' AND autopay.created_at < datetime('now', '-2 minutes'))`,
    [businessId, mode]
  );
  if (!claimed.changes) throw new AutopayError('Autopay is already being started. Please wait a moment.');
  try {
    // An autopay that failed for good is ended, so there are never two
    if (old?.subscription_id && !FINISHED.includes(old.status)) await razorpay('POST', `/subscriptions/${old.subscription_id}/cancel`, { cancel_at_cycle_end: 0 });
    const firstDay = Math.floor((Date.parse(`${paidUntil}T10:00:00+05:30`) + 86400000) / 1000);
    const subscription = await razorpay('POST', '/subscriptions', {
      plan_id: await getPlanId(price), total_count: MONTHS, quantity: 1, customer_notify: true,
      ...(firstDay > Date.now() / 1000 + 3600 && { start_at: firstDay }),
      notes: { business_id: String(businessId) },
    });
    if (!/^https:\/\//.test(subscription.short_url)) throw new Error('Razorpay sent no payment page');
    await runQuery(
      'UPDATE autopay SET subscription_id = ?, link = ?, status = ?, next_charge = ? WHERE business_id = ?',
      [subscription.id, subscription.short_url, subscription.status, subscription.start_at ? localDate(subscription.start_at) : null, businessId]
    );
  } catch (err) {
    await runQuery("DELETE FROM autopay WHERE business_id = ? AND status = 'creating'", [businessId]);
    throw err;
  }
};

// Ends autopay now. The days that are paid stay, because paid_until does not change.
const cancel = async (businessId) => {
  const row = await getRow(businessId);
  if (!row?.subscription_id || FINISHED.includes(row.status)) throw new AutopayError('Autopay is not on.');
  if (!FINISHED.includes(await sync(row))) {
    await razorpay('POST', `/subscriptions/${row.subscription_id}/cancel`, { cancel_at_cycle_end: 0 });
    await sync(row);
  }
};

const status = async (businessId) => {
  const row = mode && await getRow(businessId);
  return {
    status: row?.status || null,
    on: ON.includes(row?.status),
    link: row?.status === 'created' ? row.link : null,
    nextCharge: ON.includes(row?.status) ? row.next_charge : null,
  };
};

module.exports = { AutopayError, mode, refresh, nightly, start, cancel, status };
