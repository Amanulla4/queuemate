const { test, before, after } = require('node:test');
const assert = require('node:assert');
const sqlite3 = require('sqlite3');
const { startServer } = require('./helpers');

let s, a;
const add = (customerName) => s.call('POST', '/queue', { customerName }, a.token);
const queue = async () => (await s.call('GET', `/queue/${a.businessId}`, null, a.token)).body;
const callNext = () => s.call('PUT', `/queue/call-next/${a.businessId}`, null, a.token);
const position = (n) => s.call('GET', `/public/queue-position/${a.businessId}/${n}`);

before(async () => {
  s = await startServer(5103);
  a = await s.signUp('q@test.com');
});
after(() => s.stop());

test('simultaneous walk-ins get different numbers', async () => {
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => add(`C${i}`)));
  assert.deepEqual(results.map((r) => r.body.tokenNumber).sort((x, y) => x - y), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('calling next completes the current customer', async () => {
  assert.equal((await callNext()).body.customer.token_number, 1);
  assert.equal((await callNext()).body.customer.token_number, 2);
  const q = await queue();
  assert.equal(q.serving.token_number, 2);
  assert.equal(q.servedToday, 1);
  assert.equal(q.waitingCount, 8);
});

test('calling next on an empty queue leaves the current customer alone', async () => {
  for (const t of (await queue()).waiting) await s.call('PUT', `/queue/skip/${t.id}`, null, a.token);
  assert.equal((await callNext()).status, 404);
  const q = await queue();
  assert.equal(q.serving.token_number, 2);
  assert.equal(q.servedToday, 1);
});

test('a new day starts again at 1 and ignores old tokens', async () => {
  await new Promise((done) => {
    const db = new sqlite3.Database(s.dbPath);
    db.run("UPDATE queue_tokens SET token_date = '2020-01-01'", () => db.close(done));
  });
  assert.equal((await position(1)).status, 404);
  assert.equal((await add('Today')).body.tokenNumber, 1);
  assert.equal((await position(1)).body.status, 'waiting');
});

test('public pages do not reveal customer names', async () => {
  await callNext();
  const overview = await s.call('GET', `/public/queue-overview/${a.businessId}`);
  assert.ok(!JSON.stringify([overview.body, (await position(1)).body]).includes('Today'));
});
