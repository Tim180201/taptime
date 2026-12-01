import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { expect, it } from 'vitest';
import { applyMigrationSet, loadMigrations } from '../src/index.js';
import { seedB3 } from './fixtures.js';
import { closePoolAndDropTestDatabase } from './support/postgresTestDatabaseCleanup.mjs';

async function snapshot(db: PoolClient) {
  const usage = await db.query(`SELECT o.id, instant,
      taptime_server.organization_monthly_usage_v1(o.id, instant, o.created_at)::text AS result
    FROM taptime_server.organizations o CROSS JOIN unnest(ARRAY[
      '2026-06-30T21:59:59Z','2026-06-30T22:00:00Z','2026-07-31T22:30:00Z',
      '2026-10-25T01:30:00Z','2026-11-30T23:00:00Z']::timestamptz[]) instant
    ORDER BY o.id, instant`);
  const functions = await db.query(`SELECT oid::regprocedure::text AS signature, prorettype, proowner, proacl,
      proconfig, prosecdef, provolatile FROM pg_proc WHERE pronamespace='taptime_server'::regnamespace ORDER BY oid`);
  const relations = await db.query(`SELECT c.oid, c.relowner, c.relacl, a.attnum, a.attacl
    FROM pg_class c LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE c.relnamespace='taptime_server'::regnamespace ORDER BY c.oid,a.attnum`);
  return { usage: usage.rows, functions: functions.rows, relations: relations.rows };
}

it('preserves monthly usage, signatures, owners and privileges when upgrading from 076', async () => {
  const url = new URL(process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1/taptime_b3');
  const installer = new Pool({ connectionString: url.href });
  const name = 't146_upgrade_' + randomUUID().replaceAll('-', '');
  url.pathname = '/' + name;
  const pool = new Pool({ connectionString: url.href });
  try {
    await installer.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
    const migrations = await loadMigrations();
    await applyMigrationSet(pool, migrations.filter(m => m.version < '077'));
    await seedB3(pool);
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const before = await snapshot(db);
      await db.query(migrations.find(m => m.version === '077')!.sql);
      expect(await snapshot(db)).toEqual(before);
    } finally { await db.query('ROLLBACK'); db.release(); }
  } finally {
    await closePoolAndDropTestDatabase({ targetPool: pool, installerPool: installer, databaseName: name });
    await installer.end();
  }
});
