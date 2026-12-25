'use strict';

// Small wrapper over node-postgres that keeps the prepare().get/all/run shape
// the routes were written with. "?" placeholders become $1, $2, …
const { Pool, types } = require('pg');

types.setTypeParser(20, Number); // bigint (COUNT, SUM, timestamps)
types.setTypeParser(1700, Number); // numeric

let pool;

function getPool() {
  if (pool) return pool;
  const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!raw) throw new Error('DATABASE_URL is not set (use the Supabase "Transaction pooler" connection string)');
  const url = new URL(raw);
  url.searchParams.delete('sslmode'); // the ssl option below decides
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  // Supabase signs with its own CA: set DATABASE_CA to its certificate to also verify it
  // Accepts the PEM as-is or pasted on one line with literal "\n"
  const ca = process.env.DATABASE_CA?.replace(/\\n/g, '\n').trim() || '';
  if (!local && !ca) {
    console.warn('[SIDJONG database] DATABASE_CA is not set: the TLS connection is encrypted but the server certificate is not verified');
  }
  pool = new Pool({
    connectionString: url.toString(),
    max: 3,
    idleTimeoutMillis: 10000,
    ssl: local ? false : ca ? { ca } : { rejectUnauthorized: false },
  });
  pool.on('error', (err) => console.error('[SIDJONG database]', err.message));
  return pool;
}

function statements(run) {
  return {
    prepare(sql) {
      let n = 0;
      const text = sql.replace(/\?/g, () => `$${++n}`);
      return {
        get: async (...params) => (await run(text, params)).rows[0],
        all: async (...params) => (await run(text, params)).rows,
        run: async (...params) => {
          const res = await run(text, params);
          return { changes: res.rowCount, lastInsertRowid: res.rows[0]?.id };
        },
      };
    },
    exec: (sql) => run(sql),
  };
}

const db = statements((text, params) => getPool().query(text, params));

db.tx = async (work) => {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(statements((text, params) => client.query(text, params)));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

module.exports = { db };
