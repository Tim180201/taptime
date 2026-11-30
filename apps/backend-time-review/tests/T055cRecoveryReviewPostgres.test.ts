import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ManualLifecycleIngestionCoordinator, ServerCanonicalLifecycleIngestionCoordinator } from '@taptime/backend-lifecycle';
import { TimeReviewCoordinator } from '../src/TimeReviewCoordinator.js';
import { DA3_READ_LOGIN, DA3_WRITE_LOGIN, runtimeConnectionString, ids, tokens, verifier, resetMigratePrepareAndSeed } from './fixtures.js';

const pool = new Pool({ connectionString: process.env.DA3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_da3' });
const managers = ['own','outside'].map(name=>({name,user:randomUUID(),member:randomUUID(),location:randomUUID()}));
const operation = randomUUID(), evidence = randomUUID(), secondEvidence = randomUUID();
const digest = 'a'.repeat(64);
const archive = { async requireOffsiteArchive() { return { requiredWalFile: '000000010000000000000001', offsiteArchived: true }; } };
const manual = new ManualLifecycleIngestionCoordinator(pool, verifier, archive);
const direct = new ServerCanonicalLifecycleIngestionCoordinator(pool, verifier as never, archive);

async function actor<T>(role: string, action: (client: PoolClient) => Promise<T>, person = 'admin', commit = false): Promise<T> {
  const c = await pool.connect();
  const foreign = person === 'foreign', employee = person === 'employee', manager = managers.find(m=>m.name===person);
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),set_config('app.membership_id',$3,true),set_config('app.membership_role',$4,true)",
      [foreign ? ids.organizationB : ids.organizationA, foreign ? ids.adminB : employee ? ids.employeeA : manager?.user ?? ids.adminA,
        foreign ? ids.membershipAdminB : employee ? ids.membershipEmployeeA : manager?.member ?? ids.membershipAdminA, employee ? 'employee' : manager ? 'standortleitung' : 'administrator']);
    await c.query(`SET LOCAL ROLE ${role}`);
    const result = await action(c);
    await c.query(commit ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) { await c.query('ROLLBACK'); throw error; } finally { c.release(); }
}
const read = (person = 'admin') => actor('taptime_time_review_reader', async c =>
  (await c.query('SELECT * FROM taptime_server.read_time_review_items_v5($1,$2,$3,NULL,NULL,101)',
    [person === 'foreign' ? ids.organizationB : ids.organizationA,
      person === 'foreign' ? ids.adminB : person === 'employee' ? ids.employeeA : managers.find(m=>m.name===person)?.user ?? ids.adminA,
      person === 'foreign' ? ids.membershipAdminB : person === 'employee' ? ids.membershipEmployeeA : managers.find(m=>m.name===person)?.member ?? ids.membershipAdminA])).rows, person);
const resolution = (overrides = {}) => ({ expectedMembershipId: ids.membershipAdminA, commandId: randomUUID(), evidenceId: evidence,
  expectedEvidenceDigest: digest, resolution: { type: 'no_time_record_change' }, reason: 'Mit der Person geklärt', ...overrides });
const resolve = (request: object, person = 'admin', commit = false) => actor('taptime_time_review_writer', async c =>
  (await c.query('SELECT taptime_server.resolve_restore_review_v1($1::jsonb) AS value', [JSON.stringify(request)])).rows[0].value, person, commit);

beforeAll(async () => {
  await resetMigratePrepareAndSeed(pool, 't055c-synthetic');
  for (const manager of managers) {
    await pool.query('INSERT INTO taptime_server.users(id) VALUES($1)',[manager.user]);
    await pool.query("INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,created_by_user_id,display_name) VALUES($1,$2,$3,'standortleitung',$3,$4)",[manager.member,ids.organizationA,manager.user,manager.name]);
    await pool.query('INSERT INTO taptime_server.locations(id,organization_id,display_name) VALUES($1,$2,$3)',[manager.location,ids.organizationA,manager.name]);
    await pool.query('INSERT INTO taptime_server.membership_management_location_grants(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[ids.organizationA,manager.member,manager.location]);
  }
  await pool.query('INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[ids.organizationA,ids.membershipEmployeeA,managers[0]!.location]);
  for(const manager of managers) await pool.query('INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[ids.organizationA,manager.member,manager.location]);
  await pool.query('INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[ids.organizationA,ids.membershipAdminA,managers[0]!.location]);
  await pool.query("INSERT INTO taptime_server.work_target_location_assignments(id,organization_id,target_type,target_id,location_id) VALUES(gen_random_uuid(),$1,'customer',$2,$3)",[ids.organizationA,ids.customerA,managers[0]!.location]);
  await pool.query('UPDATE taptime_server.organizations SET locations_enabled=true,row_version=row_version+1 WHERE id=$1',[ids.organizationA]);
  await pool.query(`INSERT INTO taptime_server.restore_recovery_operations(id,cluster_identifier,timeline_id,target_kind,replay_lsn,time_basis,activated_at)
    VALUES($1,'0000000000000001',1,'latest','0/100','no_replayed_transaction','2026-07-22T12:00:00Z')`, [operation]);
  for (const [index, id] of [evidence, secondEvidence].entries()) await pool.query(`INSERT INTO taptime_server.restore_recovery_evidence
    (id,organization_id,user_id,membership_id,operation_id,binding_digest,device_sequence,claimed_work_event_id,claimed_receipt_id,envelope,request_hash,evidence_digest,reason)
    VALUES($1,$2,$3,$4,$5,decode(repeat('a',64),'hex'),$6,$7,$8,$9,repeat('a',64),repeat('a',64),'origin_lost')`,
    [id,ids.organizationA,ids.employeeA,ids.membershipEmployeeA,operation,index+1,randomUUID(),randomUUID(),JSON.stringify({ localState: 'confirmed', evidence: {
      workEvent: { occurredAt: '2026-07-21T12:00:00.000Z', target: {targetType:'customer',targetId:ids.customerA}, trigger: {type:'manual'}, subject:{type:'work'} } } })]);
});
afterAll(() => pool.end());

it('T148a records recovered time at revision one within the current manager scope',async()=>{
  const choice={type:'create_recovered_time_record',startedAt:'2026-07-19T08:00:00.000Z',stoppedAt:'2026-07-19T10:00:00.000Z',workMode:'online'};
  for (const manager of managers) await actor('taptime_time_review_writer',async c=>{
    const command=resolution({expectedMembershipId:manager.member,resolution:choice});
    const value=(await c.query('SELECT taptime_server.resolve_restore_review_v2($1) AS value',[command])).rows[0].value;
    if(manager.name==='outside') {expect(value.status).toBe('authority_rejected');return;}
    expect(value).toMatchObject({status:'committed',revisionNumber:1});
    await c.query('RESET ROLE');
    expect((await c.query('SELECT work_mode,canonical_time_entry_id FROM taptime_server.time_record_revisions WHERE time_record_id=$1',[value.timeRecordId])).rows)
      .toEqual([{work_mode:'online',canonical_time_entry_id:null}]);
  },manager.name);
});

it.each(['manual', 'manual-break', 'direct', 'deferred'] as const)('T055c blocks %s without storing or booking while a recovery case is open', async route => {
  // A restore case must not be overtaken by any of the non-lease write paths (D-162).
  const workEventId = randomUUID(), receipt = {id:randomUUID(),attemptNumber:1 as const};
  const m = {accessToken:tokens.employeeA,expectedMembershipId:ids.membershipEmployeeA,receipt,
    workEvent: {id:workEventId,target:{targetType:'customer',targetId:ids.customerA}}};
  const d = {accessToken:tokens.employeeA,requestedOrganizationId:ids.organizationA,receipt,
    workEvent:{id:workEventId,assignmentId:ids.assignmentA,nfcTagId:ids.tagA,target:{targetType:'customer',targetId:ids.customerA},occurredAt:'2026-07-21T13:00:00.000Z'}};
  const result = route === 'manual' ? await manual.ingestManual(m as never) : route === 'manual-break'
    ? await manual.ingestManualBreak({...m,workEvent:{id:workEventId,subject:{type:'break'}}} as never)
    : route === 'direct' ? await direct.ingest(d as never) : await direct.ingestDeferred(d as never,ids.membershipEmployeeA as never);
  expect.soft(result).toEqual({status:'restore_review_required'});
  expect((await pool.query('SELECT id FROM taptime_server.work_events WHERE id=$1',[workEventId])).rows).toEqual([]);
});

it('T055c reads device claims and server context in the existing review list, within tenant authority', async () => {
  expect(await read()).toEqual(expect.arrayContaining([expect.objectContaining({review_item_id:evidence,source_family:'restore_recovery',
    recovery:expect.objectContaining({localState:'confirmed',state:'open',serverContext:expect.objectContaining({startedAt:'2026-07-21T08:00:00.000Z'})})})]));
  expect(await read('foreign')).toEqual([]);
  await expect(read('employee')).rejects.toMatchObject({code:'42501'});
});

it('T055c enforces manager scope, employee/tenant denial and mandatory reasons even for admins', async () => {
  expect((await read('own')).some(row=>row.review_item_id===evidence)).toBe(true);
  expect((await read('outside')).some(row=>row.review_item_id===evidence)).toBe(false);
  for (const [person,member] of [['outside',managers[1]!.member],['employee',ids.membershipEmployeeA],['foreign',ids.membershipAdminB]])
    expect(await resolve(resolution({expectedMembershipId:member}),person)).toMatchObject({status:'authority_rejected'});
  expect(await resolve(resolution({expectedMembershipId:managers[0]!.member}),'own')).toMatchObject({status:'committed'});
  for (const reason of [null,'',' \t\u200b']) expect(await resolve(resolution({reason}))).toMatchObject({status:'reason_required'});
  expect(await resolve(resolution({expectedEvidenceDigest:'b'.repeat(64)}))).toMatchObject({status:'conflict'});
});

it('T055c rechecks manager scope after waiting for the person lock',async()=>{
  const holder=await pool.connect();const manager=managers[0]!;
  let pending:ReturnType<typeof resolve>|undefined;
  try{
    await holder.query('BEGIN');
    await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1||chr(31)||$2,0))",[ids.organizationA,ids.employeeA]);
    pending=resolve(resolution({expectedMembershipId:manager.member}),'own',true);
    await expect.poll(async()=>Number((await pool.query("SELECT count(*) FROM pg_stat_activity WHERE wait_event='advisory' AND query LIKE '%resolve_restore_review_v1%'")).rows[0].count)).toBeGreaterThan(0);
    await holder.query('UPDATE taptime_server.membership_management_location_grants SET revoked_at=clock_timestamp() WHERE membership_id=$1 AND revoked_at IS NULL',[manager.member]);
    await holder.query('COMMIT');
    expect(await pending).toMatchObject({status:'authority_rejected'});
  }finally{
    await holder.query('ROLLBACK');holder.release();await pending;
    await pool.query('INSERT INTO taptime_server.membership_management_location_grants(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[ids.organizationA,manager.member,manager.location]);
  }
});

it('T055c uses non-superuser coordinator logins, paginates v5 and preserves v1-v4 shapes', async () => {
  const url=process.env.DA3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_da3';
  const reader=new Pool({connectionString:runtimeConnectionString(url,DA3_READ_LOGIN,'t055c-synthetic')});
  const writer=new Pool({connectionString:runtimeConnectionString(url,DA3_WRITE_LOGIN,'t055c-synthetic')});
  try {
    const coordinator=new TimeReviewCoordinator(reader,writer,verifier);
    const request={expectedMembershipId:ids.membershipAdminA,limit:1,cursor:null};
    const first=await coordinator.queryReviewItemsV5({accessToken:tokens.adminA,request});
    expect(first.status).toBe('ready');if(first.status!=='ready')throw Error('read failed');
    const second=await coordinator.queryReviewItemsV5({accessToken:tokens.adminA,request:{...request,cursor:first.value.nextCursor}});
    expect(second.status).toBe('ready');if(second.status!=='ready')throw Error('read failed');
    expect(first.value.items[0]!.reviewItemId).not.toBe(second.value.items[0]!.reviewItemId);
    for (const method of ['queryReviewItems','queryReviewItemsV2','queryReviewItemsV3','queryReviewItemsV4'] as const) {
      const old=await coordinator[method]({accessToken:tokens.adminA,request:{...request,limit:100}});
      expect(old.status).toBe('ready');
      if(old.status==='ready') for(const item of old.value.items) {expect(item.source).not.toBe('restore_recovery');expect(item).not.toHaveProperty('recovery');}
    }
    const day=await coordinator.queryReviewDaysV2({accessToken:tokens.adminA,request:{expectedMembershipId:ids.membershipAdminA,reviewItemIds:[evidence],cursor:null}});
    expect(day.status).toBe('ready');
    await expect(reader.query('SELECT * FROM taptime_server.restore_recovery_resolutions')).rejects.toMatchObject({code:'42501'});
  } finally {await reader.end();await writer.end();}
});

it('T055c adjusts or creates revisions atomically without rewriting evidence or original events', async () => {
  const envelope=(await pool.query('SELECT envelope FROM taptime_server.restore_recovery_evidence WHERE id=$1',[evidence])).rows[0].envelope;
  const adjustment={type:'adjust_existing_time_record',timeRecordId:ids.stoppedEntryA,expectedBaseRowVersion:2,expectedRevisionNumber:0,
    startedAt:'2026-07-20T08:15:00.000Z',stoppedAt:'2026-07-20T10:00:00.000Z'};
  expect(await resolve(resolution({resolution:{...adjustment,expectedBaseRowVersion:99}}))).toMatchObject({status:'conflict'});
  expect(await resolve(resolution({resolution:adjustment}))).toMatchObject({status:'committed',timeRecordId:ids.stoppedEntryA,revisionNumber:1});
  const create={type:'create_recovered_time_record',startedAt:'2026-07-19T08:00:00.000Z',stoppedAt:'2026-07-19T10:00:00.000Z'};
  await actor('taptime_time_review_writer',async c=>{
    const command=resolution({resolution:create});
    const value=(await c.query('SELECT taptime_server.resolve_restore_review_v1($1) AS value',[command])).rows[0].value;
    expect(value).toMatchObject({status:'committed',revisionNumber:1});
    expect((await c.query('SELECT taptime_server.resolve_restore_review_v1($1) AS value',[command])).rows[0].value).toMatchObject({...value,idempotentRetry:true});
    return value;
  });
  expect((await pool.query('SELECT envelope FROM taptime_server.restore_recovery_evidence WHERE id=$1',[evidence])).rows[0].envelope).toEqual(envelope);
  expect((await pool.query('SELECT id FROM taptime_server.work_events WHERE id IN (SELECT claimed_work_event_id FROM taptime_server.restore_recovery_evidence)')).rows).toEqual([]);
});

it('T055c appends an idempotent closure and releases only the resolved case', async () => {
  const request = resolution();
  const competing=await Promise.all([resolve(request,'admin',true),resolve(request,'admin',true)]);
  expect(competing.map(result=>result.status)).toEqual(['committed','committed']);
  expect(competing.map(result=>result.idempotentRetry).sort()).toEqual([false,true]);
  expect(await resolve(request)).toMatchObject({status:'committed',idempotentRetry:true});
  expect(await resolve({...request,reason:'Anderer Inhalt'})).toMatchObject({status:'command_id_conflict'});
  expect(await resolve(resolution())).toMatchObject({status:'conflict'});
  expect(await actor('taptime_server_lifecycle',async c=>(await c.query('SELECT taptime_server.issue_lock_screen_capability_v1($1,NULL) AS value',[ids.activeEntryA])).rows[0].value,'employee')).toEqual({status:'unauthorized'});
  expect(await read()).not.toEqual(expect.arrayContaining([expect.objectContaining({review_item_id:evidence})]));
  expect(await actor('taptime_offline_event_ingestor',async c => (await c.query('SELECT taptime_server.has_offline_review_predecessor_v1($1,$2) AS blocked',[ids.organizationA,ids.employeeA])).rows[0].blocked,'employee')).toBe(true);
  expect(await resolve(resolution({evidenceId:secondEvidence,resolution:{type:'completeness_unconfirmed'}}),'admin',true)).toMatchObject({status:'committed'});
  expect(await actor('taptime_offline_event_ingestor',async c => (await c.query('SELECT taptime_server.has_offline_review_predecessor_v1($1,$2) AS blocked',[ids.organizationA,ids.employeeA])).rows[0].blocked,'employee')).toBe(false);
  expect(await actor('taptime_server_lifecycle',async c=>(await c.query('SELECT taptime_server.issue_lock_screen_capability_v1($1,NULL) AS value',[ids.activeEntryA])).rows[0].value,'employee')).toMatchObject({status:'issued'});
  for (const sql of ['UPDATE taptime_server.restore_recovery_resolutions SET reason=reason','DELETE FROM taptime_server.restore_recovery_resolutions']) await expect(pool.query(sql)).rejects.toMatchObject({code:'42501'});
  await expect(actor('taptime_time_review_writer',c=>c.query('TRUNCATE taptime_server.restore_recovery_resolutions'))).rejects.toMatchObject({code:'42501'});
  expect(await read()).toEqual(expect.arrayContaining([expect.objectContaining({review_item_id:secondEvidence,recovery:expect.objectContaining({state:'completeness_unconfirmed'})})]));
});

it.each(['manual','manual-break','direct','deferred'] as const)('T055c releases %s after every recovery case has closed',async route=>{
  const id=randomUUID(),receipt={id:randomUUID(),attemptNumber:1 as const};
  const m={accessToken:tokens.employeeA,expectedMembershipId:ids.membershipEmployeeA,receipt,workEvent:{id,target:{targetType:'customer',targetId:ids.customerA}}};
  const d={accessToken:tokens.employeeA,requestedOrganizationId:ids.organizationA,receipt,workEvent:{id,assignmentId:ids.assignmentA,nfcTagId:ids.tagA,target:{targetType:'customer',targetId:ids.customerA},occurredAt:new Date().toISOString()}};
  const result=route==='manual'?await manual.ingestManual(m as never):route==='manual-break'?await manual.ingestManualBreak({...m,workEvent:{id,subject:{type:'break'}}} as never):route==='direct'?await direct.ingest(d as never):await direct.ingestDeferred(d as never,ids.membershipEmployeeA as never);
  expect(result.status).not.toBe('restore_review_required');
  expect((await pool.query('SELECT id FROM taptime_server.work_events WHERE id=$1',[id])).rows).toEqual([{id}]);
});

it('T055c paginates large valid closure reasons by bytes without losing or repeating cases',async()=>{
  const {RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES,TIME_REVIEW_MAXIMUM_QUERY_ROWS,TIME_REVIEW_MAXIMUM_REASON_CHARACTERS}=await import('@taptime/time-review-contract');
  const inserted:string[]=[];
  const template=(await pool.query('SELECT envelope FROM taptime_server.restore_recovery_evidence WHERE id=$1',[evidence])).rows[0].envelope;
  // Enough maximum-size reasons to exceed the contract byte budget, derived from that budget.
  const reason='𠮷'.repeat(TIME_REVIEW_MAXIMUM_REASON_CHARACTERS), count=Math.ceil(RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES/Buffer.byteLength(reason))+1;
  for(let index=0;index<count;index++){
    const id=randomUUID();inserted.push(id);
    await pool.query(`INSERT INTO taptime_server.restore_recovery_evidence
      (id,organization_id,user_id,membership_id,operation_id,binding_digest,device_sequence,claimed_work_event_id,claimed_receipt_id,envelope,request_hash,evidence_digest,reason)
      VALUES($1,$2,$3,$4,$5,decode(repeat('c',64),'hex'),$6,$7,$8,$9,repeat('c',64),repeat('c',64),'origin_lost')`,
      [id,ids.organizationA,ids.employeeA,ids.membershipEmployeeA,operation,index+1,randomUUID(),randomUUID(),template]);
    await pool.query(`INSERT INTO taptime_server.restore_recovery_resolutions(organization_id,evidence_id,actor_user_id,actor_membership_id,command_id,request_payload,resolution,reason)
      VALUES($1,$2,$3,$4,$5,'{}','completeness_unconfirmed',$6)`,[ids.organizationA,id,ids.adminA,ids.membershipAdminA,randomUUID(),reason]);
  }
  const review=new TimeReviewCoordinator(pool,pool,verifier),seen:string[]=[];
  let cursor:string|null=null, first=true;
  do{
    const result=await review.queryReviewItemsV5({accessToken:tokens.adminA,request:{expectedMembershipId:ids.membershipAdminA,limit:TIME_REVIEW_MAXIMUM_QUERY_ROWS,cursor}});
    expect(result.status).toBe('ready');if(result.status!=='ready')throw Error('Oversize page unavailable');
    expect(Buffer.byteLength(JSON.stringify({status:'ready',...result.value}))).toBeLessThanOrEqual(RECOVERY_REVIEW_MAXIMUM_RESPONSE_BYTES);
    if(first){expect(result.value.items.length).toBeLessThan(TIME_REVIEW_MAXIMUM_QUERY_ROWS);expect(result.value.nextCursor).not.toBeNull();first=false;}
    expect(result.value.items.length).toBeGreaterThan(0);
    seen.push(...result.value.items.map(item=>item.reviewItemId));cursor=result.value.nextCursor;
  }while(cursor);
  expect(new Set(seen).size).toBe(seen.length);
  for(const id of inserted)expect(seen).toContain(id);
});
