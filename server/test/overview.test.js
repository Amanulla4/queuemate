const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers');

let s;
before(async () => { s = await startServer(5105); });
after(() => s.stop());

test('overview shows real counts for the logged-in business only', async () => {
  const a = await s.signUp('o@test.com');
  const b = await s.signUp('p@test.com');
  await s.call('POST', '/services', { name: 'Cut', duration_minutes: 30 }, a.token);
  await s.call('POST', '/staff', { name: 'X' }, a.token);
  await s.call('POST', '/queue', { customerName: 'W' }, a.token);
  const get = async (who) => (await s.call('GET', `/overview/${who.businessId}`, null, who.token)).body;
  assert.deepEqual(await get(a), { services: 1, staff: 1, appointmentsToday: 0, waitingNow: 1 });
  assert.deepEqual(await get(b), { services: 0, staff: 0, appointmentsToday: 0, waitingNow: 0 });
});
