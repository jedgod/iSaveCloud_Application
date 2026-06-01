const {Pool} = require('pg');

const pool = new Pool({
  host: process.env.PGHOST || 'localhost',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'Etikese1986',
  database: process.env.PGDATABASE || 'isavecloudapp',
});

module.exports = {
  pool,
};
