const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createClient } = require('@libsql/client');
const { startServer } = require('./helpers');

let s, boss, a, b;
const sql = async (text, args = []) => {
  const db = createClient({ url: `file:${s.dbPath}` });
  const { rows } = await db.execute({ sql: text, args });
  db.close();
  return rows;
};
const local = (days = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86400000));
const plan = async (who) => (await s.call('GET', '/plan', null, who.token)).body;
const ends = (who, days) => sql('UPDATE businesses SET paid_until = ? WHERE id = ?', [local(days), who.businessId]);
const pay = (who, reference) => s.call('POST', '/plan/payments', { reference }, who.token);
const admin = (method, url, body, who = boss) => s.call(method, `/admin${url}`, body, who.token);
const addService = (who) => s.call('POST', '/services', { name: 'Cut', duration_minutes: 30 }, who.token);

before(async () => {
  s = await startServer(5111, undefined, { ADMIN_BUSINESS_IDS: '1' });
  boss = await s.signUp('boss@test.com');
  a = await s.signUp('plan-a@test.com');
  b = await s.signUp('plan-b@test.com');
});
after(() => s.stop());

test('a new business has 30 free days', async () => {
  const p = await plan(a);
  assert.deepEqual([p.state, p.daysLeft, p.price, p.admin, p.upi], ['trial', 30, 1499, false, null]);
});

test('only the founder sees and changes payments', async () => {
  for (const [method, url] of [['GET', ''], ['PUT', '/upi'], ['PUT', '/payments/1']]) {
    assert.equal((await s.call(method, `/admin${url}`, method === 'GET' ? null : {})).status, 401);
    assert.equal((await admin(method, url, method === 'GET' ? null : {}, a)).status, 403);
  }
  assert.equal((await admin('GET', '')).status, 200);
});

test('nobody is paused while there is no way to pay', async () => {
  await ends(a, -60);
  assert.equal((await plan(a)).state, 'due');
  assert.equal((await addService(a)).status, 201);
});

test('the UPI ID is checked', async () => {
  for (const id of ['', 'name', 'name@', 'a b@upi', 'name@bank&am=1', { a: 1 }]) {
    assert.equal((await admin('PUT', '/upi', { id, name: 'QueueMate' })).status, 400);
  }
  assert.equal((await admin('PUT', '/upi', { id: 'founder@okbank', name: 'Founder' })).status, 200);
  assert.deepEqual((await plan(a)).upi, { id: 'founder@okbank', name: 'Founder' });
});

test('five days after the last paid day new things pause, and the rest keeps working', async () => {
  const book = () => s.call('POST', '/public/appointments', { businessId: b.businessId, serviceId, customerName: 'C', date: local(5), time: '10:00' });
  const { serviceId } = (await addService(b)).body;
  await s.call('PUT', '/queue/settings', { selfTokens: true }, b.token);
  await s.call('POST', '/queue', { customerName: 'Waiting' }, b.token);
  await ends(b, -5);
  assert.equal((await plan(b)).state, 'due');
  assert.equal((await book()).status, 201);

  await ends(b, -6);
  assert.equal((await plan(b)).state, 'paused');
  assert.equal((await addService(b)).status, 402);
  assert.equal((await s.call('POST', '/staff', { name: 'X' }, b.token)).status, 402);
  assert.equal((await s.call('POST', '/queue', { customerName: 'X' }, b.token)).status, 402);
  assert.equal((await book()).status, 400);
  assert.equal((await s.call('POST', `/public/queue/${b.businessId}`, { name: 'X', phone: '9876543210' })).status, 403);
  const page = (await s.call('GET', `/public/business/${b.businessId}`)).body;
  assert.deepEqual([page.services, page.business.self_tokens], [[], 0]);

  assert.equal((await s.call('PUT', `/queue/call-next/${b.businessId}`, null, b.token)).status, 200);
  assert.equal((await s.call('GET', `/appointments/${b.businessId}`, null, b.token)).body.length, 1);
  assert.equal((await s.call('GET', '/sheet', null, b.token)).status, 200);
});

test('a payment needs a real-looking reference, and each can be used once', async () => {
  for (const bad of ['', '123', 'abcdefghijkl', 123456789012]) assert.equal((await pay(b, bad)).status, 400);
  const sent = await pay(b, '1234 5678 9012');
  assert.equal(sent.status, 201);
  assert.equal(sent.body.state, 'due'); // works again while it is being checked
  assert.equal((await addService(b)).status, 201);
  assert.equal((await pay(b, '999999999999')).status, 409);
  assert.equal((await pay(a, '123456789012')).status, 409);
});

test('confirming adds one month, also when pressed twice', async () => {
  const [{ id, reference }] = (await admin('GET', '')).body.pending;
  assert.equal(reference, '123456789012');
  const results = await Promise.all([1, 2].map(() => admin('PUT', `/payments/${id}`, { action: 'confirm' })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 404]);
  const p = await plan(b);
  assert.equal(p.state, 'active');
  assert.ok(p.daysLeft >= 28 && p.daysLeft <= 31);
  assert.equal(p.payments[0].status, 'confirmed');
});

test('paying early keeps the days that are left, and short months are handled', async () => {
  await sql("UPDATE businesses SET paid_until = '2099-01-31' WHERE id = ?", [b.businessId]);
  await pay(b, '222222222222');
  const [{ id }] = (await admin('GET', '')).body.pending;
  await admin('PUT', `/payments/${id}`, { action: 'confirm' });
  assert.equal((await plan(b)).paidUntil, '2099-02-28');
});

test('a rejected payment explains itself and can be sent again', async () => {
  await ends(a, -10);
  await pay(a, '333333333333');
  const [{ id }] = (await admin('GET', '')).body.pending;
  await admin('PUT', `/payments/${id}`, { action: 'reject' });
  const p = await plan(a);
  assert.equal(p.state, 'paused');
  assert.match(p.payments[0].note, /could not find/);
  assert.equal((await pay(a, '333333333333')).status, 201);
});

test('an unchecked payment keeps things open for three days, and the founder never pays', async () => {
  await sql("UPDATE payments SET created_at = datetime('now', '-5 days') WHERE status = 'pending'");
  assert.equal((await plan(a)).state, 'paused');
  await ends(boss, -100);
  assert.equal((await plan(boss)).state, 'active');
  const list = (await admin('GET', '')).body.businesses;
  assert.equal(list.length, 3);
  assert.ok(!JSON.stringify(list).includes('scrypt'));
});
