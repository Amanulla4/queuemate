const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3');
const { startServer } = require('./helpers');

const query = (file, sql) => new Promise((resolve, reject) => {
  const db = new sqlite3.Database(file);
  db.all(sql, (err, rows) => db.close(() => (err ? reject(err) : resolve(rows))));
});

let s, a, b;
before(async () => {
  s = await startServer(5101);
  a = await s.signUp('a@test.com');
  b = await s.signUp('b@test.com');
});
after(() => s.stop());

test('management routes need a login', async () => {
  for (const [method, url] of [
    ['GET', '/services/1'], ['POST', '/services'], ['PUT', '/services/1'], ['DELETE', '/services/1'],
    ['GET', '/staff/1'], ['POST', '/staff'], ['PUT', '/staff/1'], ['DELETE', '/staff/1'],
    ['GET', '/appointments/1'], ['PUT', '/appointments/1/status'], ['GET', '/appointments/details/1'],
    ['GET', '/queue/1'], ['POST', '/queue'], ['PUT', '/queue/call-next/1'],
    ['PUT', '/queue/complete/1'], ['PUT', '/queue/skip/1'], ['DELETE', '/queue/1'],
  ]) {
    assert.equal((await s.call(method, url)).status, 401, `${method} ${url}`);
  }
});

test('one business cannot see or change another', async () => {
  const { serviceId } = (await s.call('POST', '/services', { name: 'Cut', duration_minutes: 30 }, a.token)).body;
  assert.equal((await s.call('GET', `/services/${a.businessId}`, null, b.token)).status, 403);
  assert.equal((await s.call('PUT', `/services/${serviceId}`, { name: 'X', duration_minutes: 5 }, b.token)).status, 404);
  assert.equal((await s.call('DELETE', `/services/${serviceId}`, null, b.token)).status, 404);
  const own = await s.call('GET', `/services/${a.businessId}`, null, a.token);
  assert.equal(own.body[0].name, 'Cut');
});

test('passwords are stored hashed', async () => {
  const rows = await query(s.dbPath, 'SELECT password FROM businesses');
  assert.ok(rows.every((r) => r.password.startsWith('scrypt$')));
});

test('logout ends the session', async () => {
  const { token, businessId } = (await s.call('POST', '/login', { email: 'B@test.com', password: 'password1' })).body;
  await s.call('POST', '/logout', null, token);
  assert.equal((await s.call('GET', `/services/${businessId}`, null, token)).status, 401);
});

test('repeated wrong passwords are blocked', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await s.call('POST', '/login', { email: 'a@test.com', password: 'nope' });
  assert.equal(last.status, 429);
});

test('old plain-text accounts still log in after upgrade', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'queuemate-')), 'old.db');
  await query(file, `CREATE TABLE businesses (id INTEGER PRIMARY KEY AUTOINCREMENT, business_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, phone TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await query(file, "INSERT INTO businesses (business_name, email, password) VALUES ('Old', 'old@test.com', 'old')");
  const old = await startServer(5102, file);
  const res = await old.call('POST', '/login', { email: 'old@test.com', password: 'old' });
  old.stop();
  assert.equal(res.status, 200);
});
