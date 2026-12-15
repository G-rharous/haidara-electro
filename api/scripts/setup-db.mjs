import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const here = path.dirname(fileURLToPath(import.meta.url));

try {
  const schema = await fs.readFile(path.join(here, '..', 'schema.sql'), 'utf8');
  await pool.query(schema);
  console.log('Database schema is ready.');
} finally {
  await pool.end();
}
