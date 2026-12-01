import {randomUUID} from 'node:crypto';
import {Pool, type PoolClient} from 'pg';
import {afterAll, beforeAll, expect, it} from 'vitest';
import {ids, fixTimeEditClock, resetMigratePrepareAndSeed} from './fixtures.js';

const pool = new Pool({connectionString:process.env.DA3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_da3'});
const roles = ['employee', 'standortleitung', 'administrator'] as const;
const actors = roles.map(role => ({role, user:randomUUID(), member:randomUUID()}));
const [employee, manager, admin] = actors as [Actor, Actor, Actor];
type Actor = (typeof actors)[number];
const org = ids.organizationA;
const today = '2026-10-01T00:00:00+02:00';
const yesterday = '2026-09-30T23:55:00+02:00';
const addMinutes = (start:string, minutes:number) => new Date(Date.parse(start) + minutes * 60_000).toISOString();

beforeAll(async () => {
  await resetMigratePrepareAndSeed(pool, 't147a-fixture');
  for (const actor of actors) {
    await pool.query('INSERT INTO taptime_server.users(id) VALUES($1)', [actor.user]);
    await pool.query("INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,display_name,created_at) VALUES($1,$2,$3,$4,$4,transaction_timestamp()-interval '2 years')",
      [actor.member,org,actor.user,actor.role]);
  }
});
afterAll(() => pool.end());

async function scenario(run:(c:PoolClient)=>Promise<void>) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Only this rolled-back test transaction has a fixed reference clock.
    await fixTimeEditClock(c,'2026-10-01T00:15:00+02:00');
    await run(c);
  } finally { await c.query('ROLLBACK'); c.release(); }
}
async function as(c:PoolClient, actor:Actor) {
  await c.query('RESET ROLE');
  await c.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
    set_config('app.membership_id',$3,true),set_config('app.membership_role',$4,true)`,[actor.member===ids.membershipAdminB?ids.organizationB:org,actor.user,actor.member,actor.role]);
  await c.query('SET LOCAL ROLE taptime_time_review_writer');
}
async function backfill(c:PoolClient, actor:Actor, target:Actor, startedAt:string, reason:string|null, version=2) {
  await as(c,actor);
  const request = {expectedMembershipId:actor.member, targetMembershipId:target.member, commandId:randomUUID(),
    targetType:'customer',targetId:ids.customerA,startedAt,stoppedAt:addMinutes(startedAt,1),reason,comment:null};
  return (await c.query(`SELECT taptime_server.backfill_time_record_v${version}($1) AS result`,[request])).rows[0].result;
}
async function correct(c:PoolClient,actor:Actor,id:string,start:string,reason:string|null,version=2,command=randomUUID()) {
  await as(c,actor);
  const params = [org,actor.user,actor.member,command,id,start,addMinutes(start,2),reason];
  return (await c.query(`SELECT * FROM taptime_server.correct_time_record_v${version}($1,$2,$3,$4,repeat('a',64),$5,0,1,$6,$7,$8${version===2?",'online'":''})`,params)).rows[0];
}
async function cancel(c:PoolClient,actor:Actor,id:string,reasonCode:string|null=null) {
  await as(c,actor);
  return (await c.query('SELECT taptime_server.void_time_record_v1($1) AS result',[
    {expectedMembershipId:actor.member,commandId:randomUUID(),timeRecordId:id,reasonCode,reasonText:null},
  ])).rows[0].result;
}

for (const version of [1,2]) {
  it.each(actors.filter(a=>a.role!=='administrator'))('v'+version+' $role backfills only the current Berlin month', async actor => scenario(async c=>{
    expect((await backfill(c,actor,actor,yesterday,null,version)).status).toBe('outside_window');
    expect((await backfill(c,actor,actor,today,null,version)).status).toBe('committed');
  }));
  it.each(actors.filter(a=>a.role!=='administrator'))('v'+version+' $role checks both starts when correcting and keeps the original revision',async actor=>scenario(async c=>{
    const old = await backfill(c,admin,actor,yesterday,'Bestand');
    expect(old.status).toBe('committed');
    expect((await correct(c,actor,old.timeRecordId,today,null,version)).result_status).toBe('outside_window');
    const current = await backfill(c,actor,actor,today,null);
    expect(current.status).toBe('committed');
    expect((await correct(c,actor,current.timeRecordId,yesterday,null,version)).result_status).toBe('outside_window');
    const command=randomUUID();
    expect((await correct(c,actor,current.timeRecordId,today,null,version,command)).result_status).toBe('committed');
    expect((await correct(c,actor,current.timeRecordId,today,null,version,command)).idempotent_retry).toBe(true);
    await c.query('RESET ROLE');
    expect((await c.query('SELECT effective_stopped_at FROM taptime_server.time_record_revisions WHERE time_record_id=$1 ORDER BY revision_number',[current.timeRecordId])).rows.map(r=>r.effective_stopped_at.toISOString()))
      .toEqual([addMinutes(today,1),addMinutes(today,2)]);
  }));
}
it.each([employee,manager])('$role can void only its current Berlin month',async actor=>scenario(async c=>{
  const old = await backfill(c,admin,actor,yesterday,'Bestand');
  expect((await cancel(c,actor,old.timeRecordId)).status).toBe('outside_window');
  const current=await backfill(c,actor,actor,today,null);
  expect((await cancel(c,actor,current.timeRecordId)).status).toBe('committed');
}));
it('requires a reason for each administrator change to their own older record',async()=>scenario(async c=>{
  expect((await backfill(c,admin,admin,yesterday,null)).status).toBe('reason_required');
  const old=await backfill(c,admin,admin,yesterday,'Nachtrag');
  expect(old.status).toBe('committed');
  expect((await correct(c,admin,old.timeRecordId,yesterday,null)).result_status).toBe('reason_required');
  expect((await correct(c,admin,old.timeRecordId,yesterday,'Korrektur')).result_status).toBe('committed');
  expect((await cancel(c,admin,old.timeRecordId)).status).toBe('reason_required');
  expect((await cancel(c,admin,old.timeRecordId,'duplicate')).status).toBe('committed');
}));

const foreignAdmin:Actor={user:ids.adminB,member:ids.membershipAdminB,role:'administrator'};
async function history(c:PoolClient,actor:Actor,after?:{changed_at:string;id:string},limit=51,month='2026-10-01') {
  await as(c,actor);
  await c.query('SET LOCAL ROLE taptime_time_review_reader');
  return (await c.query('SELECT * FROM taptime_server.read_self_time_changes_v1($1,$2,$3,$4)',
    [month,after?.changed_at??null,after?.id??null,limit])).rows;
}
it('Abnahme DS-10: shows all three self actions with historical values and stable pages, excluding management edits',async()=>scenario(async c=>{
  const made=await backfill(c,employee,employee,today,null);
  expect(made.status).toBe('committed');
  expect((await correct(c,employee,made.timeRecordId,today,null)).result_status).toBe('committed');
  expect((await cancel(c,employee,made.timeRecordId)).status).toBe('committed');
  const managed=await backfill(c,admin,employee,addMinutes(today,4),null);
  expect(managed.status).toBe('committed');
  expect((await correct(c,admin,managed.timeRecordId,addMinutes(today,4),null,1)).result_status).toBe('committed');
  expect((await cancel(c,admin,managed.timeRecordId)).status).toBe('committed');
  const rows=await history(c,admin);
  expect(rows.map(r=>r.kind).sort()).toEqual(['backfill','correct','void']);
  const before={startedAt:new Date(today).toISOString(),stoppedAt:addMinutes(today,1),target:'Customer A',workMode:null};
  const after={...before,stoppedAt:addMinutes(today,2)};
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:'backfill',person:'employee',before_value:null,after_value:before}),
    expect.objectContaining({kind:'correct',before_value:before,after_value:after}),
    expect.objectContaining({kind:'void',before_value:after,after_value:null}),
  ]));
  const first=await history(c,admin,undefined,1);
  expect(first).toEqual(rows.slice(0,1));
  expect(await history(c,admin,first[0] as {id:string;changed_at:string})).toEqual(rows.slice(1));
  expect(await history(c,admin,undefined,51,'2026-09-01')).toEqual([]);
}));
it('limits self history to the live management location and organization on every page',async()=>scenario(async c=>{
  expect((await backfill(c,employee,employee,today,null)).status).toBe('committed');
  expect((await backfill(c,manager,manager,today,null)).status).toBe('committed');
  expect((await backfill(c,admin,admin,today,null)).status).toBe('committed');
  await c.query('RESET ROLE');
  const home=randomUUID(),other=randomUUID();
  await c.query("INSERT INTO taptime_server.locations(id,organization_id,display_name) VALUES($1,$3,'Ort'),($2,$3,'Anderer Ort')",[home,other,org]);
  await c.query('INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id) SELECT gen_random_uuid(),organization_id,id,CASE WHEN id=$1 THEN $2::uuid ELSE $3::uuid END FROM taptime_server.memberships WHERE organization_id=$4',[employee.member,home,other,org]);
  await c.query('INSERT INTO taptime_server.membership_management_location_grants(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[org,manager.member,home]);
  await c.query('UPDATE taptime_server.organizations SET locations_enabled=true,row_version=row_version+1 WHERE id=$1',[org]);
  expect((await history(c,manager)).map(r=>r.person)).toEqual(['employee']);
  expect(await history(c,employee)).toEqual([]);
  expect(await history(c,foreignAdmin)).toEqual([]);
}));
it('keeps self history in the selected tenant when a person moves between organizations',async()=>scenario(async c=>{
  const shared=employee;
  const entry=await backfill(c,shared,shared,today,null);
  expect(entry.status).toBe('committed');
  expect((await cancel(c,shared,entry.timeRecordId)).status).toBe('committed');
  await c.query('RESET ROLE');
  await c.query('UPDATE taptime_server.memberships SET revoked_at=clock_timestamp(),row_version=row_version+1 WHERE id=$1',[shared.member]);
  await c.query("INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,display_name) VALUES(gen_random_uuid(),$1,$2,'employee','Anderer Betrieb')",[ids.organizationB,shared.user]);
  expect((await history(c,admin)).map(row=>row.person)).toEqual(['employee','employee']);
  expect(await history(c,foreignAdmin)).toEqual([]);
}));
it('rejects employee writes for another person and another organization through the v1 and v2 correction contracts',async()=>scenario(async c=>{
  const local=await backfill(c,admin,admin,today,null);
  expect(local.status).toBe('committed');
  await c.query('RESET ROLE');
  const foreignId=randomUUID();
  await c.query(`INSERT INTO taptime_server.time_record_revisions(organization_id,time_record_id,revision_number,user_id,target_type,target_customer_id,
    effective_started_at,effective_stopped_at,base_row_version,actor_user_id,actor_membership_id,reason,command_id,request_hash)
    VALUES($1,$2,1,$3,'customer',$4,$5,$6,0,$3,$7,'Bestand',gen_random_uuid(),repeat('f',64))`,
    [ids.organizationB,foreignId,ids.adminB,ids.customerB,today,addMinutes(today,1),ids.membershipAdminB]);
  for (const [person,record] of [[admin,local.timeRecordId],[foreignAdmin,foreignId]] as const) {
    for (const v of [1,2]) {
      expect((await backfill(c,employee,person,addMinutes(today,4),'Nachweis',v)).status).toBe('authority_rejected');
      expect((await correct(c,employee,record,today,'Nachweis',v)).result_status).toBe('authority_rejected');
    }
    expect((await cancel(c,employee,record)).status).toBe('forbidden');
  }
}));

async function correctBackfilledCustomer(
  c: PoolClient, actor: Actor, recordId: string, start: string, customerId: string, reason: string | null,
) {
  await as(c, actor);
  const {rows} = await c.query<{result_status: string}>(`
    SELECT result_status FROM taptime_server.correct_time_record_v3(
      $1, $2, $3, $4, repeat('a',64), $5, 0, 1, $6, $7, $8, NULL, 'customer', $9
    )`, [org, actor.user, actor.member, randomUUID(), recordId, start, addMinutes(start, 2), reason, customerId]);
  return rows[0]!.result_status;
}

it.each([manager, admin])('v3 keeps the customer of a managed time record fixed for $role', async lead => scenario(async c => {
  const alternate = randomUUID();
  const home = randomUUID();
  await c.query(`INSERT INTO taptime_server.customers(id,organization_id,display_name,active,activated_at)
    VALUES($1,$2,'Zweites Ziel',true,'2026-07-01')`, [alternate, org]);
  await c.query("INSERT INTO taptime_server.locations(id,organization_id,display_name) VALUES($1,$2,'Standort')", [home, org]);
  await c.query(`INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id)
    SELECT gen_random_uuid(),organization_id,id,$1 FROM taptime_server.memberships WHERE organization_id=$2`, [home, org]);
  await c.query(`INSERT INTO taptime_server.membership_management_location_grants(id,organization_id,membership_id,location_id)
    VALUES(gen_random_uuid(),$1,$2,$3)`, [org, manager.member, home]);
  await c.query(`INSERT INTO taptime_server.work_target_location_assignments(id,organization_id,target_type,target_id,location_id)
    SELECT gen_random_uuid(),$1,'customer',customer_id,$2 FROM unnest($3::uuid[]) AS customer_id`, [org, home, [ids.customerA, alternate]]);
  await c.query('UPDATE taptime_server.organizations SET locations_enabled=true,row_version=row_version+1 WHERE id=$1', [org]);

  const entry = await backfill(c, employee, employee, today, null);
  expect(entry.status).toBe('committed');
  const correctCustomer = (customerId: string, reason: string | null) =>
    correctBackfilledCustomer(c, lead, entry.timeRecordId, today, customerId, reason);
  const effectiveCustomer = async () => {
    await c.query('RESET ROLE');
    const {rows} = await c.query('SELECT target_id FROM taptime_server.effective_time_records_v2 WHERE organization_id=$1 AND time_record_id=$2',
      [org, entry.timeRecordId]);
    return rows[0]!.target_id;
  };
  expect(await correctCustomer(alternate, 'Korrektur')).toBe('authority_rejected');
  expect(await correctCustomer(alternate, null)).toBe('authority_rejected');
  expect(await effectiveCustomer()).toBe(ids.customerA);
  expect(await correctCustomer(ids.customerA, 'Korrektur')).toBe('committed');
  expect(await effectiveCustomer()).toBe(ids.customerA);
}));

it('v3 lets an employee correct only their own time record', async () => scenario(async c => {
  const other = await backfill(c, admin, admin, today, null);
  expect(other.status).toBe('committed');
  expect(await correctBackfilledCustomer(c, employee, other.timeRecordId, today, ids.customerA, 'Korrektur')).toBe('authority_rejected');

  const start = addMinutes(today, 10);
  const own = await backfill(c, employee, employee, start, null);
  expect(own.status).toBe('committed');
  expect(await correctBackfilledCustomer(c, employee, own.timeRecordId, start, ids.customerA, null)).toBe('committed');
}));

it('requires the reader database role to read self time changes', async () => scenario(async c => {
  expect((await backfill(c, employee, employee, today, null)).status).toBe('committed');
  const read = () => c.query("SELECT person,kind FROM taptime_server.read_self_time_changes_v1('2026-10-01',NULL,NULL,51)");
  await as(c, admin);
  await c.query('SET LOCAL ROLE taptime_time_review_reader');
  expect((await read()).rows).toEqual([{person:'employee', kind:'backfill'}]);

  await c.query('SET LOCAL ROLE taptime_time_review_writer');
  await c.query('SAVEPOINT writer_call');
  await expect(read()).rejects.toMatchObject({code:'42501'});
  await c.query('ROLLBACK TO SAVEPOINT writer_call');

  // The fixture owner has EXECUTE, with the same administrator identity but no active reader role.
  await c.query('RESET ROLE');
  expect((await read()).rows).toEqual([]);
}));

it('uses Berlin midnight and both DST transitions with a fixed server clock',async()=>scenario(async c=>{
  for(const [reference,starts] of [
    ['2026-03-29T03:00:00Z',['2026-02-28T23:00:00Z','2026-03-29T00:59:59Z','2026-03-29T01:00:00Z']],
    ['2026-10-25T03:00:00Z',['2026-09-30T22:00:00Z','2026-10-25T00:30:00Z','2026-10-25T01:30:00Z']],
  ] as const) {
    await c.query('RESET ROLE');
    await fixTimeEditClock(c,reference);
    const cutoff=starts[0];
    const prev=new Date(Date.parse(cutoff)-60_000).toISOString();
    expect((await backfill(c,employee,employee,prev,null)).status).toBe('outside_window');
    for (const instant of starts) {
      const entry=await backfill(c,employee,employee,instant,null);
      expect(entry.status).toBe('committed');
      expect((await correct(c,employee,entry.timeRecordId,instant,null)).result_status).toBe('committed');
      expect((await cancel(c,employee,entry.timeRecordId)).status).toBe('committed');
    }
  }
}));

it('corrects target and mode on a canonical entry through v3 and retains the original card evidence',async()=>scenario(async c=>{
  const actor:Actor={user:ids.employeeA,member:ids.membershipEmployeeA,role:'employee'};
  const alternate=randomUUID();
  await fixTimeEditClock(c,'2026-07-25T12:00:00Z');
  await c.query("INSERT INTO taptime_server.customers(id,organization_id,display_name,active,activated_at) VALUES($1,$2,'Zweites Ziel',true,'2026-07-01')",[alternate,org]);
  await c.query('UPDATE taptime_server.organizations SET work_mode_enabled=true,row_version=row_version+1 WHERE id=$1',[org]);
  const change=async(target:string,command=randomUUID())=>(await c.query(
    "SELECT * FROM taptime_server.correct_time_record_v3($1,$2,$3,$4,repeat('a',64),$5,2,0,'2026-07-20T08:00:00Z','2026-07-20T16:00:00Z',NULL,'online','customer',$6)",
    [org,actor.user,actor.member,command,ids.stoppedEntryA,target])).rows[0];
  await as(c,actor);
  expect((await change(ids.customerB)).result_status).toBe('authority_rejected');
  const command=randomUUID();
  expect((await change(alternate,command)).result_status).toBe('committed');
  expect((await change(alternate,command)).idempotent_retry).toBe(true);
  const rows=await history(c,admin,undefined,51,'2026-07-01');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({before_value:{target:'Customer A',workMode:'onsite'},after_value:{target:'Zweites Ziel',workMode:'online'}});
  await c.query('RESET ROLE');
  expect((await c.query('SELECT target_customer_id FROM taptime_server.time_entries WHERE id=$1',[ids.stoppedEntryA])).rows[0].target_customer_id).toBe(ids.customerA);
  expect((await c.query('SELECT target_id FROM taptime_server.effective_time_records_v2 WHERE time_record_id=$1',[ids.stoppedEntryA])).rows[0].target_id).toBe(alternate);
}));
it('blocks own corrections overlapping another entry and all three self writes during recovery',async()=>scenario(async c=>{
  const first=await backfill(c,employee,employee,today,null);
  expect((await backfill(c,employee,employee,addMinutes(today,2),null)).status).toBe('committed');
  expect((await correct(c,employee,first.timeRecordId,addMinutes(today,1),null)).result_status).toBe('overlap');
  await c.query('RESET ROLE');
  const operation=randomUUID();
  await c.query(`INSERT INTO taptime_server.restore_recovery_operations(id,cluster_identifier,timeline_id,target_kind,replay_lsn,time_basis,activated_at)
    VALUES($1,'0000000000000001',1,'latest','0/100','no_replayed_transaction',$2)`,[operation,today]);
  await c.query(`INSERT INTO taptime_server.restore_recovery_evidence
    (id,organization_id,user_id,membership_id,operation_id,binding_digest,device_sequence,claimed_work_event_id,claimed_receipt_id,envelope,request_hash,evidence_digest,reason)
    VALUES(gen_random_uuid(),$1,$2,$3,$4,decode(repeat('a',64),'hex'),1,gen_random_uuid(),gen_random_uuid(),'{}',repeat('a',64),repeat('a',64),'origin_lost')`,
    [org,employee.user,employee.member,operation]);
  expect((await backfill(c,employee,employee,addMinutes(today,4),null)).status).toBe('review_open');
  expect((await correct(c,employee,first.timeRecordId,today,null)).result_status).toBe('review_open');
  expect((await cancel(c,employee,first.timeRecordId)).status).toBe('review_open');
}));

it('rejects an earlier self void on the direct writer grant as well as on the public command',async()=>scenario(async c=>{
  const old=await backfill(c,admin,employee,yesterday,'Bestand');
  await as(c,employee);
  await expect(c.query(`INSERT INTO taptime_server.time_record_voids(organization_id,time_record_id,reason_code,reason_text,actor_membership_id,actor_role,command_id)
    VALUES($1,$2,'duplicate',NULL,$3,'employee',gen_random_uuid())`,[org,old.timeRecordId,employee.member])).rejects.toMatchObject({code:'23514'});
}));
it('keeps the older own administrator reason on the direct void grant',async()=>scenario(async c=>{
  const old=await backfill(c,admin,admin,yesterday,'Bestand');
  await as(c,admin);
  await expect(c.query(`INSERT INTO taptime_server.time_record_voids(organization_id,time_record_id,reason_code,reason_text,actor_membership_id,actor_role,command_id)
    VALUES($1,$2,'none',NULL,$3,'administrator',gen_random_uuid())`,[org,old.timeRecordId,admin.member])).rejects.toMatchObject({code:'23514'});
}));

it('rejects running self corrections and open reviews at the old and proposed interval',async()=>scenario(async c=>{
  const actor:Actor={user:ids.employeeA,member:ids.membershipEmployeeA,role:'employee'};
  await fixTimeEditClock(c,'2026-07-25T12:00:00Z');
  await as(c,actor);
  const change=async(id:string,base:number,start:string,stop:string)=>(await c.query(
    "SELECT * FROM taptime_server.correct_time_record_v1($1,$2,$3,$4,repeat('b',64),$5,$6,0,$7,$8,NULL)",
    [org,actor.user,actor.member,randomUUID(),id,base,start,stop])).rows[0].result_status;
  expect(await change(ids.activeEntryA,1,'2026-07-21T08:00:00Z','2026-07-21T09:00:00Z')).toBe('not_adjustable');
  expect(await change(ids.stoppedEntryA,2,'2026-07-21T11:59:00Z','2026-07-21T12:01:00Z')).toBe('review_open');
  await c.query('RESET ROLE');
  const event=randomUUID();
  await c.query(`INSERT INTO taptime_server.work_events(id,organization_id,triggered_by_user_id,target_type,target_customer_id,occurred_at,trigger_type,content_hash,content_hash_algorithm,content_hash_version)
    VALUES($1,$2,$3,'customer',$4,'2026-07-20T12:00:00Z','manual',repeat('a',64),'sha256',2)`,[event,org,actor.user,ids.customerA]);
  await c.query(`INSERT INTO taptime_server.audit_events(id,organization_id,actor_user_id,work_event_user_id,work_event_id,event_type,entity_type,entity_id,occurred_at,correlation_id,payload)
    VALUES(gen_random_uuid(),$1,$2,$2,$3,'LifecycleDeferred','WorkEvent',$3,'2026-07-20T12:00:00Z','t147a','{"reason":"ambiguous_state"}')`,[org,actor.user,event]);
  await as(c,actor);
  expect(await change(ids.stoppedEntryA,2,'2026-07-19T08:00:00Z','2026-07-19T16:00:00Z')).toBe('review_open');
}));

it('returns the original self correction receipt after the entry is voided',async()=>scenario(async c=>{
  const entry=await backfill(c,employee,employee,today,null);
  const command=randomUUID();
  const saved=await correct(c,employee,entry.timeRecordId,today,null,1,command);
  expect(saved.result_status).toBe('committed');
  expect((await cancel(c,employee,entry.timeRecordId)).status).toBe('committed');
  expect(await correct(c,employee,entry.timeRecordId,today,null,1,command)).toEqual({...saved,idempotent_retry:true});
}));
it('keeps the reason for a management change of mode on another person',async()=>scenario(async c=>{
  const entry=await backfill(c,employee,employee,today,null);
  expect((await correct(c,admin,entry.timeRecordId,today,null)).result_status).toBe('reason_required');
  expect((await correct(c,admin,entry.timeRecordId,today,'Korrektur')).result_status).toBe('committed');
}));
it('reads former employees at their last managed home after the writing deadline',async()=>scenario(async c=>{
  const past=new Date(Date.now()-190*86400_000);
  past.setUTCHours(10,0,0,0);
  const start=past.toISOString();
  await fixTimeEditClock(c,addMinutes(start,30));
  expect((await backfill(c,employee,employee,start,null)).status).toBe('committed');
  expect((await backfill(c,admin,admin,start,null)).status).toBe('committed');
  await c.query('RESET ROLE');
  const home=randomUUID(),other=randomUUID();
  await c.query("INSERT INTO taptime_server.locations(id,organization_id,display_name) VALUES($1,$3,'Ort'),($2,$3,'Außerhalb')",[home,other,org]);
  await c.query(`INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id,assigned_at)
    SELECT gen_random_uuid(),organization_id,id,CASE WHEN id=$1 THEN $2::uuid ELSE $3::uuid END,transaction_timestamp()-interval '1 year'
    FROM taptime_server.memberships WHERE organization_id=$4`,[employee.member,home,other,org]);
  await c.query('INSERT INTO taptime_server.membership_management_location_grants(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[org,manager.member,home]);
  await c.query('UPDATE taptime_server.organizations SET locations_enabled=true,row_version=row_version+1 WHERE id=$1',[org]);
  await c.query("UPDATE taptime_server.memberships SET revoked_at=transaction_timestamp()-interval '3 months',row_version=row_version+1 WHERE id IN ($1,$2)",[employee.member,admin.member]);
  const month=start.slice(0,7)+'-01';
  expect((await history(c,manager,undefined,51,month)).map(row=>row.person)).toEqual(['employee']);
}));

it.each(['regular','restore v1','restore v2'] as const)('keeps both self month limits in %s decisions and allows closing without a time change',async family=>scenario(async c=>{
  const actor:Actor={user:ids.employeeA,member:ids.membershipEmployeeA,role:'standortleitung'};
  const home=randomUUID();
  await fixTimeEditClock(c,'2026-08-01T12:00:00Z');
  await c.query("UPDATE taptime_server.memberships SET role='standortleitung',row_version=row_version+1 WHERE id=$1",[actor.member]);
  await c.query("INSERT INTO taptime_server.locations(id,organization_id,display_name) VALUES($1,$2,'Standort')",[home,org]);
  await c.query('INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id) SELECT gen_random_uuid(),organization_id,id,$1 FROM taptime_server.memberships WHERE organization_id=$2',[home,org]);
  await c.query('INSERT INTO taptime_server.membership_management_location_grants(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[org,actor.member,home]);
  await c.query('UPDATE taptime_server.organizations SET locations_enabled=true,row_version=row_version+1 WHERE id=$1',[org]);
  const operation=randomUUID(),evidence=randomUUID(),digest='a'.repeat(64);
  if(family!=='regular'){
    await c.query(`INSERT INTO taptime_server.restore_recovery_operations(id,cluster_identifier,timeline_id,target_kind,replay_lsn,time_basis,activated_at)
      VALUES($1,'0000000000000001',1,'latest','0/100','no_replayed_transaction','2026-07-22')`,[operation]);
    await c.query(`INSERT INTO taptime_server.restore_recovery_evidence(id,organization_id,user_id,membership_id,operation_id,binding_digest,device_sequence,
      claimed_work_event_id,claimed_receipt_id,envelope,request_hash,evidence_digest,reason)
      VALUES($1,$2,$3,$4,$5,decode($6,'hex'),1,gen_random_uuid(),gen_random_uuid(),$7,$6,$6,'origin_lost')`,
      [evidence,org,actor.user,actor.member,operation,digest,{evidence:{workEvent:{occurredAt:'2026-07-21T12:00:00Z',target:{targetType:'customer',targetId:ids.customerA}}}}]);
  }
  await as(c,actor);
  async function decide(type:'create_recovered_time_record'|'adjust_existing_time_record'|'no_time_record_change',start?:string) {
    const adjust=type==='adjust_existing_time_record', end=start?addMinutes(start,15):null;
    if(family==='regular')return (await c.query(`SELECT result_status FROM taptime_server.adjudicate_time_review_items_v1(
      $1,$2,$3,$4,$5,$6::uuid[],$7,$8,$9,$10,$11,$12,$13)`,[org,actor.user,actor.member,randomUUID(),digest,[ids.legacyReviewEventA],type,
      adjust?ids.stoppedEntryA:null,adjust?2:null,adjust?0:null,start??null,end,'Geklärt'])).rows[0].result_status;
    const resolution={type,...(start?{startedAt:start,stoppedAt:end}:{}),...(adjust?{timeRecordId:ids.stoppedEntryA,expectedBaseRowVersion:2,expectedRevisionNumber:0}:{})};
    const command={expectedMembershipId:actor.member,commandId:randomUUID(),evidenceId:evidence,expectedEvidenceDigest:digest,resolution,reason:'Geklärt'};
    return (await c.query(`SELECT taptime_server.resolve_restore_review_v${family==='restore v1'?1:2}($1) AS result`,[command])).rows[0].result.status;
  }
  expect(await decide('create_recovered_time_record','2026-07-19T08:00:00Z')).toBe('outside_window');
  expect(await decide('adjust_existing_time_record','2026-08-01T08:00:00Z')).toBe('outside_window');
  await c.query('RESET ROLE');
  await fixTimeEditClock(c,'2026-07-26T12:00:00Z');
  await as(c,actor);
  expect(await decide('adjust_existing_time_record','2026-06-30T08:00:00Z')).toBe('outside_window');
  await c.query('SAVEPOINT before_current_review');
  expect(await decide('create_recovered_time_record','2026-07-19T08:00:00Z')).toBe('committed');
  await c.query('ROLLBACK TO SAVEPOINT before_current_review');
  expect(await decide('no_time_record_change')).toBe('committed');
}));
it('limits employee correction through the authenticated coordinator and keeps management reads closed',async()=>{
  const {TimeReviewCoordinator}=await import('../src/TimeReviewCoordinator.js');
  const {DA3_READ_LOGIN,DA3_WRITE_LOGIN,runtimeConnectionString,tokens,verifier}=await import('./fixtures.js');
  const url=pool.options.connectionString!;
  const read=new Pool({connectionString:runtimeConnectionString(url,DA3_READ_LOGIN,'t147a-fixture')});
  const write=new Pool({connectionString:runtimeConnectionString(url,DA3_WRITE_LOGIN,'t147a-fixture')});
  const coordinator=new TimeReviewCoordinator(read,write,verifier);
  const request={expectedMembershipId:ids.membershipEmployeeA,commandId:randomUUID(),timeRecordId:ids.stoppedEntryA,
    expectedBaseRowVersion:2,expectedRevisionNumber:0,startedAt:'2026-07-20T08:05:00.000Z',stoppedAt:'2026-07-20T16:00:00.000Z',
    reason:null,targetType:'customer' as const,targetId:ids.customerA,workMode:'online' as const};
  try {
    await fixTimeEditClock(pool,'2026-07-25T12:00:00Z');
    const command={accessToken:tokens.employeeA,request,includeTarget:true};
    expect(await coordinator.correctTimeRecord(command)).toMatchObject({status:'committed',value:{idempotentRetry:false}});
    expect(await coordinator.correctTimeRecord(command)).toMatchObject({status:'committed',value:{idempotentRetry:true}});
    expect(await coordinator.correctTimeRecord({...command,request:{...request,targetId:ids.customerB}})).toMatchObject({status:'command_id_conflict'});
    const query={month:'2026-07',cursor:null,expectedMembershipId:ids.membershipEmployeeA};
    expect(await coordinator.querySelfTimeChanges({accessToken:tokens.employeeA,request:query})).toEqual({status:'authority_rejected'});
    expect(await coordinator.querySelfTimeChanges({accessToken:tokens.adminA,request:{...query,expectedMembershipId:ids.membershipAdminA}}))
      .toMatchObject({status:'ready',value:{changes:[{kind:'correct',person:'Employee A'}]}});
  } finally {await Promise.all([read.end(),write.end()]);}
});

it.each(actors)('Abnahme LK-10: $role can backfill, correct and void their own completed time in the current Berlin month', async actor => scenario(async c => {
  const made = await backfill(c, actor, actor, today, null);
  expect(made.status).toBe('committed');
  expect((await correct(c, actor, made.timeRecordId, today, null)).result_status).toBe('committed');
  expect((await cancel(c, actor, made.timeRecordId)).status).toBe('committed');
}));

it('Abnahme GR-3: correction history records both values, actor, time and reason alongside the original revision', async () => scenario(async c => {
  const made = await backfill(c, employee, employee, today, null);
  expect(made.status).toBe('committed');
  const command = randomUUID(), reason = 'Endzeit berichtigt';
  expect((await correct(c, admin, made.timeRecordId, today, reason, 1, command)).result_status).toBe('committed');
  await c.query('RESET ROLE');
  const audit = await c.query(`SELECT actor_user_id, occurred_at=transaction_timestamp() AS at_transaction_time,
      payload->>'reason' AS reason, (payload->'from'->>'stoppedAt')::timestamptz AS original,
      (payload->'to'->>'stoppedAt')::timestamptz AS corrected
    FROM taptime_server.audit_events WHERE entity_id=$1 AND correlation_id=$2 AND event_type='TimeRecordCorrected'`,
    [made.timeRecordId, command]);
  expect(audit.rows).toEqual([{ actor_user_id: admin.user, at_transaction_time: true, reason,
    original: new Date(addMinutes(today, 1)), corrected: new Date(addMinutes(today, 2)) }]);
  const revisions = await c.query(`SELECT effective_stopped_at FROM taptime_server.time_record_revisions
    WHERE organization_id=$1 AND time_record_id=$2 ORDER BY revision_number`, [org, made.timeRecordId]);
  expect(revisions.rows.map(r => r.effective_stopped_at)).toEqual([audit.rows[0]!.original, audit.rows[0]!.corrected]);
}));

it('Abnahme DS-10: the history identifies the person, time and operation for every own backfill, correction and deletion', async () => scenario(async c => {
  const start = (await c.query('SELECT transaction_timestamp() AS instant')).rows[0]!.instant as Date;
  const made = await backfill(c, employee, employee, today, null);
  expect(made.status).toBe('committed');
  expect((await correct(c, employee, made.timeRecordId, today, null)).result_status).toBe('committed');
  expect((await cancel(c, employee, made.timeRecordId)).status).toBe('committed');
  const changes = await history(c, admin);
  const end = (await c.query('SELECT clock_timestamp() AS instant')).rows[0]!.instant as Date;
  expect(changes.map(r => r.kind).sort()).toEqual(['backfill', 'correct', 'void']);
  for (const change of changes) {
    expect(change.person).toBe(employee.role);
    expect(Date.parse(change.changed_at)).toBeGreaterThanOrEqual(start.getTime());
    expect(Date.parse(change.changed_at)).toBeLessThanOrEqual(end.getTime());
  }
}));
