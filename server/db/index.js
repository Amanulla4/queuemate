const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Create SQLite database file
const dbPath = process.env.DB_PATH || path.join(__dirname, 'queuemate.db');
const db = new sqlite3.Database(dbPath);

// Helper to run queries with promises
const runQuery = (query, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(query, params, function(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
};

const getQuery = (query, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(query, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

const allQuery = (query, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

// Returns true if the column was missing and has been added
const addColumn = async (table, column, type) => {
  const columns = await allQuery(`PRAGMA table_info(${table})`);
  if (columns.some((c) => c.name === column)) return false;
  await runQuery(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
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
    )`
  ];

  for (const query of queries) {
    await runQuery(query);
  }

  // Upgrades for databases created by older versions
  if (await addColumn('queue_tokens', 'token_date', 'TEXT')) {
    await runQuery('UPDATE queue_tokens SET token_date = date(created_at)');
  }
  if (await addColumn('appointments', 'duration_minutes', 'INTEGER')) {
    await runQuery(`UPDATE appointments SET duration_minutes =
      COALESCE((SELECT duration_minutes FROM services WHERE id = service_id), 60)`);
  }
  await runQuery('CREATE INDEX IF NOT EXISTS idx_queue_day ON queue_tokens (business_id, token_date)');
};

module.exports = { db, runQuery, getQuery, allQuery, createTables };
