import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { expect, it } from 'vitest';
import { applyMigrationSet, loadMigrations } from '../src/index.js';
import { ids, seedB3 } from './fixtures.js';
import { closePoolAndDropTestDatabase } from './support/postgresTestDatabaseCleanup.mjs';

async function snapshot(db: PoolClient) {
  const rights = await db.query(`SELECT c.relname,c.relacl::text,a.attname,a.attacl::text
    FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE c.relnamespace='taptime_server'::regnamespace AND c.relkind IN ('r','p','v','m')
    ORDER BY c.relname,a.attnum`);
  await db.query("SET LOCAL ROLE taptime_platform_operator");
  await db.query("SELECT taptime_server.read_operator_session_v1('test','t156')");
  const operator = [];
  for (const version of [1,2,3,4]) {
    const row = await db.query(`SELECT taptime_server.read_operator_overview_v${version}()::text AS bytes`);
    operator.push(row.rows[0].bytes);
  }
  await db.query('SET LOCAL ROLE taptime_membership_manager');
  await db.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
    set_config('app.membership_id','12000000-0000-4000-8000-000000000001',true),set_config('app.membership_role','administrator',true)`,[ids.organizationA,ids.adminA]);
  const customer = (await db.query('SELECT taptime_server.read_organization_package_v1()::text AS bytes')).rows[0].bytes;
  expect(customer).toBeTruthy();
  const summaries = [];
  const bounds = "'2026-06-30T22:00Z'::timestamptz,'2026-07-31T22:00Z'::timestamptz";
  for (const [index,args] of ['NULL,NULL,NULL,20','NULL,NULL,NULL,20','NULL,NULL,NULL,20',
    'NULL,NULL,NULL,20,'+bounds,'NULL,NULL,NULL,NULL,20,'+bounds+',NULL','NULL,NULL,NULL,NULL,20,'+bounds+',NULL'].entries()) {
    const rows = await db.query(`SELECT r.result_status,to_jsonb(r)::text AS bytes
      FROM taptime_server.read_managed_active_summary_v${index+1}(${args}) r`);
    expect(rows.rows[0].result_status).toBe('succeeded');
    summaries.push(rows.rows.map(row=>row.bytes));
  }
  await db.query('RESET ROLE');
  return {rights:rights.rows,operator,customer,summaries};
}

it('preserves every table and column grant and legacy operator and customer bytes across 076',async()=>{
  const url = new URL(process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1/taptime_b3');
  const installer = new Pool({connectionString:url.href});
  const name = 't156_upgrade_'+randomUUID().replaceAll('-','');
  url.pathname = '/'+name;
  const pool = new Pool({connectionString:url.href});
  try {
    await installer.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
    const migrations = await loadMigrations();
    await applyMigrationSet(pool,migrations.filter(m=>m.version<'076'));
    await seedB3(pool);
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("INSERT INTO taptime_server.platform_operators(issuer,subject) VALUES('test','t156')");
      const before = await snapshot(db);
      await db.query(migrations.find(m=>m.version==='076')!.sql);
      expect(await snapshot(db)).toEqual(before);
    } finally { await db.query('ROLLBACK'); db.release(); }
  } finally {
    await closePoolAndDropTestDatabase({targetPool:pool,installerPool:installer,databaseName:name});
    await installer.end();
  }
});
