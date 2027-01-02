const path = require('path');

// A hosted Turso database when its address is set, otherwise a local SQLite file
const remoteUrl = process.env.TURSO_DATABASE_URL;
const db = remoteUrl
  ? require('@libsql/client/http').createClient({ url: remoteUrl, authToken: process.env.TURSO_AUTH_TOKEN })
  : require('@libsql/client').createClient({
      url: `file:${process.env.DB_PATH || path.join(__dirname, 'queuemate.db')}`,
    });

const runQuery = async (sql, args = []) => {
  const result = await db.execute({ sql, args });
  return { changes: result.rowsAffected, lastID: Number(result.lastInsertRowid) };
};

const allQuery = async (sql, args = []) => (await db.execute({ sql, args })).rows;

const getQuery = async (sql, args = []) => (await allQuery(sql, args))[0];

// Several changes that happen together or not at all
const batch = (statements) => db.batch(statements, 'write');

// Returns true if the column was missing and has been added
const addColumn = async (table, column, type) => {
  const columns = await allQuery(`PRAGMA table_info(${table})`);
  if (columns.some((c) => c.name === column)) return false;
  try {
    await runQuery(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  } catch (err) {
    // Another server instance was starting at the same moment and added it
    if (/duplicate column/i.test(err.message)) return false;
    throw err;
  }
  return true;
};

// Create tables function
const createTables = async () => {
  const queries = [
    `CREATE TABLE IF NOT EXISTS businesses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      phone TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    
    `CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      price REAL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    
    `CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    
    `CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
      service_id INTEGER REFERENCES services(id),
      staff_id INTEGER REFERENCES staff(id),
      customer_name TEXT NOT NULL,
      customer_phone TEXT,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      duration_minutes INTEGER,
      status TEXT DEFAULT 'confirmed',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,
    
    `CREATE TABLE IF NOT EXISTS queue_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
      token_number INTEGER NOT NULL,
      token_date TEXT,
      customer_name TEXT,
      status TEXT DEFAULT 'waiting',
      called_at DATETIME,
      completed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      expires_at DATETIME NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS login_failures (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      expires_at DATETIME NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS google_states (
      state_hash TEXT PRIMARY KEY,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      expires_at DATETIME NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL,
      reference TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT,
      paid_until TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS autopay (
      business_id INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      subscription_id TEXT,
      link TEXT,
      next_charge TEXT,
      synced_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS settings (
      name TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`
  ];

  await db.batch(queries, 'write');

  // Upgrades for databases created by older versions
  if (await addColumn('queue_tokens', 'token_date', 'TEXT')) {
    await runQuery('UPDATE queue_tokens SET token_date = date(created_at)');
  }
  if (await addColumn('appointments', 'duration_minutes', 'INTEGER')) {
    await runQuery(`UPDATE appointments SET duration_minutes =
      COALESCE((SELECT duration_minutes FROM services WHERE id = service_id), 60)`);
  }
  await addColumn('queue_tokens', 'customer_phone', 'TEXT');
  await addColumn('queue_tokens', 'key_hash', 'TEXT');
  await addColumn('businesses', 'self_tokens', 'INTEGER NOT NULL DEFAULT 0');
  await addColumn('businesses', 'sheet_id', 'TEXT');
  await addColumn('businesses', 'sheet_day', 'TEXT');
  await addColumn('businesses', 'sheet_saved_at', 'DATETIME');
  await addColumn('businesses', 'sheet_error', 'TEXT');
  await addColumn('businesses', 'google_permission', 'TEXT');
  await addColumn('businesses', 'closed_month', 'TEXT');
  await addColumn('businesses', 'paid_until', 'TEXT');
  // Accounts from before the subscription get their free month from now
  await runQuery("UPDATE businesses SET paid_until = date('now', '+30 days') WHERE paid_until IS NULL");
  // A UPI reference can only be used once
  await runQuery("CREATE UNIQUE INDEX IF NOT EXISTS idx_reference ON payments (reference) WHERE status != 'rejected'");
  // One sheet belongs to one business, so nobody can write into another one's sheet
  await runQuery('CREATE UNIQUE INDEX IF NOT EXISTS idx_sheet ON businesses (sheet_id)');
  await runQuery('CREATE INDEX IF NOT EXISTS idx_queue_day ON queue_tokens (business_id, token_date)');
};

module.exports = { runQuery, getQuery, allQuery, batch, createTables };
