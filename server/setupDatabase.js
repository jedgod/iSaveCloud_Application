require('dotenv').config();

const {Client} = require('pg');

const dbName = process.env.PGDATABASE || 'isavecloudapp';
const isSafeIdentifier = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(dbName);

if (!isSafeIdentifier) {
  throw new Error(
    'PGDATABASE must use only letters, numbers, and underscores, and cannot start with a number.',
  );
}

async function setupDatabase() {
  const adminClient = new Client({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || 'Etikese1986',
    database: 'postgres',
  });

  await adminClient.connect();

  const existsResult = await adminClient.query(
    'SELECT 1 FROM pg_database WHERE datname = $1',
    [dbName],
  );

  if (existsResult.rowCount === 0) {
    await adminClient.query(`CREATE DATABASE "${dbName}"`);
    console.log(`Database created: ${dbName}`);
  } else {
    console.log(`Database already exists: ${dbName}`);
  }

  await adminClient.end();

  const appClient = new Client({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || 'Etikese1986',
    database: dbName,
  });

  await appClient.connect();
  await appClient.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      plan TEXT NOT NULL DEFAULT 'trial',
      trial_started_at TIMESTAMP WITH TIME ZONE,
      trial_expires_at TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);

  await appClient.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS password_hash TEXT,
    ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'trial',
    ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS trial_expires_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
  `);

  await appClient.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'users_role_check'
      ) THEN
        ALTER TABLE users
        ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'user'));
      END IF;
    END
    $$;
  `);

  await appClient.query(`
    CREATE TABLE IF NOT EXISTS auth_tokens (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);

  await appClient.query(
    'CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_id ON auth_tokens(user_id)',
  );

  const adminEmail = process.env.ADMIN_EMAIL
    ? String(process.env.ADMIN_EMAIL).trim().toLowerCase()
    : null;

  if (adminEmail) {
    await appClient.query('UPDATE users SET role = $1 WHERE email = $2', [
      'admin',
      adminEmail,
    ]);
    console.log(`Admin role granted (if user exists): ${adminEmail}`);
  }

  await appClient.end();

  console.log('Schema ready: users and auth_tokens tables');
}

setupDatabase().catch(err => {
  console.error('Database setup failed:', err.message);
  process.exit(1);
});
