const crypto = require('crypto');
const { runQuery, getQuery } = require('./db');

// Talking to Google. An owner's sheet is reached with the permission that the owner gave in "Connect with
// Google". It only covers files that QueueMate made itself. Sheets connected by link before that
// button existed still use the service account.

const SHEETS = process.env.GOOGLE_SHEETS_URL || 'https://sheets.googleapis.com/v4/spreadsheets';
const OAUTH = process.env.GOOGLE_OAUTH_URL || 'https://oauth2.googleapis.com';
const CONSENT = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
const canLogin = !!(clientId && clientSecret);

// The key file of the service account, pasted into one setting
let account = null;
if (process.env.GOOGLE_SERVICE_ACCOUNT) {
  try {
    const { client_email: email, private_key: key, token_uri: tokenUrl } = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT);
    if (email && key && tokenUrl) account = { email, key, tokenUrl };
  } catch {
    account = null;
  }
  if (!account) console.error('GOOGLE_SERVICE_ACCOUNT is not a complete key file');
}

// An error with a message the owner can act on
class SheetError extends Error {}

const request = async (url, options) => {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new SheetError('Google did not answer. Please try again in a few minutes.');
  }
};

// The stored permission is encrypted, so a copy of the database alone opens nobody's sheet
const secretKey = () => crypto.hkdfSync('sha256', clientSecret, '', 'queuemate google permission', 32);
const encrypt = (text) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(secretKey()), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
};
const decrypt = (stored) => {
  try {
    const all = Buffer.from(stored, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(secretKey()), all.subarray(0, 12));
    decipher.setAuthTag(all.subarray(12, 28));
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw new SheetError('Please connect Google again.');
  }
};

const ownerAccess = async (permission) => {
  if (!canLogin) throw new SheetError('Google Sheets is not set up yet.');
  const res = await request(`${OAUTH}/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token', refresh_token: decrypt(permission), client_id: clientId, client_secret: clientSecret,
    }),
  });
  if (res.ok) return (await res.json()).access_token;
  const { error } = await res.json().catch(() => ({}));
  if (error === 'invalid_grant') throw new SheetError('Google access was removed or has ended. Please connect Google again.');
  throw new Error(`Google refused the permission (${res.status} ${error})`);
};

const serviceAccess = async () => {
  if (!account) throw new SheetError('Google Sheets is not set up yet.');
  const seconds = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claim = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: account.email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: account.tokenUrl,
    iat: seconds, exp: seconds + 3600,
  })}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(claim), account.key).toString('base64url');
  const res = await request(account.tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claim}.${signature}` }),
  });
  if (!res.ok) throw new SheetError('Google does not accept the QueueMate key. It has to be set up again.');
  return (await res.json()).access_token;
};

// Returns a function that calls Google Sheets for one business
const openSheets = async (permission) => {
  const access = permission ? await ownerAccess(permission) : await serviceAccess();
  return async (path, body) => {
    const res = await request(`${SHEETS}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (res.ok) return res.json();
    if (res.status === 403) {
      if (/SERVICE_DISABLED|has not been used in project/.test(await res.text())) {
        throw new SheetError('The Google Sheets API is not turned on in the Google Cloud project yet.');
      }
      throw new SheetError(permission
        ? 'QueueMate may no longer write to this sheet. Please connect Google again.'
        : `QueueMate may not write to this sheet. Share it with ${account.email} as Editor.`);
    }
    if (res.status === 404) throw new SheetError('This sheet was not found. It may have been deleted.');
    if (res.status === 400) throw new SheetError('Google could not save to this file. Please use a normal Google Sheet, not an uploaded Excel file.');
    if (res.status === 429) throw new SheetError('Google is busy. Please try again in a few minutes.');
    throw new Error(`Google Sheets answered ${res.status}`);
  };
};

// ---- Connect with Google ----

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');

// The address of Google's permission page. The state ties the answer to this business.
const consentUrl = async (businessId, redirectUri) => {
  const state = crypto.randomBytes(24).toString('hex');
  await runQuery("DELETE FROM google_states WHERE expires_at <= datetime('now')");
  await runQuery(
    "INSERT INTO google_states (state_hash, business_id, expires_at) VALUES (?, ?, datetime('now', '+15 minutes'))",
    [hash(state), businessId]
  );
  return `${CONSENT}?${new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent', state,
  })}`;
};

// Turns Google's one-time code into a lasting permission, encrypted for the database
const finishConsent = async (businessId, code, state, redirectUri) => {
  const known = await getQuery(
    "DELETE FROM google_states WHERE state_hash = ? AND business_id = ? AND expires_at > datetime('now') RETURNING business_id",
    [hash(state), businessId]
  );
  if (!known) throw new SheetError('This took too long. Please press Connect with Google again.');
  const res = await request(`${OAUTH}/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri,
    }),
  });
  if (!res.ok) throw new SheetError('Google did not accept this. Please press Connect with Google again.');
  const data = await res.json();
  if (!data.refresh_token || !String(data.scope).split(' ').includes(SCOPE)) {
    throw new SheetError('QueueMate needs the permission for its own file. Please connect again and allow it.');
  }
  return encrypt(data.refresh_token);
};

// Gives the permission back to Google. If that fails, the owner can still remove it in the Google account.
const revoke = async (permission) => {
  try {
    await request(`${OAUTH}/revoke`, { method: 'POST', body: new URLSearchParams({ token: decrypt(permission) }) });
  } catch (err) {
    console.error('Could not give back a Google permission:', err.message);
  }
};

module.exports = { SheetError, canLogin, serviceEmail: account?.email || null, openSheets, consentUrl, finishConsent, revoke };
