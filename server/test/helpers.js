const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Runs the real server against its own empty database
const startServer = async (port, dbPath) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queuemate-'));
  const file = dbPath || path.join(dir, 'test.db');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...process.env, PORT: String(port), DB_PATH: file },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => String(d).includes('running') && resolve());
    child.on('exit', () => reject(new Error('server stopped')));
  });

  const call = async (method, url, body, token) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const signUp = async (email) => {
    await call('POST', '/register', { businessName: email, email, password: 'password1' });
    return (await call('POST', '/login', { email, password: 'password1' })).body;
  };
  return { call, signUp, dbPath: file, stop: () => child.kill() };
};

module.exports = { startServer };
