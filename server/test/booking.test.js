const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers');

const DATE = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
let s, a, short, long;
const book = (extra) => s.call('POST', '/public/appointments', {
  businessId: a.businessId, serviceId: short, customerName: 'C', date: DATE, time: '10:00:00', ...extra,
});
const open = async (serviceId, staffId = '') => (await s.call('GET',
  `/public/available-slots/${a.businessId}?date=${DATE}&serviceId=${serviceId}&staffId=${staffId}`)).body.availableSlots;

before(async () => {
  s = await startServer(5104);
  a = await s.signUp('s@test.com');
  const service = async (name, m) => (await s.call('POST', '/services', { name, duration_minutes: m }, a.token)).body.serviceId;
  short = await service('Short', 30);
  long = await service('Long', 90);
});
after(() => s.stop());

test('two people booking together cannot get the same slot', async () => {
  const results = await Promise.all([book(), book(), book()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
});

test('slots follow the service duration', async () => {
  const l = await open(long);
  assert.ok(!l.includes('09:00') && !l.includes('10:00') && l.includes('10:30'));
  assert.equal(l.at(-1), '16:30');
  const sh = await open(short);
  assert.ok(sh.includes('09:30') && !sh.includes('10:00') && sh.includes('10:30'));
});

test('bad bookings are refused', async () => {
  assert.equal((await book({ date: '2001-01-01' })).status, 400);
  assert.equal((await book({ date: `${new Date().getFullYear() + 1}-02-31` })).status, 400);
  assert.equal((await book({ date: '2099-01-05' })).status, 400);
  assert.equal((await book({ time: 'banana' })).status, 400);
  assert.equal((await book({ time: '03:00' })).status, 400);
  assert.equal((await book({ serviceId: 999 })).status, 400);
});

test('each staff member can take one booking at a time', async () => {
  const staff = async (name) => (await s.call('POST', '/staff', { name }, a.token)).body.staffId;
  const [x, y] = [await staff('X'), await staff('Y')];
  const time = '14:00';
  assert.equal((await book({ time, staffId: x })).status, 201);
  assert.equal((await book({ time, staffId: x })).status, 409);
  assert.ok(!(await open(short, x)).includes(time) && (await open(short, y)).includes(time));
  const any = await book({ time });
  assert.equal(any.body.bookingDetails.staffId, y);
  assert.equal((await book({ time })).status, 409);
});

test('cancelling frees the slot, and it cannot be un-cancelled over a new booking', async () => {
  const time = '16:00';
  const list = async () => (await s.call('GET', `/staff/${a.businessId}`, null, a.token)).body;
  const staffId = (await list())[0].id;
  const first = (await book({ time, staffId })).body.appointmentId;
  const set = (status) => s.call('PUT', `/appointments/${first}/status`, { status }, a.token);
  assert.equal((await set('cancelled')).status, 200);
  assert.equal((await book({ time, staffId })).status, 201);
  assert.equal((await set('confirmed')).status, 409);
});

test('deleting a service or staff member keeps its bookings', async () => {
  const staff = (await s.call('GET', `/staff/${a.businessId}`, null, a.token)).body;
  assert.equal((await s.call('DELETE', `/staff/${staff[0].id}`, null, a.token)).status, 200);
  assert.equal((await s.call('DELETE', `/services/${short}`, null, a.token)).status, 200);
  assert.equal((await s.call('GET', `/appointments/${a.businessId}`, null, a.token)).body.length, 5);
});
