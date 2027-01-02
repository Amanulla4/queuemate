const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const http = require('http');
const { createClient } = require('@libsql/client');
const { startServer } = require('./helpers');

const ID = (letter) => letter.repeat(44);
const link = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit?gid=0#gid=0`;
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

// A small stand-in for Google that keeps the sheets in memory
const files = { [ID('a')]: {}, [ID('b')]: {} };
let down = false;
let lossy = false;
const permissions = new Set();
const names = {};
let batches = 0;
const fake = http.createServer(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  const send = (code, data) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(data));
  if (req.url === '/token') {
    const [head, claim, signature] = new URLSearchParams(body).get('assertion').split('.');
    const valid = crypto.verify('RSA-SHA256', Buffer.from(`${head}.${claim}`), publicKey, Buffer.from(signature, 'base64url'));
    return send(valid ? 200 : 401, { access_token: 'tok', expires_in: 3600 });
  }
  if (req.url === '/oauth/token') {
    const form = new URLSearchParams(body);
    if (form.get('client_secret') !== 'shh') return send(401, { error: 'invalid_client' });
    if (form.get('grant_type') === 'refresh_token') {
      return permissions.has(form.get('refresh_token')) ? send(200, { access_token: 'tok' }) : send(400, { error: 'invalid_grant' });
    }
    if (form.get('code') === 'bad' || !form.get('redirect_uri').endsWith('/google')) return send(400, { error: 'invalid_grant' });
    const permission = `refresh-${form.get('code')}`;
    permissions.add(permission);
    const scope = form.get('code') === 'noscope' ? 'openid' : 'https://www.googleapis.com/auth/drive.file';
    return send(200, { access_token: 'tok', refresh_token: permission, scope });
  }
  if (req.url === '/oauth/revoke') {
    permissions.delete(new URLSearchParams(body).get('token'));
    return send(200, {});
  }
  if (req.headers.authorization !== 'Bearer tok') return send(401, {});
  if (down) return send(503, {});
  if (req.method === 'POST' && req.url === '/') {
    const made = String.fromCharCode(103 + Object.keys(files).length).repeat(44);
    const asked = JSON.parse(body);
    files[made] = { 0: { properties: { sheetId: 0, title: asked.sheets?.[0].properties.title || 'Sheet1' }, rows: [] } };
    names[made] = asked.properties.title;
    return send(200, { spreadsheetId: made });
  }
  const id = req.url.slice(1).split(/[?:/]/)[0];
  if (id === ID('p')) return send(403, { error: { status: 'PERMISSION_DENIED' } });
  const file = files[id];
  if (!file) return send(404, {});
  if (req.url.includes('/values/')) {
    const name = decodeURIComponent(req.url).match(/'(.+)'!/)[1];
    const sheet = Object.values(file).find((t) => t.properties.title === name);
    const values = sheet.rows.slice(1).map((row) => [row[4]?.stringValue || '', row[5]?.stringValue || '']);
    return send(200, { values: lossy ? values.slice(1) : values });
  }
  if (req.method === 'GET') return send(200, { sheets: Object.values(file).map(({ properties }) => ({ properties })) });
  batches += 1;
  for (const r of JSON.parse(body).requests) {
    if (r.addSheet) file[r.addSheet.properties.sheetId] = { properties: r.addSheet.properties, rows: [] };
    if (r.updateCells?.range) file[r.updateCells.range.sheetId].rows = [];
    if (r.updateCells?.rows) file[r.updateCells.start.sheetId].rows = r.updateCells.rows.map((row) => row.values.map((c) => c.userEnteredValue));
  }
  return send(200, {});
});
const tab = (id, title) => Object.values(files[id]).find((t) => t.properties.title === title)
  ?.rows.map((row) => row.map((c) => c?.stringValue ?? c?.numberValue ?? ''));

let s, a, b;
const sql = async (text, args = []) => {
  const db = createClient({ url: `file:${s.dbPath}` });
  const { rows } = await db.execute({ sql: text, args });
  db.close();
  return rows;
};
const local = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + offset));
const title = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const connect = (who, url) => s.call('PUT', '/sheet', { link: url }, who.token);

before(async () => {
  await new Promise((resolve) => { fake.listen(5190, resolve); });
  s = await startServer(5109, undefined, {
    GOOGLE_SHEETS_URL: 'http://127.0.0.1:5190',
    GOOGLE_OAUTH_URL: 'http://127.0.0.1:5190/oauth',
    GOOGLE_CLIENT_ID: 'client-1',
    GOOGLE_CLIENT_SECRET: 'shh',
    GOOGLE_SERVICE_ACCOUNT: JSON.stringify({
      client_email: 'qm@test.iam', token_uri: 'http://127.0.0.1:5190/token',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
  });
  a = await s.signUp('sheet-a@test.com');
  b = await s.signUp('sheet-b@test.com');
});
after(() => { s.stop(); fake.close(); });

test('sheet settings need a login and never show the key', async () => {
  for (const [method, url] of [['GET', '/sheet'], ['PUT', '/sheet'], ['POST', '/sheet/save'], ['DELETE', '/sheet']]) {
    assert.equal((await s.call(method, url)).status, 401);
  }
  const { body } = await s.call('GET', '/sheet', null, a.token);
  assert.deepEqual(body, { canLogin: true, email: 'qm@test.iam', url: null, withGoogle: false, savedAt: null, error: null, closedMonth: null });
});

test('wrong links are explained and not kept', async () => {
  for (const bad of ['', 'hello', `https://evil.example/spreadsheets/d/${ID('a')}`, { a: 1 }]) {
    assert.equal((await connect(a, bad)).status, 400);
  }
  assert.match((await connect(a, link(ID('p')))).body.error, /Share it with qm@test\.iam as Editor/);
  assert.match((await connect(a, link(ID('x')))).body.error, /not found/);
  assert.equal((await s.call('GET', '/sheet', null, a.token)).body.url, null);
});

test('this month is saved with totals, without phone numbers or formulas', async () => {
  const today = local();
  const service = (await s.call('POST', '/services', { name: 'Checkup', duration_minutes: 30 }, a.token)).body.serviceId;
  await s.call('POST', '/queue', { customerName: '=SUM(A1)', customerPhone: '9876543210' }, a.token);
  await s.call('POST', '/queue', { customerName: 'Ravi' }, a.token);
  await sql("UPDATE queue_tokens SET created_at = datetime('now', '-12 minutes')");
  await s.call('PUT', `/queue/call-next/${a.businessId}`, null, a.token);
  await sql(`INSERT INTO appointments (business_id, service_id, customer_name, customer_phone, date, time, duration_minutes, status)
    VALUES (?, ?, 'Meera', '9876500000', ?, '23:59:00', 30, 'no-show')`, [a.businessId, service, today]);
  await s.call('POST', '/queue', { customerName: 'Secret of B' }, b.token);

  const res = await connect(a, link(ID('a')));
  assert.equal(res.status, 200);
  assert.ok(res.body.savedAt && res.body.url.includes(ID('a')));
  const rows = tab(ID('a'), title(today));
  const serial = Date.parse(today) / 86400000 + 25569;
  assert.equal(rows.length, 4);
  const first = rows.find((r) => r[3] === 1);
  assert.deepEqual([first[0], first[2], first[4], first[5], first[8], first[9]], [serial, 'Walk-in', '=SUM(A1)', '', 'serving', 12]);
  assert.deepEqual(rows[3], [serial, '23:59', 'Booking', '', 'Meera', '9876500000', 'Checkup', '', 'no-show', '', '']);
  assert.deepEqual(tab(ID('a'), 'Monthly totals')[1], [title(today), 2, 0, 0, 0, 12, 1, 0, 0, 1]);
  const everything = JSON.stringify(files[ID('a')]);
  assert.ok(!/9876543210|Secret of B|formulaValue/.test(everything));
});

test('saving again replaces the rows instead of adding them', async () => {
  const month = local().slice(0, 7);
  await s.call('DELETE', `/queue/${(await sql("SELECT id FROM queue_tokens WHERE customer_name = 'Ravi'"))[0].id}`, null, a.token);
  assert.equal((await s.call('POST', '/sheet/save', { month }, a.token)).status, 200);
  assert.equal(tab(ID('a'), title(local())).length, 4);
  assert.equal(Object.keys(files[ID('a')]).length, 2);
  for (const bad of ['2999-01', '2026-13', 'x', null]) assert.equal((await s.call('POST', '/sheet/save', { month: bad }, a.token)).status, 400);
});

test('a business cannot write into the sheet of another one', async () => {
  const res = await connect(b, link(ID('a')));
  assert.equal(res.status, 400);
  assert.match(res.body.error, /another business/);
  assert.ok(!JSON.stringify(files[ID('a')]).includes('Secret of B'));
  assert.equal((await s.call('POST', '/sheet/save', { month: local().slice(0, 7) }, b.token)).status, 400);
});

test('the nightly save runs once a day and one broken sheet does not stop the others', async () => {
  await connect(b, link(ID('b')));
  const yesterday = local(-86400000);
  await sql("INSERT INTO queue_tokens (business_id, token_number, token_date, customer_name, status) VALUES (?, 9, ?, 'Late', 'skipped')", [b.businessId, yesterday]);
  const broken = files[ID('a')];
  delete files[ID('a')];
  batches = 0;
  assert.deepEqual((await s.call('GET', '/cron/sheets')).body, { message: 'Done' });
  assert.equal(batches, 1);
  assert.ok(tab(ID('b'), title(yesterday)).some((r) => r[4] === 'Late' && r[8] === 'skipped'));
  assert.match((await s.call('GET', '/sheet', null, a.token)).body.error, /not found/);
  await Promise.all([s.call('GET', '/cron/sheets'), s.call('GET', '/cron/sheets')]);
  assert.equal(batches, 1);
  files[ID('a')] = broken;
});

test('when Google is down the old connection stays', async () => {
  down = true;
  assert.equal((await connect(a, link(ID('b')))).status, 400);
  assert.equal((await s.call('POST', '/sheet/save', { month: local().slice(0, 7) }, a.token)).status, 500);
  down = false;
  assert.ok((await s.call('GET', '/sheet', null, a.token)).body.url.includes(ID('a')));
  assert.equal((await s.call('POST', '/sheet/save', { month: local().slice(0, 7) }, a.token)).body.error, null);
  assert.equal((await s.call('DELETE', '/sheet', null, a.token)).body.url, null);
});

// ---- Connect with Google ----

const start = async (who) => {
  const { url } = (await s.call('POST', '/sheet/google', null, who.token)).body;
  return new URL(url).searchParams;
};
const finish = (who, code, state) => s.call('PUT', '/sheet/google', { code, state }, who.token);
const sheetOf = (body) => body.url.match(/d\/(\w+)/)[1];
const monthsAgo = (n) => {
  const [y, m] = local().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - n, 10)).toISOString().slice(0, 10);
};
const addVisit = async (who, date, name) => {
  await sql("INSERT INTO queue_tokens (business_id, token_number, token_date, customer_name, customer_phone, status) VALUES (?, 1, ?, ?, '919000000001', 'completed')", [who.businessId, date, name]);
  await sql("INSERT INTO appointments (business_id, customer_name, customer_phone, date, time, duration_minutes, status) VALUES (?, ?, '9000000002', ?, '10:00:00', 30, 'completed')", [who.businessId, `${name} B`, date]);
};
const stored = async (who) => JSON.stringify([
  await sql('SELECT customer_name, customer_phone FROM queue_tokens WHERE business_id = ?', [who.businessId]),
  await sql('SELECT customer_name, customer_phone FROM appointments WHERE business_id = ?', [who.businessId]),
]);
// Closing depends on the day of the month, so the tests run the nightly work with a chosen date
const runNight = (date) => new Promise((resolve, reject) => {
  const script = `
    const time = require('./time'); time.now = () => ({ date: '${date}', minutes: 60 });
    require('./db').createTables().then(() => require('./sheets').nightly()).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });`;
  require('child_process').execFile(process.execPath, ['-e', script], {
    cwd: require('path').join(__dirname, '..'),
    env: { ...process.env, DB_PATH: s.dbPath, GOOGLE_SHEETS_URL: 'http://127.0.0.1:5190', GOOGLE_OAUTH_URL: 'http://127.0.0.1:5190/oauth', GOOGLE_CLIENT_ID: 'client-1', GOOGLE_CLIENT_SECRET: 'shh' },
  }, (err, out, problems) => (err ? reject(new Error(problems)) : resolve(problems)));
});
const nextMonth = (day) => `${monthsAgo(-1).slice(0, 7)}-${day}`;
let g;

test('Google asks only for the file that QueueMate makes, and the answer fits one business', async () => {
  g = await s.signUp('google@test.com');
  const params = await start(g);
  assert.equal(params.get('scope'), 'https://www.googleapis.com/auth/drive.file');
  assert.ok(params.get('redirect_uri').endsWith('/google'));
  assert.equal((await finish(b, 'x', params.get('state'))).status, 400);
  assert.equal((await finish(g, 'x', 'made-up')).status, 400);
  assert.equal((await finish(g, 'bad', params.get('state'))).status, 400);
  assert.equal((await finish(g, 'x', params.get('state'))).status, 400); // used once
  assert.match((await finish(g, 'noscope', (await start(g)).get('state'))).body.error, /allow it/);
  assert.equal((await s.call('GET', '/sheet', null, g.token)).body.url, null);
});

test('connecting makes a sheet with all months, and the permission is stored encrypted', async () => {
  await addVisit(g, monthsAgo(1), 'Old');
  await s.call('POST', '/queue', { customerName: 'New' }, g.token);
  const res = await finish(g, 'one', (await start(g)).get('state'));
  assert.equal(res.status, 200);
  assert.equal(res.body.withGoogle, true);
  const id = sheetOf(res.body);
  assert.equal(names[id], 'QueueMate records - google@test.com');
  assert.deepEqual(Object.values(files[id]).map((t) => t.properties.title).sort(), ['Monthly totals', title(local()), title(monthsAgo(1))].sort());
  assert.deepEqual(tab(id, title(monthsAgo(1))).slice(1).map((r) => [r[4], r[5]]).sort(), [['Old B', '9000000002'], ['Old', '']]);
  assert.equal(tab(id, title(local()))[1][4], 'New');
  const [{ google_permission: saved }] = await sql('SELECT google_permission FROM businesses WHERE id = ?', [g.businessId]);
  assert.ok(saved && !saved.includes('refresh-one') && !Buffer.from(saved, 'base64').toString('latin1').includes('refresh'));
  // Connecting once more keeps the same sheet
  assert.equal(sheetOf((await finish(g, 'two', (await start(g)).get('state'))).body), id);
});

test('names stay until the closing day, and until the sheet has really been checked', async () => {
  await runNight(nextMonth('04'));
  assert.match(await stored(g), /Old/);
  lossy = true;
  await runNight(nextMonth('05'));
  lossy = false;
  assert.match(await stored(g), /Old/);
  assert.match((await s.call('GET', '/sheet', null, g.token)).body.error, /nothing was deleted/);
});

test('once checked, names and numbers are deleted here but stay in the sheet with the counts', async () => {
  const id = sheetOf((await s.call('GET', '/sheet', null, g.token)).body);
  await addVisit(g, nextMonth('02'), 'Current');
  await runNight(nextMonth('06'));
  const left = await stored(g);
  assert.ok(!/Old|New|919000000001.*Old/.test(left));
  assert.match(left, /Current/); // the running month stays
  assert.equal(tab(id, title(monthsAgo(1))).length, 3);
  // Later nights and "Save now" never empty the finished month in the sheet
  await runNight(nextMonth('07'));
  assert.match(JSON.stringify(tab(id, title(monthsAgo(1)))), /Old B/);
  assert.equal((await s.call('POST', '/sheet/save', { month: monthsAgo(1).slice(0, 7) }, g.token)).status, 400);
  const totals = tab(id, 'Monthly totals').find((r) => r[0] === title(monthsAgo(1)));
  assert.deepEqual([totals[1], totals[6]], [1, 1]);
  assert.equal((await s.call('GET', `/appointments/${g.businessId}`, null, g.token)).status, 200);
});

test('if the owner removes the access, nothing is deleted and the page says why', async () => {
  const h = await s.signUp('removed@test.com');
  await finish(h, 'three', (await start(h)).get('state'));
  await addVisit(h, monthsAgo(1), 'Keep');
  permissions.delete('refresh-three');
  await runNight(nextMonth('08'));
  assert.match(await stored(h), /Keep/);
  assert.match((await s.call('GET', '/sheet', null, h.token)).body.error, /connect Google again/);
});

test('disconnecting gives the permission back to Google', async () => {
  assert.ok(permissions.has('refresh-two'));
  assert.equal((await s.call('DELETE', '/sheet', null, g.token)).body.url, null);
  assert.ok(!permissions.has('refresh-two'));
});

test('without a sheet a month is deleted 30 days after it ended, not earlier', async () => {
  const n = await s.signUp('nosheet@test.com');
  await sql("INSERT INTO queue_tokens (business_id, token_number, token_date, customer_name, status) VALUES (?, 1, '2026-03-20', 'March', 'completed'), (?, 1, '2026-04-02', 'April', 'completed')", [n.businessId, n.businessId]);
  await runNight('2026-04-30');
  assert.match(await stored(n), /March/);
  await runNight('2026-05-01');
  const left = await stored(n);
  assert.ok(!/March/.test(left) && /April/.test(left));
  assert.equal((await sql('SELECT COUNT(*) AS n FROM queue_tokens WHERE business_id = ?', [n.businessId]))[0].n, 2);
});

test('without a key the page says that it is not ready', async () => {
  const plain = await startServer(5110);
  const c = await plain.signUp('c@test.com');
  const { body } = await plain.call('GET', '/sheet', null, c.token);
  assert.deepEqual([body.canLogin, body.email], [false, null]);
  assert.equal((await plain.call('POST', '/sheet/google', null, c.token)).status, 400);
  assert.equal((await plain.call('PUT', '/sheet', { link: link(ID('a')) }, c.token)).status, 400);
  assert.equal((await plain.call('GET', '/cron/sheets')).status, 200);
  plain.stop();
});
