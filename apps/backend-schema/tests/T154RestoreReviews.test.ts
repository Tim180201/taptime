import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { applyMigrationSet, loadMigrations, migrate } from '../src/index.js';
import { closePoolAndDropTestDatabase } from './support/postgresTestDatabaseCleanup.mjs';

const connectionString = process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_b3';
const pool = new Pool({connectionString});
const signature = 'taptime_server.read_own_restore_reviews_v1(uuid,uuid,uuid)';
const read = 'SELECT * FROM taptime_server.read_own_restore_reviews_v1($1,$2,$3)';
let db: PoolClient;
let own: string[], colleague: string[], foreign: string[], operation: string;
beforeAll(async () => { await migrate(pool); });
afterAll(() => pool.end());
async function actor(organization: string = randomUUID()) {
  const user = randomUUID(), membership = randomUUID();
  await db.query("INSERT INTO taptime_server.organizations(id,name) VALUES($1,'Fixture') ON CONFLICT DO NOTHING",[organization]);
  await db.query('INSERT INTO taptime_server.users(id) VALUES($1)',[user]);
  await db.query(`INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,created_by_user_id)
    VALUES($3,$1,$2,'employee',$2)`,[organization,user,membership]);
  return [organization,user,membership];
}
beforeEach(async () => {
  db = await pool.connect();
  await db.query('BEGIN');
  own = await actor();
  colleague = await actor(own[0]);
  foreign = await actor();
  operation = randomUUID();
  await db.query(`INSERT INTO taptime_server.restore_recovery_operations
    (id,cluster_identifier,timeline_id,target_kind,replay_lsn,time_basis)
    VALUES($1,'0000000000000000',1,'latest','0/1','no_replayed_transaction')`,[operation]);
});
afterEach(async () => { await db.query('ROLLBACK'); db.release(); });

async function evidence(owner: string[], minute: number) {
  const workEventId = randomUUID(), occurredAt = new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
  const result = await db.query(`INSERT INTO taptime_server.restore_recovery_evidence
    (organization_id,user_id,membership_id,operation_id,binding_digest,device_sequence,claimed_work_event_id,
     claimed_receipt_id,envelope,request_hash,evidence_digest,reason)
    VALUES($1,$2,$3,$4,sha256(convert_to($5::uuid::text,'UTF8')),1,$5,gen_random_uuid(),$6,
     repeat('a',64),repeat('b',64),'origin_lost') RETURNING id`,
    [...owner,operation,workEventId,JSON.stringify({evidence:{workEvent:{id:workEventId,occurredAt}}})]);
  return { id:result.rows[0].id, workEventId, occurredAt };
}
async function deny(args: string[]) {
  await db.query('SAVEPOINT denial');
  await expect(db.query(read,args)).rejects.toMatchObject({code:'42501'});
  await db.query('ROLLBACK TO denial');
}
it('lists only own unresolved evidence, oldest first, and counts before limiting',async()=>{
  const closed = await evidence(own, -1);
  await db.query(`INSERT INTO taptime_server.restore_recovery_resolutions
    (organization_id,evidence_id,actor_user_id,actor_membership_id,command_id,request_payload,resolution,reason)
    VALUES($1,$4,$2,$3,gen_random_uuid(),'{}','completeness_unconfirmed','Fixture')`,[...own,closed.id]);
  await evidence(colleague,-2);
  await evidence(foreign,-3);
  const rows = [];
  for (let minute = 52; minute >= 0; minute--) rows.unshift(await evidence(own,minute));
  await db.query('SET LOCAL ROLE taptime_identity_resolver');
  const result = await db.query(read,own);
  expect(result.rows).toEqual(rows.slice(0,50).map(row=>({
    work_event_id:row.workEventId,occurred_at:new Date(row.occurredAt),total_count:String(rows.length),
  })));
});
it.each(['organization','user','membership'] as const)('rejects a mismatched %s',async dimension=>{
  const args = [...own];
  const index = ['organization','user','membership'].indexOf(dimension);
  args[index] = foreign[index]!;
  await db.query('SET LOCAL ROLE taptime_identity_resolver');
  await deny(args);
});
it.each(['revoked','paused'])('rejects a %s context',async kind=>{
  if (kind === 'revoked') await db.query(`UPDATE taptime_server.memberships SET revoked_at=now(),
    row_version=row_version+1 WHERE id=$1`,[own[2]]);
  else await db.query(`UPDATE taptime_server.organizations SET status='paused',paused_at=now(),
    pause_reason='Fixture',row_version=row_version+1 WHERE id=$1`,[own[0]]);
  await db.query('SET LOCAL ROLE taptime_identity_resolver');
  await deny(own);
});
it('requires the active resolver role even for a caller with EXECUTE',async()=>{
  await deny(own); // Installer has EXECUTE, but has not selected the resolver role.
});
const runtimeRoles = "rolname LIKE 'taptime_%' AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcanlogin";
it('grants EXECUTE only to the resolver role',async()=>{
  const rights = await db.query(`SELECT rolname FROM pg_roles WHERE ${runtimeRoles}
    AND has_function_privilege(oid,$1,'EXECUTE')`,[signature]);
  expect(rights.rows.map(r=>r.rolname)).toEqual(['taptime_identity_resolver']);
  await db.query('SET LOCAL ROLE taptime_server_lifecycle');
  await deny(own);
});
const reviewTables = ['restore_recovery_evidence','restore_recovery_resolutions'];
async function tableAccess(database: Pool) {
  const snapshot = await database.query(`SELECT c.relname,c.relowner::regrole::text AS owner,
      c.relacl::text AS table_acl,c.relrowsecurity,c.relforcerowsecurity,
      (SELECT jsonb_object_agg(a.attname,a.attacl::text) FROM pg_attribute a
        WHERE a.attrelid=c.oid AND a.attacl IS NOT NULL AND NOT a.attisdropped) AS column_acls,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.policyname) FROM pg_policies p
        WHERE p.schemaname='taptime_server' AND p.tablename=c.relname) AS policies
    FROM pg_class c WHERE c.relnamespace='taptime_server'::regnamespace
      AND c.relname=ANY($1) ORDER BY c.relname`,[reviewTables]);
  expect(snapshot.rows.map(row=>row.relname)).toEqual(reviewTables);
  return snapshot.rows;
}
it('preserves both tables’ grants, column grants, RLS and policies when upgrading to 075',async()=>{
  const name = `t154_upgrade_${randomUUID().replaceAll('-','')}`;
  const url = new URL(connectionString);
  url.pathname = '/' + name;
  await pool.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  const upgrade = new Pool({connectionString:url.href});
  try {
    const migrations = await loadMigrations();
    const index = migrations.findIndex(m=>m.version==='075');
    expect(index).toBeGreaterThan(0);
    await applyMigrationSet(upgrade,migrations.slice(0,index));
    const before = await tableAccess(upgrade);
    await applyMigrationSet(upgrade,[migrations[index]!]);
    expect(await tableAccess(upgrade)).toEqual(before);
  } finally {
    await closePoolAndDropTestDatabase({targetPool:upgrade,installerPool:pool,databaseName:name});
  }
});
it('denies the session resolver direct reads of both review tables',async()=>{
  await db.query('SET LOCAL ROLE taptime_identity_resolver');
  for (const table of reviewTables) {
    const rights = await db.query("SELECT has_any_column_privilege(current_user,$1,'SELECT') AS direct",[`taptime_server.${table}`]);
    expect(rights.rows).toEqual([{direct:false}]);
    await db.query('SAVEPOINT denial');
    await expect(db.query(`SELECT * FROM taptime_server.${table}`)).rejects.toMatchObject({code:'42501'});
    await db.query('ROLLBACK TO denial');
  }
});
