const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { createClient } = require('@libsql/client');
const { startServer } = require('./helpers');

// A small stand-in for Razorpay
const subs = {};
const invoices = {};
const made = { plans: 0, subs: 0 };
let down = false;
const fake = http.createServer(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  const send = (code, data) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(data));
  if (down) return send(500, {});
  const auth = Buffer.from(req.headers.authorization.slice(6), 'base64').toString();
  if (!['rzp_live_x:shh', 'rzp_test_x:shh'].includes(auth)) return send(401, { error: { description: 'bad key' } });
  const url = new URL(req.url, 'http://x');
  const [, kind, id, action] = url.pathname.split('/');
  if (kind === 'plans') {
    made.plans += 1;
    made.plan = JSON.parse(body);
    return send(200, { id: 'plan_1' });
  }
  if (kind === 'invoices') return send(200, { items: invoices[url.searchParams.get('subscription_id')] || [] });
  if (req.method === 'POST' && !id) {
    made.subs += 1;
    const asked = JSON.parse(body);
    const sub = { id: `sub_${made.subs}`, status: 'created', short_url: `https://rzp.io/i/${made.subs}`, start_at: asked.start_at || null, asked };
    subs[sub.id] = sub;
    return send(200, sub);
  }
  if (!subs[id]) return send(400, { error: { description: 'not found' } });
  if (action === 'cancel') subs[id].status = 'cancelled';
  return send(200, subs[id]);
});

let s, boss, a, b;
const sql = async (text, args = []) => {
  const db = createClient({ url: `file:${s.dbPath}` });
  const { rows } = await db.execute({ sql: text, args });
  db.close();
  return rows;
};
const local = (days = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86400000));
const plan = async (who) => {
  await sql('UPDATE autopay SET synced_at = NULL');
  return (await s.call('GET', '/plan?fresh=1', null, who.token)).body;
};
const start = (who) => s.call('POST', '/plan/autopay', null, who.token);
const stop = (who) => s.call('DELETE', '/plan/autopay', null, who.token);
const paid = (sub, payment, days) => {
  (invoices[sub] ??= []).push({ status: 'paid', payment_id: payment, amount: 149900, billing_end: Math.floor(Date.now() / 1000) + days * 86400 });
};
const env = (key) => ({ RAZORPAY_URL: 'http://127.0.0.1:5191', RAZORPAY_KEY_ID: key, RAZORPAY_KEY_SECRET: 'shh', ADMIN_BUSINESS_IDS: '1' });

before(async () => {
  await new Promise((resolve) => { fake.listen(5191, resolve); });
  s = await startServer(5112, undefined, env('rzp_live_x'));
  boss = await s.signUp('founder@test.com');
  a = await s.signUp('auto-a@test.com');
  b = await s.signUp('auto-b@test.com');
});
after(() => { s.stop(); fake.close(); });

test('autopay started in the free month is charged after it', async () => {
  assert.equal((await s.call('POST', '/plan/autopay')).status, 401);
  const results = await Promise.all([start(a), start(a)]);
  assert.ok(results.some((r) => r.status === 200));
  assert.equal(made.subs, 1);
  assert.equal((await s.call('GET', '/plan', null, boss.token)).body.autopay, null);
  const { asked } = subs.sub_1;
  assert.equal(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(asked.start_at * 1000)), local(31));
  assert.equal(asked.notes.business_id, String(a.businessId));
  assert.deepEqual([made.plan.period, made.plan.item.amount, made.plan.item.currency], ['monthly', 149900, 'INR']);
  const p = await plan(a);
  assert.deepEqual([p.autopay.status, p.autopay.on, p.autopay.link], ['created', false, 'https://rzp.io/i/1']);
  assert.ok(!JSON.stringify(p).includes('shh'));
});

test('pressing start again opens the same page, and never makes a second autopay', async () => {
  assert.equal((await start(a)).body.autopay.link, 'https://rzp.io/i/1');
  subs.sub_1.status = 'authenticated';
  subs.sub_1.charge_at = subs.sub_1.start_at;
  const p = await plan(a);
  assert.deepEqual([p.autopay.on, p.autopay.nextCharge, p.autopay.link, p.state], [true, local(31), null, 'trial']);
  assert.equal((await start(a)).status, 400);
  assert.equal(made.subs, 1);
});

test('a monthly payment extends the plan once, without anybody pressing anything', async () => {
  subs.sub_1.status = 'active';
  paid('sub_1', 'pay_1', 61);
  await sql('UPDATE autopay SET synced_at = NULL');
  await s.call('GET', '/cron/sheets');
  await plan(a);
  const p = await plan(a);
  assert.deepEqual([p.state, p.paidUntil, p.payments.length, p.payments[0].amount], ['active', local(61), 1, 1499]);
});

test('an unpaid invoice extends nothing, and a failed autopay can be started again', async () => {
  invoices.sub_1.push({ status: 'issued', payment_id: null, amount: 149900, billing_end: Math.floor(Date.now() / 1000) + 91 * 86400 });
  subs.sub_1.status = 'halted';
  await sql('UPDATE businesses SET paid_until = ? WHERE id = ?', [local(-9), a.businessId]);
  invoices.sub_1 = invoices.sub_1.filter((i) => i.status === 'issued');
  assert.equal((await plan(a)).state, 'paused');
  assert.equal((await start(a)).status, 200);
  assert.equal(subs.sub_1.status, 'cancelled');
  assert.equal(subs.sub_2.asked.start_at, undefined); // charged straight away
  assert.equal(made.plans, 1);
});

test('cancelling keeps the days that are paid', async () => {
  subs.sub_2.status = 'active';
  paid('sub_2', 'pay_2', 30);
  await plan(a);
  const res = await stop(a);
  assert.deepEqual([res.status, res.body.autopay.status, res.body.state, res.body.paidUntil], [200, 'cancelled', 'active', local(30)]);
  assert.equal((await stop(a)).status, 400);
});

test('if Razorpay is down nothing is lost and nobody is stuck', async () => {
  down = true;
  assert.equal((await start(b)).status, 400);
  assert.equal((await plan(a)).state, 'active');
  down = false;
  assert.equal((await start(b)).status, 200);
});

test('test keys are only for the founder, and do not open payment for others', async () => {
  const t = await startServer(5113, undefined, env('rzp_test_x'));
  const boss = await t.signUp('boss@test.com');
  const c = await t.signUp('c@test.com');
  const get = async (who) => (await t.call('GET', '/plan', null, who.token)).body;
  assert.equal((await get(boss)).autopay.test, true);
  assert.deepEqual([(await get(c)).autopay, (await get(c)).canPay], [null, false]);
  assert.equal((await t.call('POST', '/plan/autopay', null, c.token)).status, 400);
  assert.equal((await t.call('POST', '/plan/autopay', null, boss.token)).status, 200);
  t.stop();
});
