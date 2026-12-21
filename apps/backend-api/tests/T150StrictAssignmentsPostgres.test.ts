import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { applyMigrationSet, loadMigrations } from '../../backend-schema/src/index.js';
import { ids, seedB3, truncateB3 } from '../../backend-schema/tests/fixtures.js';
import { closePoolAndDropTestDatabase } from '../../backend-schema/tests/support/postgresTestDatabaseCleanup.mjs';
import { AdminWriteSessionCoordinator } from '../../backend-administration/src/AdminWriteSessionCoordinator.js';
import { MobileWorkReadCoordinator } from '../../backend-mobile-work/src/MobileWorkReadCoordinator.js';
import { TimeReviewCoordinator } from '../../backend-time-review/src/TimeReviewCoordinator.js';
import { TimeSupplementCoordinator } from '../../backend-time-review/src/TimeSupplementCoordinator.js';
import { ManualLifecycleIngestionCoordinator } from '../../backend-lifecycle/src/ManualLifecycleIngestionCoordinator.js';
import { ServerCanonicalLifecycleIngestionCoordinator } from '../../backend-lifecycle/src/ServerCanonicalLifecycleIngestionCoordinator.js';
import { OfflineCaptureLeaseCoordinator, OfflineEventReconciliationCoordinator, OfflineLifecycleIngestionCoordinator } from '../../backend-offline-sync/src/index.js';
import { TenantReadSessionCoordinator } from '@taptime/backend-read-model';
import { B5ScanContextResolver } from '../src/B5ScanContextResolver.js';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import type { BackendApiDependencies } from '../src/types.js';
import { listen, closeServer } from './fixtures.js';

const url = new URL(process.env.B3_DATABASE_URL ?? 'postgresql://localhost/taptime_b3');
const installer = new Pool({ connectionString: url.href });
const databaseName = 't150_' + randomUUID().replaceAll('-', '');
url.pathname = '/' + databaseName;
const db = new Pool({ connectionString: url.href });
const member = randomUUID(), employee = randomUUID(), manager = randomUUID(), project = randomUUID();
const org = ids.organizationA;
const admin = '12000000-0000-4000-8000-000000000001';
const other = '12000000-0000-4000-8000-000000000004';
const verifier = { verify: async (token: string) => ({ status: 'verified' as const,
  identity: { issuer: 'https://synthetic.invalid/auth', subject: token.split('.')[0]! } }) };
const archive = { requireOffsiteArchive: async () => ({ requiredWalFile: '000000010000000000000001', offsiteArchived: true }) };
const administration = new AdminWriteSessionCoordinator(db, verifier);
const leases = new OfflineCaptureLeaseCoordinator(db, verifier);
const server = createBackendHttpServer({
  administration, mobileWorkReader: new MobileWorkReadCoordinator(db, db, verifier, Buffer.alloc(32, 1).toString('base64url')),
  timeReview: new TimeReviewCoordinator(db, db, verifier), timeSupplement: new TimeSupplementCoordinator(db, verifier),
  manualLifecycleIngestor: new ManualLifecycleIngestionCoordinator(db, verifier, archive),
  lifecycleIngestor: new ServerCanonicalLifecycleIngestionCoordinator(db, verifier as never, archive),
  offlineLifecycleIngestor: new OfflineLifecycleIngestionCoordinator(db, verifier),
  offlineEventReconciliationReader: new OfflineEventReconciliationCoordinator(db, verifier),
  scanContextResolver: new B5ScanContextResolver(new TenantReadSessionCoordinator(db, verifier as never)),
} as unknown as BackendApiDependencies);
const legacy = 'application/vnd.taptime.time-details.v3+json';
const current = 'application/vnd.taptime.time-details.v4+json';
const hidden = 'Synthetic Customer A';
const page = { expectedMembershipId: member, cursor: null, limit: 20 };
const month = { fromInclusive: '2026-09-30T22:00:00.000Z', toExclusive: '2026-10-31T23:00:00.000Z' };
const settings = '/v1/administration/strict-assignments/';
const targets = '/v2/mobile/work-targets/query';
const change = (enabled: boolean) => ({ expectedMembershipId: admin, enabled, commandId: randomUUID() });
const command = () => ({ commandId: randomUUID(), installationBinding: Buffer.alloc(32, 2).toString('base64url'),
  lookupKey: Buffer.alloc(32, 3).toString('base64url') });
const manual = (targetId: string, targetType = 'customer', expectedMembershipId = member) => ({
  expectedMembershipId, workEvent: { id: randomUUID(), target: { targetType, targetId } }, receipt: { id: randomUUID(), attemptNumber: 1 },
});
const post = async (path: string, body: object, who = 'person', accept = current) => {
  const response = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + path, {
    method: 'POST', headers: { authorization: 'Bearer ' + who + '.test.token', 'content-type': 'application/json', accept },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as { status: string; enabled: boolean; unassignedCount: number; targets: object[]; decision: {status:string;reason:string} } };
};
async function setStrict(enabled = true) {
  await db.query('UPDATE taptime_server.organizations SET strict_assignments_enabled=$1,row_version=row_version+1 WHERE id=$2', [enabled, org]);
}
async function assign(assigned = true, targetId: string = ids.customerA, targetType: 'customer'|'project' = 'customer') {
  expect(await administration.changeTargetAssignment({ accessToken: 'admin-a', ...changeAssignment(assigned, targetId, targetType) }))
    .toEqual({ status: 'succeeded' });
}
const changeAssignment = (assigned: boolean, targetId: string, targetType: 'customer'|'project') =>
  ({ expectedMembershipId: admin, commandId: randomUUID(), membershipId: member, targetType, targetId, assigned });
let created = false;
beforeAll(async () => {
  await installer.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0 ENCODING 'UTF8'`); created = true;
  await applyMigrationSet(db, await loadMigrations());
  await listen(server);
});
afterAll(async () => {
  if (server.listening) await closeServer(server);
  if (created) await closePoolAndDropTestDatabase({ targetPool: db, installerPool: installer, databaseName });
  await installer.end();
});
beforeEach(async () => {
  await truncateB3(db);
  await seedB3(db);
  for (const [user, membership, role, subject] of [[employee, member, 'employee', 'person'], [randomUUID(), manager, 'standortleitung', 'lead']]) {
    await db.query('INSERT INTO taptime_server.users(id) VALUES($1)', [user]);
    await db.query("INSERT INTO taptime_server.identity_bindings(id,user_id,issuer,subject) VALUES(gen_random_uuid(),$1,'https://synthetic.invalid/auth',$2)", [user, subject]);
    await db.query("INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,display_name) VALUES($1,$2,$3,$4,$5)", [membership, org, user, role, subject]);
  }
  await db.query("INSERT INTO taptime_server.projects(id,organization_id,display_name,active) VALUES($1,$2,'Projekt Nord',true)", [project, org]);
});
const activeEmployees = async () => (await db.query(`SELECT count(*)::int AS n FROM taptime_server.memberships
  WHERE organization_id=$1 AND role='employee' AND revoked_at IS NULL`,[org])).rows[0].n as number;

it('defaults to off, warns only about active employees without selectable assignments and audits one change per command', async () => {
  const query = () => post(settings + 'query', { expectedMembershipId: admin }, 'admin-a');
  const employees = await activeEmployees();
  expect(await query()).toMatchObject({ status: 200, body: { enabled: false, unassignedCount: employees } });
  await assign(true, project, 'project');
  expect((await query()).body.unassignedCount).toBe(employees - 1);
  await assign(false,project,'project');
  expect((await query()).body.unassignedCount).toBe(employees);
  await db.query('UPDATE taptime_server.memberships SET revoked_at=clock_timestamp(),row_version=row_version+1 WHERE id=$1',[member]);
  expect((await query()).body.unassignedCount).toBe(employees - 1);
  const on = change(true);
  for (const request of [on, on, change(false), on]) expect((await post(settings + 'change', request, 'admin-a')).status).toBe(200);
  expect((await query()).body.enabled).toBe(false);
  expect((await post(settings + 'change', { ...on, enabled: false }, 'admin-a')).status).toBe(409);
  expect((await db.query("SELECT actor_user_id,payload->'enabled' enabled FROM taptime_server.audit_events WHERE organization_id=$1 AND event_type='StrictAssignmentsChanged' ORDER BY occurred_at", [org])).rows)
    .toEqual([true, false].map(enabled => ({ actor_user_id: ids.adminA, enabled })));
});
it.each([['person', member], ['lead', manager], ['admin-b', admin]])('rejects unauthorized read and change by %s', async (who, expectedMembershipId) => {
  expect((await post(settings + 'query', { expectedMembershipId }, who)).status).toBe(403);
  expect((await post(settings + 'change', { ...change(true), expectedMembershipId }, who)).status).toBe(403);
});
it('rejects tenant overrides, incorrect roles, forged role hints and malformed changes', async () => {
  expect((await post(settings+'query',change(true),'admin-a')).status).toBe(400);
  expect((await post(settings+'change',{expectedMembershipId:admin},'admin-a')).status).toBe(400);
  expect(await administration.strictAssignments('admin-a',{expectedMembershipId:''})).toEqual({status:'invalid_request'});
  for (const patch of [{ organizationId: ids.organizationB }, { enabled: 1 }, { commandId: null }]) {
    expect((await post(settings + 'change', { ...change(true), ...patch }, 'admin-a')).status).toBe(400);
  }
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    for (const [user, membership, organization, role] of [[employee, member, org, 'taptime_admin_setup'],
      [ids.adminA, admin, ids.organizationB, 'taptime_admin_setup'], [ids.adminA, admin, org, 'taptime_admin_setup_data_function_owner']]) {
      await c.query('RESET ROLE');
      await c.query("SELECT set_config('app.user_id',$1,true),set_config('app.membership_id',$2,true),set_config('app.organization_id',$3,true),set_config('app.membership_role','administrator',true)", [user, membership, organization]);
      await c.query(`SET LOCAL ROLE ${role}`);
      expect((await c.query('SELECT taptime_server.strict_assignments_v1(null,null) result')).rows[0].result.status).toBe('forbidden');
    }
  } finally { await c.query('ROLLBACK'); c.release(); }
});
it('filters old and searched target and customer pages including detail, before pagination, without changing ordinary responses', async () => {
  const requests: [string,object][] = [
    ['/v1/mobile/work-targets/query', page], [targets, { ...page, search: hidden }],
    ['/v1/customers/hours/query', { expectedMembershipId: member, ...month }],
    ['/v2/customers/hours/query', { ...page, ...month, search: hidden }],
    ['/v2/customers/hours/detail', { ...page, ...month, customerId: ids.customerA }],
  ];
  const read = () => Promise.all(requests.map(([path, body]) => post(path, body)));
  const original = await read();
  for (const value of original) expect(JSON.stringify(value)).toContain(hidden);
  await setStrict();
  for (const value of await read()) {
    expect([200,404]).toContain(value.status);
    expect(JSON.stringify(value)).not.toContain(hidden);
  }
  expect((await post(targets, { ...page, search: null, limit: 1 })).body).toMatchObject({ targets: [{ targetType: 'general_work' }], nextCursor: null });
  await assign();
  for (const value of await read()) {
    expect(JSON.stringify(value)).toContain(hidden);
    expect(JSON.stringify(value)).not.toContain(project);
  }
  await assign(false);
  expect((await post(targets, { ...page, search: hidden })).body.targets).toEqual([]);
  await setStrict(false);
  const stable = (values: unknown) => JSON.stringify(values, (key, value) => key === 'asOf' ? '<server clock>' : value);
  expect(stable(await read())).toEqual(stable(original));
});
it('leaves other organizations, administrators and managers unchanged', async () => {
  await setStrict();
  for (const [who, expectedMembershipId, name] of [['admin-a', admin, hidden], ['lead', manager, hidden], ['admin-b', other, 'Synthetic Customer B']] as const) {
    const body = (await post(targets, { ...page, expectedMembershipId, search: null }, who)).body;
    expect(JSON.stringify(body)).toContain(name);
    expect(JSON.stringify(body)).not.toContain(name === hidden ? 'Synthetic Customer B' : hidden);
  }
});
it('never promotes an assignment above the work location or tenant', async () => {
  const home = randomUUID(), away = randomUUID();
  await assign();
  await db.query("INSERT INTO taptime_server.locations(id,organization_id,display_name) VALUES($1,$3,'Home'),($2,$3,'Away')", [home,away,org]);
  await db.query("INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id) SELECT gen_random_uuid(),organization_id,id,$1 FROM taptime_server.memberships WHERE organization_id=$2", [home, org]);
  await db.query("INSERT INTO taptime_server.work_target_location_assignments(id,organization_id,target_type,target_id,location_id) SELECT gen_random_uuid(),organization_id,target_type,target_id,$1 FROM taptime_server.work_targets WHERE organization_id=$2 AND target_type<>'general_work'", [away, org]);
  await db.query('UPDATE taptime_server.organizations SET locations_enabled=true,row_version=row_version+1 WHERE id=$1', [org]);
  await setStrict();
  expect((await post(targets, { ...page, search: hidden })).body.targets).toEqual([]);
  expect((await post(settings+'query', {expectedMembershipId:admin}, 'admin-a')).body.unassignedCount).toBe(await activeEmployees());
  const issued = await leases.issueV3({accessToken:'person', command:command()});
  expect(issued.status).toBe('ready');
  expect(JSON.stringify(issued)).not.toContain(ids.assignmentA);
  const context = await post('/v1/scan-context/resolve', {organizationId:org,payload:'shared-synthetic-payload'});
  expect(JSON.stringify(context)).not.toContain(ids.customerA);
  expect((await post('/v1/lifecycle-events/manual', manual(ids.customerA))).body.status).toBe('deferred');
  const tap = await post('/v1/lifecycle-events', {organizationId:org,
    workEvent:{...context.body,id:randomUUID(),occurredAt:new Date().toISOString()},receipt:{id:randomUUID(),attemptNumber:1}});
  expect(tap.body.decision.reason).toBe('work_location_unavailable');
  expect((await post('/v1/lifecycle-events/manual', manual(ids.customerB))).body.status).toBe('deferred');
});
it('blocks direct manual requests and self backfills while retaining target selection for the assigning administrator', async () => {
  await setStrict();
  const path = '/v1/lifecycle-events/manual';
  for (const [targetType, targetId] of [['customer',ids.customerA],['project',project]] as const) {
    const denied = await post(path, manual(targetId,targetType));
    expect(denied.body).toMatchObject({status:'deferred',evidenceStored:false});
    expect(JSON.stringify(denied)).not.toContain(hidden);
  }
  const request = { ...page, targetMembershipId: member, search: hidden };
  const path2 = '/v2/administration/time-records/backfill-targets/query';
  expect((await post(path2,request)).status).toBe(403);
  expect(JSON.stringify(await post(path2,{...request,expectedMembershipId:admin},'admin-a'))).toContain(hidden);
  const backfill = { expectedMembershipId:member, commandId:randomUUID(),targetMembershipId:member,
    startedAt:new Date(Date.now()-7200000).toISOString(),stoppedAt:new Date(Date.now()-3600000).toISOString(),
    reason:null,comment:null,targetType:'customer',targetId:ids.customerA };
  expect((await post('/v1/time-records/backfill',backfill)).status).toBe(403);
  await assign(true,project,'project');
  expect((await post(path,manual(project,'project'))).body.decision.status).toBe('time_entry_started');
});
it('lets a running employee pause and stop after revocation, retains named history and forbids restarting', async () => {
  await setStrict();
  await assign();
  const path = '/v1/lifecycle-events/manual';
  expect((await post(path,manual(ids.customerA))).body.decision.status).toBe('time_entry_started');
  await assign(false);
  const issue = await leases.issueV3({ accessToken:'person',command:command() });
  expect(issue.status === 'ready' && issue.page.items.some(i=>i.itemType==='manual_target' && i.targetId===ids.customerA)).toBe(true);
  expect(issue.status === 'ready' && issue.page.items.some(i=>i.itemType==='nfc_assignment' && i.subjectType==='work' && i.targetId===ids.customerA)).toBe(true);
  const source = await readFile(new URL('../../../packages/core/src/business/BusinessEngine.ts',import.meta.url),'utf8');
  const duplicateWindow = Number(source.match(/DUPLICATE_WINDOW_MILLISECONDS\s*=\s*([\d_]+)/)?.[1]?.replaceAll('_',''));
  if (!Number.isFinite(duplicateWindow)) throw Error('Missing duplicate window');
  for (const status of ['break_started','break_stopped']) {
    if (status === 'break_stopped') await new Promise(resolve => setTimeout(resolve, duplicateWindow+100));
    const result = await post('/v1/lifecycle-events/manual-break',{expectedMembershipId:member,workEvent:{id:randomUUID(),subject:{type:'break'}},receipt:{id:randomUUID(),attemptNumber:1}});
    expect(result.body.decision.status).toBe(status);
  }
  expect((await post(path,manual(ids.customerA))).body.decision.status).toBe('time_entry_stopped');
  expect((await post(path,manual(ids.customerA))).body.status).toBe('deferred');
  expect(JSON.stringify(await post('/v1/mobile/own-time/query',page))).toContain(hidden);
});
it.each(['issue','issueV2','issueV3'] as const)('conceals the customer in %s without losing the card and refuses stale page replay', async method => {
  const prior = {accessToken:'person',command:command()};
  expect(JSON.stringify(await leases[method](prior))).toContain(hidden);
  await setStrict();
  expect((await leases[method](prior)).status).not.toBe('ready');
  const result = await leases[method]({accessToken:'person',command:command()});
  expect(result.status).toBe('ready');
  expect(JSON.stringify(result)).toContain(ids.assignmentA);
  expect(JSON.stringify(result)).not.toContain(hidden);
  expect(JSON.stringify(result)).not.toContain(ids.customerA);
  expect(JSON.stringify(result)).not.toContain(project);
});
async function offlineEvidence(manualTarget = false) {
  const cmd = command();
  const issued = await leases.issueV3({accessToken:'person',command:cmd});
  if (issued.status!=='ready') throw Error('Missing lease');
  const card = issued.page.items.find(i=>manualTarget
    ? i.itemType==='manual_target' && i.targetType==='customer' : i.itemType==='nfc_assignment');
  if (card?.subjectType!=='work') throw Error('Missing card');
  const workEventId=randomUUID();
  const evidence = {provenanceVersion:3,organizationId:org,expectedMembershipId:member,deviceSequence:1,
    installationBinding:cmd.installationBinding,leaseId:issued.page.leaseId,leaseItemId:card.itemId,
    clock:{bootMarker:'test-boot',monotonicAnchorMilliseconds:1000,monotonicDeltaMilliseconds:0,
      wallClockAnchor:issued.page.issuedAt,clockProofVersion:1,clockProofStatus:'verified_same_boot'},
    receipt:{id:randomUUID(),attemptNumber:1},
    workEvent:{id:workEventId,subject:{type:'work'},trigger:card.itemType==='manual_target' ? {type:'manual'} : {type:'nfc',assignmentId:card.assignmentId,nfcTagId:card.nfcTagId},
      target:{targetType:'customer',targetId:card.targetId},occurredAt:issued.page.issuedAt}};
  return evidence;
}
it.each([true,false])('checks a valid old lease again after actual revocation (manual=%s)', async manualTarget => {
  await setStrict();
  await assign();
  const evidence = await offlineEvidence(manualTarget);
  expect(evidence.workEvent.target.targetId).toBe(ids.customerA);
  await assign(false);
  const result = await post('/v4/lifecycle-events/offline',evidence);
  expect(result.body).toMatchObject({status:'synchronized',decision:{status:'escalation_required',reason:'target_not_assigned'}});
  expect((await db.query('SELECT id FROM taptime_server.time_entries WHERE user_id=$1',[employee])).rows).toEqual([]);
});
it('does not accept an unrelated customer reference on a masked lease', async () => {
  await setStrict();
  const evidence = await offlineEvidence();
  evidence.workEvent.target.targetId=ids.customerB;
  expect((await post('/v4/lifecycle-events/offline',evidence)).body.status).toBe('conflict');
});
it('retains offline evidence, negotiates the review reason on first response, replay, review and reconciliation', async () => {
  await setStrict();
  const evidence = await offlineEvidence();
  const workEventId = evidence.workEvent.id;
  for (const accept of [current, legacy]) {
    const reason = accept===current?'target_not_assigned':'work_event_precedes_previous_accepted_work_event';
    const result = await post('/v4/lifecycle-events/offline',evidence,'person',accept);
    expect(result.body).toMatchObject({status:'synchronized',decision:{status:'escalation_required',reason}});
    const reconciled = await post('/v2/lifecycle-events/reconcile',{workEventIds:[workEventId]},'person',accept);
    expect(JSON.stringify(reconciled.body)).toContain(reason);
    const review = await post('/v5/administration/review-items/query',{...page,expectedMembershipId:admin},'admin-a',accept);
    expect(JSON.stringify(review.body)).toContain(accept===current?'target_not_assigned':'server_lifecycle_deferred');
  }
  const operationId = randomUUID();
  await db.query(`INSERT INTO taptime_server.restore_recovery_operations
    (id,cluster_identifier,timeline_id,target_kind,replay_lsn,time_basis)
    VALUES($1,'0000000000000000',1,'latest','0/1','no_replayed_transaction')`,[operationId]);
  for (const accept of [current,legacy]) {
    const restored = await post('/v1/restore-recovery/evidence',
      {contractVersion:1,operationId,localState:'confirmed',evidence},'person',accept);
    expect(restored.body).toMatchObject({status:'synchronized',decision:{
      reason:accept===current?'target_not_assigned':'work_event_precedes_previous_accepted_work_event'}});
  }
  expect((await db.query('SELECT target_customer_id FROM taptime_server.work_events WHERE id=$1',[workEventId])).rows).toEqual([{target_customer_id:ids.customerA}]);
  expect((await db.query('SELECT id FROM taptime_server.time_entries WHERE user_id=$1',[employee])).rows).toEqual([]);
});
it('resolves an unassigned card to an opaque reference and stores one real review on the old online route', async () => {
  const scan = () => post('/v1/scan-context/resolve', {organizationId:org,payload:'shared-synthetic-payload'});
  expect(JSON.stringify(await scan())).toContain(ids.customerA);
  await setStrict();
  const context = await scan();
  expect(context.status).toBe(200);
  expect(JSON.stringify(context)).not.toContain(ids.customerA);
  const event = {organizationId:org,workEvent:{...context.body,id:randomUUID(),occurredAt:new Date().toISOString()},
    receipt:{id:randomUUID(),attemptNumber:1}};
  for (const accept of [legacy,current]) {
    const result = await post('/v1/lifecycle-events',event,'person',accept);
    expect(result.body).toMatchObject({status:'synchronized',decision:{status:'escalation_required',
      reason:accept===current?'target_not_assigned':'work_event_precedes_previous_accepted_work_event'}});
    expect(JSON.stringify(result)).not.toContain(hidden);
  }
  await assign();
  expect((await post('/v1/lifecycle-events',event)).body).toMatchObject({
    status:'synchronized',idempotentRetry:true,decision:{reason:'target_not_assigned'}});
  expect((await db.query('SELECT target_customer_id FROM taptime_server.work_events WHERE id=$1',[event.workEvent.id])).rows)
    .toEqual([{target_customer_id:ids.customerA}]);
});

it('allows general work even for an employee with no assignments', async () => {
  await setStrict();
  const general = (await db.query("SELECT target_id FROM taptime_server.work_targets WHERE organization_id=$1 AND target_type='general_work'",[org])).rows[0];
  const result = await post('/v1/lifecycle-events/manual',manual(general.target_id,'general_work'));
  expect(result.body.decision.status).toBe('time_entry_started');
});

it('limits the database grants to their designated callers and blocks direct setting changes', async () => {
  const cases: Record<string,string[]> = {
    strict_assignments_v1:['taptime_admin_setup'],
    membership_target_in_scope_v1:['taptime_offline_lease_function_owner','taptime_admin_setup_data_function_owner'],
    target_not_assigned_v1:['taptime_mobile_read_function_owner','taptime_time_review_read_function_owner',
      'taptime_offline_lease_function_owner','taptime_work_target_function_owner','taptime_offline_lease_issuer',
      'taptime_offline_event_ingestor','taptime_server_lifecycle','taptime_employee','taptime_administrator'],
  };
  for (const [name,roles] of Object.entries(cases)) {
    const grants = await db.query(`SELECT coalesce(roles.rolname,'public') AS name
      FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) e
      LEFT JOIN pg_roles roles ON roles.oid=e.grantee
      WHERE p.pronamespace='taptime_server'::regnamespace AND p.proname=$1
        AND e.grantee<>p.proowner AND e.privilege_type='EXECUTE'`,[name]);
    expect(grants.rows.map(r=>r.name).sort(),name).toEqual(roles.sort());
  }
  for (const role of ['taptime_admin_setup','taptime_employee','taptime_administrator','taptime_server_lifecycle']) {
    expect((await db.query(`SELECT has_column_privilege($1,'taptime_server.organizations',
      'strict_assignments_enabled','UPDATE') AS allowed`,[role])).rows[0].allowed).toBe(false);
  }
});

it('checks the SQL command pair, correlation, live organization and receipt owner', async () => {
  const on = change(true);
  await post(settings+'change',on,'admin-a');
  const second = randomUUID(), user = randomUUID();
  await db.query('INSERT INTO taptime_server.users(id) VALUES($1)',[user]);
  await db.query("INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,display_name) VALUES($1,$2,$3,'administrator','Second')",
    [second,org,user]);
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.user_id',$1,true),set_config('app.membership_id',$2,true),
      set_config('app.organization_id',$3,true),set_config('app.membership_role','administrator',true),
      set_config('app.correlation_id',$4,true)`,[user,second,org,on.commandId]);
    await c.query('SET LOCAL ROLE taptime_admin_setup');
    const call = async (wanted:boolean|null,commandId:string|null) => (await c.query(
      'SELECT taptime_server.strict_assignments_v1($1,$2) AS result',[wanted,commandId])).rows[0].result.status;
    expect(await call(true,null)).toBe('invalid_request');
    expect(await call(null,on.commandId)).toBe('invalid_request');
    expect(await call(true,randomUUID())).toBe('invalid_request');
    expect(await call(true,on.commandId)).toBe('command_id_conflict');
    await c.query('RESET ROLE');
    await c.query("UPDATE taptime_server.organizations SET status='paused',paused_at=now(),pause_reason='Test',row_version=row_version+1 WHERE id=$1",[org]);
    await c.query('SET LOCAL ROLE taptime_admin_setup');
    expect(await call(null,null)).toBe('forbidden');
  } finally { await c.query('ROLLBACK'); c.release(); }
});

it('restricts the legacy SQL search and self correction chooser by person and target type', async () => {
  await setStrict();
  await db.query("INSERT INTO taptime_server.projects(id,organization_id,display_name,active) VALUES($1,$2,'Same ID',true)", [ids.customerA,org]);
  await assign(true,ids.customerA,'project');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.user_id',$1,true),set_config('app.membership_id',$2,true),
      set_config('app.organization_id',$3,true),set_config('app.membership_role','administrator',true)`,[employee,member,org]);
    await c.query('SET LOCAL ROLE taptime_mobile_target_reader');
    const rows = await c.query('SELECT * FROM taptime_server.read_mobile_work_targets_v2($1,$2,$3,null,null,null,10,$4,null)',[org,employee,member,hidden]);
    expect(rows.rows).toEqual([]);
    await c.query('RESET ROLE');
    await c.query('SET LOCAL ROLE taptime_time_review_write_function_owner');
    for (const kind of ['customer','project']) {
      const result = await c.query('SELECT taptime_server.membership_may_choose_time_target_v1($1,$2,$3,$4) AS allowed',
        [org,member,kind,ids.customerA]);
      expect(result.rows[0].allowed).toBe(kind==='project');
    }
  } finally { await c.query('ROLLBACK'); c.release(); }
  const colleagues = await post(targets,{...page,expectedMembershipId:'12000000-0000-4000-8000-000000000003',search:'Same ID'},'employee-a2');
  expect(colleagues.body.targets).toEqual([]);
});

it('binds the restriction to the live actor and allows stops only for that person and the same running target', async () => {
  await setStrict();
  await assign(true,project,'project');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const context = (user:string, membership:string, tenant:string) => c.query(`SELECT set_config('app.user_id',$1,true),
      set_config('app.membership_id',$2,true),set_config('app.organization_id',$3,true),
      set_config('app.membership_role','administrator',true)`,[user,membership,tenant]);
    const restricted = async (target:string,kind='customer',stop=false,tenant:string=org) => (await c.query(
      'SELECT taptime_server.target_not_assigned_v1($1,$2,$3,$4) AS denied',[tenant,kind,target,stop])).rows[0].denied;
    await context(employee,member,org);
    expect(await restricted(ids.customerA)).toBe(true);
    expect(await restricted(ids.customerA,'customer',true)).toBe(true);
    expect(await restricted(project,'project')).toBe(false);
    expect(await restricted(randomUUID(),'project')).toBe(true);
    expect(await restricted(ids.customerB,'customer',false,ids.organizationB)).toBe(false);
    await context(employee,member,ids.organizationB);
    expect(await restricted(ids.customerA)).toBe(false);
    await context(ids.employeeA,member,org);
    expect(await restricted(ids.customerA)).toBe(false);
    await context(employee,randomUUID(),org);
    expect(await restricted(ids.customerA)).toBe(false);
    await context(ids.employeeA,'12000000-0000-4000-8000-000000000002',org);
    expect(await restricted(ids.customerA)).toBe(true);
    expect(await restricted(ids.customerA,'customer',true)).toBe(false);
    expect(await restricted(ids.customerA,'project',true)).toBe(true);
    expect(await restricted(randomUUID(),'customer',true)).toBe(true);
    await context(employee,member,org);
    await c.query('UPDATE taptime_server.memberships SET revoked_at=clock_timestamp(),row_version=row_version+1 WHERE id=$1',[member]);
    expect(await restricted(ids.customerA)).toBe(false);
  } finally { await c.query('ROLLBACK'); c.release(); }
});

it.each(['manual','card'])('rechecks after waiting for a simultaneous assignment removal (%s)', async mode => {
  await setStrict();
  await assign();
  const context = await post('/v1/scan-context/resolve',{organizationId:org,payload:'shared-synthetic-payload'});
  const request = changeAssignment(false, ids.customerA, 'customer');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const {pid} = (await c.query(`SELECT pg_backend_pid() AS pid, set_config('app.user_id',$1,true),
      set_config('app.membership_id',$2,true),set_config('app.organization_id',$3,true),
      set_config('app.membership_role','administrator',true),set_config('app.correlation_id',$4,true)`,
      [ids.adminA,admin,org,request.commandId])).rows[0];
    await c.query('SET LOCAL ROLE taptime_admin_setup');
    expect((await c.query('SELECT taptime_server.change_target_assignment_v1($1) AS result',[request])).rows[0].result.status).toBe('succeeded');
    const pending = mode==='manual' ? post('/v1/lifecycle-events/manual',manual(ids.customerA))
      : post('/v1/lifecycle-events',{organizationId:org,workEvent:{...context.body,id:randomUUID(),occurredAt:new Date().toISOString()},
          receipt:{id:randomUUID(),attemptNumber:1}});
    // Wait for the capture to reach the row lock held by change_target_assignment_v1.
    await vi.waitFor(async () => expect((await db.query(`SELECT EXISTS (SELECT FROM pg_stat_activity
      WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))) AS waiting`,[pid])).rows[0].waiting).toBe(true));
    await c.query('COMMIT');
    const result = await pending;
    if (mode==='manual') expect(result.body).toMatchObject({status:'deferred',evidenceStored:false});
    else expect(result.body.decision).toMatchObject({status:'escalation_required',reason:'target_not_assigned'});
    expect((await db.query('SELECT id FROM taptime_server.time_entries WHERE user_id=$1',[employee])).rows).toEqual([]);
  } finally { await c.query('ROLLBACK'); c.release(); }
});

it('does not loosen the customer match for new unmasked scans when the setting is off', async () => {
  const context = await post('/v1/scan-context/resolve',{organizationId:org,payload:'shared-synthetic-payload'});
  const result = await post('/v1/lifecycle-events',{organizationId:org,
    workEvent:{...context.body,id:randomUUID(),occurredAt:new Date().toISOString(),target:{targetType:'customer',targetId:ids.assignmentA}},
    receipt:{id:randomUUID(),attemptNumber:1}},'person',legacy);
  expect(result.body).toMatchObject({status:'deferred',evidenceStored:false});
});
