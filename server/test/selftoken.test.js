const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createClient } = require('@libsql/client');
const { startServer } = require('./helpers');
const { cleanPhone } = require('../phone');

let s, a, b;
const take = (name, phone, id = a.businessId) => s.call('POST', `/public/queue/${id}`, { name, phone });
const allow = (selfTokens, who = a) => s.call('PUT', '/queue/settings', { selfTokens }, who.token);
const queue = async () => (await s.call('GET', `/queue/${a.businessId}`, null, a.token)).body;
const position = async (n) => (await s.call('GET', `/public/queue-position/${a.businessId}/${n}`)).body;
const sql = async (text, args = []) => {
  const db = createClient({ url: `file:${s.dbPath}` });
  const result = await db.execute({ sql: text, args });
  db.close();
  return result.rows;
};

before(async () => {
  s = await startServer(5107);
  a = await s.signUp('self@test.com');
  b = await s.signUp('other@test.com');
});
after(() => s.stop());

test('phone numbers', () => {
  for (const good of ['9876543210', '09876543210', '+91 98765 43210', '91-9876543210']) assert.equal(cleanPhone(good), '919876543210');
  assert.equal(cleanPhone('+44 7911 123456'), '447911123456');
  for (const bad of ['', '12345', '1234567890', 'call me', '+9112345', null, 9876543210]) assert.equal(cleanPhone(bad), null);
});

test('customers can only take a token when the owner allows it', async () => {
  assert.equal((await take('Asha', '9876543210')).status, 403);
  assert.equal((await s.call('PUT', '/queue/settings', { selfTokens: true })).status, 401);
  assert.equal((await allow('yes')).status, 400);
  assert.equal((await allow(true)).status, 200);
  assert.equal((await take('Bilal', '9876500000', b.businessId)).status, 403);
  assert.equal((await take('Bilal', '9876500000', 999)).status, 404);
  const mine = await take('Asha', '9876543210');
  assert.equal(mine.status, 201);
  assert.equal(mine.body.tokenNumber, 1);
  const q = await queue();
  assert.equal(q.selfTokens, true);
  assert.equal(q.waiting[0].customer_phone, '919876543210');
  assert.ok(!('key_hash' in q.waiting[0]));
});

test('wrong details and a second token are refused', async () => {
  assert.equal((await take(' ', '9876500001')).status, 400);
  assert.equal((await take('Ravi', '123')).status, 400);
  assert.equal((await take('Asha again', '+91 9876543210')).status, 409);
  assert.equal((await s.call('POST', '/queue', { customerName: 'X', customerPhone: '12' }, a.token)).status, 400);
});

test('only the customer with the key can leave the queue', async () => {
  const ravi = (await take('Ravi', '9876500001')).body;
  const leave = (key, id = a.businessId) => s.call('POST', `/public/queue/${id}/leave`, { key });
  assert.equal((await leave('guess')).status, 404);
  assert.equal((await leave(ravi.key, b.businessId)).status, 404);
  assert.equal((await position(ravi.tokenNumber)).status, 'waiting');
  assert.equal((await leave(ravi.key)).status, 200);
  assert.equal((await position(ravi.tokenNumber)).status, 'cancelled');
  assert.equal((await leave(ravi.key)).status, 404);
});

test('public answers never contain names or phone numbers', async () => {
  const answers = [await position(1), (await s.call('GET', `/public/queue-overview/${a.businessId}`)).body, (await s.call('GET', `/public/business/${a.businessId}`)).body];
  assert.ok(!/Asha|9876543210|key/.test(JSON.stringify(answers)));
});

test('the waiting time follows how long customers really take', async () => {
  assert.equal((await position(1)).estimatedWaitMinutes, 0);
  await s.call('POST', '/queue', { customerName: 'Meera' }, a.token); // token 3, one ahead
  assert.equal((await position(3)).estimatedWaitMinutes, 10);
  for (const minutes of [4, 4, 5, 110]) {
    await sql(`INSERT INTO queue_tokens (business_id, token_number, token_date, status, called_at, completed_at)
      VALUES (?, 1, '2026-01-01', 'completed', datetime('now', ?), datetime('now'))`, [a.businessId, `-${minutes} minutes`]);
  }
  assert.ok([5, 6].includes((await position(3)).estimatedWaitMinutes));
  await s.call('PUT', `/queue/call-next/${a.businessId}`, null, a.token);
  await sql("UPDATE queue_tokens SET called_at = datetime('now', '-60 minutes') WHERE status = 'serving'");
  assert.equal((await position(3)).estimatedWaitMinutes, 1);
});

test('phone numbers of earlier days are deleted', async () => {
  await sql("INSERT INTO queue_tokens (business_id, token_number, token_date, customer_phone) VALUES (?, 1, '2026-01-02', '919000000000')", [a.businessId]);
  await take('Zoya', '9876500009');
  assert.equal((await sql("SELECT COUNT(*) AS n FROM queue_tokens WHERE customer_phone = '919000000000'"))[0].n, 0);
});

test('one address cannot flood the queue', async () => {
  let last;
  for (let i = 0; i < 25; i++) last = await take('Bot', `98000000${10 + i}`);
  assert.equal(last.status, 429);
});
