const crypto = require('crypto');
const { promisify } = require('util');
const { runQuery, getQuery, allQuery } = require('./db');

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 7;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MINUTES = 15;

const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${key.toString('hex')}`;
};

const verifyPassword = async (password, stored) => {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const key = await scrypt(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
};

// Older versions saved passwords as plain text. Hash any that remain.
const hashOldPasswords = async () => {
  const rows = await allQuery("SELECT id, password FROM businesses WHERE password NOT LIKE 'scrypt$%'");
  for (const row of rows) {
    await runQuery('UPDATE businesses SET password = ? WHERE id = ?', [await hashPassword(row.password), row.id]);
  }
};

// Only a hash of the token is stored, so a leaked database can't be used to log in.
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const createSession = async (businessId) => {
  const token = crypto.randomBytes(32).toString('hex');
  await runQuery("DELETE FROM sessions WHERE expires_at <= datetime('now')");
  await runQuery(
    `INSERT INTO sessions (token_hash, business_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`,
    [hashToken(token), businessId]
  );
  return token;
};

const readToken = (req) => (req.get('authorization') || '').replace(/^Bearer /, '');

const endSession = (req) => runQuery('DELETE FROM sessions WHERE token_hash = ?', [hashToken(readToken(req))]);

// Sets req.businessId. If the URL names a business, it must be the caller's own.
const requireAuth = async (req, res, next) => {
  const session = await getQuery(
    "SELECT business_id FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')",
    [hashToken(readToken(req))]
  );
  if (!session) return res.status(401).json({ error: 'Please log in' });
  if (req.params.businessId && Number(req.params.businessId) !== session.business_id) {
    return res.status(403).json({ error: 'Not allowed' });
  }
  req.businessId = session.business_id;
  next();
};

// Slows down password guessing and token flooding. Stored in the database so it works across server instances.
const loginBlocked = async (key, max = MAX_FAILURES) => {
  const row = await getQuery(
    "SELECT count FROM login_failures WHERE key = ? AND expires_at > datetime('now')", [key]
  );
  return !!row && row.count >= max;
};
const recordFailure = async (key) => {
  await runQuery("DELETE FROM login_failures WHERE expires_at <= datetime('now')");
  await runQuery(
    `INSERT INTO login_failures (key, count, expires_at) VALUES (?, 1, datetime('now', '+${FAILURE_WINDOW_MINUTES} minutes'))
     ON CONFLICT (key) DO UPDATE SET count = count + 1`,
    [key]
  );
};
const clearFailures = (key) => runQuery('DELETE FROM login_failures WHERE key = ?', [key]);

module.exports = {
  hashPassword, verifyPassword, hashOldPasswords, hashToken, createSession, endSession,
  requireAuth, loginBlocked, recordFailure, clearFailures,
};
