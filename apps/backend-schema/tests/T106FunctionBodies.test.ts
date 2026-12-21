import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { applyMigrationSet, loadMigrations, type Migration } from '../src/index.js';
import { functionBodyDrift, latestFunctionBodies, type StoredFunction } from './support/migrationFunctionBodies.js';
import { closePoolAndDropTestDatabase } from './support/postgresTestDatabaseCleanup.mjs';

const requiredFunctions = [
  'strict_assignments_v1', 'target_not_assigned_v1', 'membership_target_in_scope_v1', 'membership_may_choose_time_target_v1',
  'lock_active_work_target_v1', 'lock_offline_capture_projection_v1', 'lock_offline_capture_projection_v2',
  'lock_offline_capture_projection_v3', 'receive_restore_evidence_v1',
  'enforce_target_assignment_history_v1', 'has_current_target_assignment_person_authority_v1',
  'target_assignment_is_selectable_v1',
  'has_current_target_assignment_target_authority_v1', 'change_target_assignment_v1', 'read_target_assignments_v1',
  'read_mobile_work_targets_v3', 'read_time_backfill_targets_v3', 'read_customer_quota_alerts_v1',
  'read_customer_person_days_v1', 'read_customer_hours_v3', 'read_customer_hours_detail_v1', 'read_managed_active_summary_v5',
  'read_managed_memberships_v3', 'read_mobile_work_targets_v2', 'read_time_backfill_targets_v2',
  'operator_create_organization_v4', 'read_customer_hours_v1', 'read_managed_active_summary_v4', 'read_managed_active_summary_v3', 'read_mobile_work_targets_v1',
  'correct_time_record_v1', 'adjudicate_time_review_items_legacy_v1',
  'adjudicate_time_review_items_before_skip_v1', 'adjudicate_time_review_items_v1',
  'read_time_record_details_v1', 'backfill_time_record_v1', 'comment_time_record_v1', 'prepare_administration_stop_v1',
  'commit_administration_stop_v1', 'void_time_record_v1', 'operator_set_organization_status_v1', 'operator_set_organization_package_v1',
];
const connectionString = process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_b3';
const installer = new Pool({ connectionString, max: 1 });
const databaseName = `t106_function_bodies_${randomUUID().replaceAll('-', '')}`;
const url = new URL(connectionString); url.pathname = `/${databaseName}`;
const database = new Pool({ connectionString: url.href, max: 1 });
let created = false;
let migrations: readonly Migration[];
beforeAll(async () => {
  await installer.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0 ENCODING 'UTF8'`);
  created = true;
  migrations = await loadMigrations();
  await applyMigrationSet(database, migrations);
});
afterAll(async () => {
  if (created) await closePoolAndDropTestDatabase({ targetPool: database, installerPool: installer, databaseName });
  else await database.end();
  await installer.end();
});

async function functions(client: Pool | PoolClient): Promise<StoredFunction[]> {
  return (await client.query<StoredFunction>(`SELECT proname AS name, pronargs AS arity, prosrc AS body
    FROM pg_proc WHERE pronamespace='taptime_server'::regnamespace AND prokind='f' ORDER BY proname,pronargs`)).rows;
}

it('T106 matches every changed function to its last explicit CREATE after all migrations', async () => {
  const actual = await functions(database), expected = latestFunctionBodies(migrations);
  expect(actual.filter(row => requiredFunctions.includes(row.name)).map(row => row.name).sort())
    .toEqual([...requiredFunctions].sort());
  expect(functionBodyDrift(actual.filter(row => requiredFunctions.includes(row.name)), expected)).toEqual([]);
  const otherDrift = functionBodyDrift(actual.filter(row => !requiredFunctions.includes(row.name)), expected);
  // TL scope: report other existing drift without changing unrelated functions.
  if (otherDrift.length) console.warn('Outside T106, explicit migration body drift:', otherDrift);
  else console.info('All taptime_server function bodies match their last explicit CREATE.');
});

it('T106 detects an intentionally replaced database body and passes again after rollback', async () => {
  const client = await database.connect(), expected = latestFunctionBodies(migrations);
  const drift = async () => functionBodyDrift((await functions(client)).filter(row => row.name === 'comment_time_record_v1'), expected);
  try {
    expect(await drift()).toEqual([]);
    await client.query('BEGIN');
    await client.query(`CREATE OR REPLACE FUNCTION taptime_server.comment_time_record_v1(request jsonb)
      RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
      AS $probe$ BEGIN RETURN '{}'::jsonb; END $probe$`);
    expect(await drift()).toEqual([expect.stringContaining('comment_time_record_v1/1:')]);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  expect(functionBodyDrift((await functions(database)).filter(row => row.name === 'comment_time_record_v1'), expected)).toEqual([]);
});
