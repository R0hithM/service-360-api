import 'reflect-metadata';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import { Pool } from 'pg';

dotenv.config();

(async () => {
  const pool = new Pool({
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT),
    user: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD,
    database: process.env.DATABASE_NAME,
    connectionTimeoutMillis: 10000,
  });

  // 1. pg_trgm extension (needed by the leads customer_name similarity index).
  let trgm = true;
  try {
    await pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    console.log('pg_trgm: ok');
  } catch (error) {
    trgm = false;
    console.log('pg_trgm skipped:', error instanceof Error ? error.message : String(error));
  }

  // 2. Lead CRM section of POSTGRES_DB.sql (re-runnable by design).
  const all = fs.readFileSync('POSTGRES_DB.sql', 'utf8').split('\n');
  let section = all.slice(1439, 1646).join('\n');
  if (!trgm) {
    section = section
      .split('\n')
      .filter((line) => !line.includes('gin_trgm_ops'))
      .join('\n');
    console.log('trgm index statement removed');
  }
  if (!section.includes('CREATE TABLE IF NOT EXISTS leads')) {
    throw new Error('Lead section boundary looks wrong - aborting');
  }
  await pool.query(section);
  console.log('lead section applied');

  // 3. Verify.
  const cols = await pool.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_name IN ('leads','lead_products','lead_followups','lead_logs','lead_value_adjustments')
     ORDER BY table_name, ordinal_position`,
  );
  const grouped: Record<string, string[]> = {};
  for (const row of cols.rows) {
    (grouped[row.table_name] ??= []).push(row.column_name);
  }
  for (const [table, names] of Object.entries(grouped)) {
    console.log(`${table}: ${names.join(', ')}`);
  }

  await pool.end();
})().catch((error) => {
  console.error('APPLY ERROR:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
