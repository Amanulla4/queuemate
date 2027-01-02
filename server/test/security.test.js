const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers');

const PORT = 5108;
const PASSWORD = 'queue-test-42';
let s, a, b;
const login = (email, password) => s.call('POST', '/login', { email, password });
const register = (extra) => s.call('POST', '/register', { businessName: 'X', email: 'new@test.com', password: PASSWORD, ...extra });

before(async () => {
  s = await startServer(PORT);
  a = await s.signUp('sec@test.com');
  b = await s.signUp('sec2@test.com');
});
after(() => s.stop());

test('easy passwords and wrong details are refused at sign-up', async () => {
  for (const password of ['short', '12345678', 'aaaaaaaa', 'Password@123', 'qwerty123', 'new@test.com', 'x'.repeat(201), { a: 1 }]) {
    assert.equal((await register({ password })).status, 400, String(password));
  }
  assert.equal((await register({ email: 'not an email' })).status, 400);
  assert.equal((await register({ businessName: 'x'.repeat(81) })).status, 400);
  assert.equal((await register({ phone: { a: 1 } })).status, 400);
});

test('changing the password needs the old one and logs out other devices', async () => {
  const other = (await login('sec@test.com', PASSWORD)).body;
  const change = (currentPassword, newPassword, token = a.token) => s.call('PUT', '/password', { currentPassword, newPassword }, token);
  assert.equal((await change(PASSWORD, 'better-pass-77', 'wrong')).status, 401);
  assert.equal((await change('wrong', 'better-pass-77')).status, 400);
  assert.equal((await change(PASSWORD, '12345678')).status, 400);
  const changed = await change(PASSWORD, 'better-pass-77');
  assert.equal(changed.status, 200);
  const works = async (token) => (await s.call('GET', `/queue/${a.businessId}`, null, token)).status;
  assert.equal(await works(other.token), 401);
  assert.equal(await works(a.token), 401);
  assert.equal(await works(changed.body.token), 200);
  assert.equal((await login('sec@test.com', PASSWORD)).status, 401);
  assert.equal((await login('sec@test.com', 'better-pass-77')).status, 200);
});

test('logging out other devices keeps this one and other businesses', async () => {
  const other = (await login('sec2@test.com', PASSWORD)).body;
  const mine = (await s.call('POST', '/logout-others', null, b.token)).body;
  const works = async (token) => (await s.call('GET', `/queue/${b.businessId}`, null, token)).status;
  assert.equal(await works(other.token), 401);
  assert.equal(await works(mine.token), 200);
  b = { ...b, token: mine.token };
});

test('owner input is checked', async () => {
  const service = (body) => s.call('POST', '/services', body, b.token);
  for (const bad of [{}, { name: { a: 1 }, duration_minutes: 30 }, { name: 'X', duration_minutes: 1e9 }, { name: 'X', duration_minutes: 'abc' },
    { name: 'X', duration_minutes: 30, price: -5 }, { name: 'X', duration_minutes: 30, price: 'free' }, { name: 'x'.repeat(101), duration_minutes: 30 }]) {
    assert.equal((await service(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await s.call('POST', '/staff', { name: ['X'] }, b.token)).status, 400);
  assert.equal((await s.call('POST', '/queue', { customerName: 'x'.repeat(81) }, b.token)).status, 400);
});

test('one visitor cannot fill the calendar', async () => {
  const { serviceId } = (await s.call('POST', '/services', { name: 'Cut', duration_minutes: 30 }, b.token)).body;
  const statuses = [];
  for (let i = 0; i < 24; i++) {
    const date = new Date(Date.now() + (i + 2) * 86400000).toISOString().slice(0, 10);
    statuses.push((await s.call('POST', '/public/appointments', { businessId: b.businessId, serviceId, customerName: 'Bot', date, time: '10:00' })).status);
  }
  assert.equal(statuses.filter((x) => x === 201).length, 20);
  assert.equal(statuses.at(-1), 429);
  const odd = await s.call('POST', '/public/appointments', { businessId: b.businessId, serviceId, customerName: { a: 1 }, customerPhone: [1], date: ['x'], time: {} });
  assert.equal(odd.status, 400);
});

test('other websites, big requests and hidden details', async () => {
  const url = `http://127.0.0.1:${PORT}/api/public/business/${b.businessId}`;
  const res = await fetch(url, { headers: { origin: 'https://evil.example' } });
  assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
  assert.notEqual(res.headers.get('access-control-allow-origin'), 'https://evil.example');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal((await login('x'.repeat(20000), 'y')).status, 413);
});

test('password guessing at the same moment is still blocked', async () => {
  const results = await Promise.all(Array.from({ length: 30 }, () => login('sec2@test.com', 'guess-guess')));
  assert.equal(results.filter((r) => r.status === 401).length, 10);
  assert.equal(results.filter((r) => r.status === 429).length, 20);
});

test('one visitor cannot try many accounts', async () => {
  let last;
  for (let i = 0; i < 61; i++) last = await login(`victim${i}@test.com`, 'guess-guess');
  assert.equal(last.status, 429);
});

test('one visitor cannot make many accounts', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await register({ email: `bot${i}@test.com` });
  assert.equal(last.status, 429);
});
