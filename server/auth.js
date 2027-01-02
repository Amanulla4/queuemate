const crypto = require('crypto');
const { promisify } = require('util');
const { runQuery, getQuery, allQuery } = require('./db');

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 7;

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

// Counts one attempt and returns true if there were too many. Counting and checking is one step, so
// many requests at the same moment can't slip through. Stored in the database so it works across
// server instances.
const tooMany = async (key, max, minutes = 15) => {
  const until = `datetime('now', '+${Number(minutes)} minutes')`;
  await runQuery("DELETE FROM login_failures WHERE expires_at <= datetime('now')");
  const { count } = await getQuery(
    `INSERT INTO login_failures (key, count, expires_at) VALUES (?, 1, ${until})
     ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`,
    [key]
  );
  return count > max;
};
const clearAttempts = (key) => runQuery('DELETE FROM login_failures WHERE key = ?', [key]);

// Returns what is wrong with a new password, or null
const COMMON = new Set(`password passw0rd p@ssword p@ssw0rd qwerty qwertyui qwertyuiop asdfghjkl zxcvbnm 1q2w3e4r
  1q2w3e4r5t 1qaz2wsx abcdefgh abcd iloveyou welcome admin administrator letmein sunshine princess football
  cricket india bharat krishna jaishreeram abc queuemate clinic hospital salon business`.split(/\s+/));
const passwordProblem = (password, email) => {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    return 'Password must be at least 8 characters';
  }
  const lower = password.toLowerCase();
  // "Password@123" is as easy to guess as "password"
  const word = lower.replace(/[\d\W_]+$/, '');
  if (/^\d+$/.test(password) || /^(.)\1+$/.test(password) || COMMON.has(lower) || COMMON.has(word)
    || lower === email || word === email.split('@')[0]) {
    return 'This password is too easy to guess. Please choose another one.';
  }
  return null;
};

// Logs out every device and returns a new session for this one
const replaceSessions = async (businessId) => {
  await runQuery('DELETE FROM sessions WHERE business_id = ?', [businessId]);
  return createSession(businessId);
};

// Checked when the email is unknown, so the answer takes equally long and does not reveal that
let decoy;
const checkPassword = async (password, stored) => {
  decoy = decoy || hashPassword(crypto.randomBytes(16).toString('hex'));
  const correct = await verifyPassword(password, stored || await decoy);
  return !!stored && correct;
};

module.exports = {
  hashPassword, checkPassword, hashOldPasswords, hashToken, createSession, replaceSessions, endSession,
  requireAuth, tooMany, clearAttempts, passwordProblem,
};
