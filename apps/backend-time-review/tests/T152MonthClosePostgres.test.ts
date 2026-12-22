import {randomUUID} from 'node:crypto';
import {Pool,type PoolClient} from 'pg';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {BusinessEngine,WorkEventId,createTimestamp,type AdministrationWorkEvent} from '@taptime/core';
import {migrate} from '@taptime/backend-schema';
import {ids,resetMigratePrepareAndSeed,verifier,tokens} from './fixtures.js';
import {TimeReviewCoordinator,TimeSupplementCoordinator,TimeVoidCoordinator} from '../src/index.js';

const pool=new Pool({connectionString:process.env.DA3_DATABASE_URL??'postgresql://timbartz@127.0.0.1:5432/taptime_da3'});
const org=ids.organizationA;
type Actor={user:string;member:string;role:string;org:string};
const admin:Actor={user:ids.adminA,member:ids.membershipAdminA,role:'administrator',org};
const foreign={user:ids.adminB,member:ids.membershipAdminB,role:'administrator',org:ids.organizationB};
const employee:Actor={user:ids.employeeA,member:ids.membershipEmployeeA,role:'employee',org};
const manager={user:randomUUID(),member:randomUUID(),role:'standortleitung',org};
const march='2026-03-01',april='2026-04-01';
const inMarch='2026-03-28T07:00:00Z', inApril='2026-04-03T07:00:00Z';
const end=(at:string)=>new Date(Date.parse(at)+3600000).toISOString();
const reason='Abgleich mit dem Stundenplan';
const hash='a'.repeat(64);

beforeAll(async()=>{
  await resetMigratePrepareAndSeed(pool,'t152-test','081');
  const before=await pool.query('SELECT * FROM taptime_server.time_entries ORDER BY id');
  expect(before.rows.length).toBeGreaterThan(0);
  expect((await migrate(pool)).applied).toContain('082');
  expect((await pool.query('SELECT * FROM taptime_server.time_entries ORDER BY id')).rows).toEqual(before.rows);
  const location=randomUUID();
  await pool.query('INSERT INTO taptime_server.users(id) VALUES($1)',[manager.user]);
  await pool.query("INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,display_name) VALUES($1,$2,$3,'standortleitung','Leitung')",
    [manager.member,org,manager.user]);
  await pool.query("INSERT INTO taptime_server.locations(id,organization_id,display_name) VALUES($1,$2,'Nord')",[location,org]);
  await pool.query('INSERT INTO taptime_server.membership_home_location_assignments(id,organization_id,membership_id,location_id) SELECT gen_random_uuid(),organization_id,id,$1 FROM taptime_server.memberships WHERE organization_id=$2',[location,org]);
  await pool.query("INSERT INTO taptime_server.work_target_location_assignments(id,organization_id,target_type,target_id,location_id) VALUES(gen_random_uuid(),$1,'customer',$2,$3)",[org,ids.customerA,location]);
  await pool.query('INSERT INTO taptime_server.membership_management_location_grants(id,organization_id,membership_id,location_id) VALUES(gen_random_uuid(),$1,$2,$3)',[org,manager.member,location]);
  await pool.query("UPDATE taptime_server.organizations SET locations_enabled=true,row_version=row_version+1 WHERE id=$1",[org]);
});
afterAll(()=>pool.end());

async function transaction(test:(c:PoolClient)=>Promise<void>){
  const c=await pool.connect();
  try {await c.query('BEGIN');await test(c);}
  finally {await c.query('ROLLBACK');c.release();}
}
async function actor(c:PoolClient,who=admin,role='taptime_time_review_writer'){
  await c.query('RESET ROLE');
  await c.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
    set_config('app.membership_id',$3,true),set_config('app.membership_role',$4,true)`,[who.org,who.user,who.member,who.role]);
  await c.query('SET LOCAL ROLE '+role);
}
async function close(c:PoolClient,period=march,who=admin){
  await actor(c,who);
  return (await c.query('SELECT taptime_server.close_month_v1($1) AS page',[period])).rows[0].page;
}
async function read(c:PoolClient,period=march,who=admin){
  await actor(c,who,'taptime_time_review_reader');
  return (await c.query('SELECT taptime_server.read_month_close_v1($1,NULL,NULL) AS page',[period])).rows[0].page;
}
async function denied(c:PoolClient,run:()=>Promise<unknown>,code='P0152'){
  await c.query('SAVEPOINT denied');
  await expect(run()).rejects.toMatchObject({code});
  await c.query('ROLLBACK TO denied');
}
async function backfill(c:PoolClient,startedAt:string,why:string|null,who=admin,version=2,stoppedAt=end(startedAt),target=employee){
  await actor(c,who);
  const request={commandId:randomUUID(),expectedMembershipId:who.member,targetMembershipId:target.member,
    targetType:'customer',targetId:who===foreign?ids.customerB:ids.customerA,startedAt,stoppedAt,reason:why,comment:null};
  const result=(await c.query('SELECT taptime_server.backfill_time_record_v'+version+'($1) AS value',[request])).rows[0].value;
  expect(result.status).toBe('committed');
  return result.timeRecordId as string;
}
async function correct(c:PoolClient,id:string,start:string,why:string|null,version=1,who=admin,base=0,rev=1){
  await actor(c,who);
  const extra=version===1?'':version===2?',NULL':',NULL,NULL,NULL';
  const sql='SELECT * FROM taptime_server.correct_time_record_v'+version+"($1,$2,$3,$4,repeat('b',64),$5,$6,$7,$8,$9,$10"+extra+')';
  const row=(await c.query(sql,[who.org,who.user,who.member,randomUUID(),id,base,rev,start,end(start),why])).rows[0];
  expect(row.result_status).toBe('committed');
}
async function cancel(c:PoolClient,id:string,code:string|null,who=admin){
  await actor(c,who);
  const result=await c.query('SELECT taptime_server.void_time_record_v1($1) AS r',[{commandId:randomUUID(),
    expectedMembershipId:who.member,timeRecordId:id,reasonCode:code,reasonText:null}]);
  expect(result.rows[0].r.status).toBe('committed');
}

it.each([1,2])('backfill v%i preserves open rights and requires an administrator and a reason after closing',version=>transaction(async c=>{
  await close(c);
  await backfill(c,inApril,null,admin,version);
  await backfill(c,end(inApril),reason,manager,version);
  await denied(c,()=>backfill(c,inMarch,null,admin,version),'P0153');
  await denied(c,()=>backfill(c,inMarch,'  ',admin,version),'P0153');
  await denied(c,()=>backfill(c,inMarch,reason,manager,version));
  await backfill(c,inMarch,reason,admin,version);
  expect((await read(c)).changes).toMatchObject([{person:'Employee A',before:null,deltaSeconds:3600,actor:'Admin A',reason}]);
}));

it.each([1,2,3])('correction v%i guards old and new months including moves in both directions',version=>transaction(async c=>{
  const past=await backfill(c,inMarch,null);
  const open=await backfill(c,inApril,null);
  await close(c);
  await denied(c,()=>correct(c,past,end(inApril),null,version),'P0153');
  await denied(c,()=>correct(c,open,end(inMarch),null,version),'P0153');
  await denied(c,()=>correct(c,past,end(inApril),reason,version,manager));
  await denied(c,()=>correct(c,open,end(inMarch),reason,version,manager));
  await correct(c,open,end(inApril),null,version);
  await close(c,april);
  await correct(c,past,inApril,reason,version);
  expect((await read(c,march)).changes).toMatchObject([{deltaSeconds:-3600,reason}]);
  expect((await read(c,april)).changes).toMatchObject([{deltaSeconds:3600,reason}]);
}));

it('void, implicit earlier months, frozen usage including empty periods and append-only receipts',()=>transaction(async c=>{
  const past=await backfill(c,inMarch,null), open=await backfill(c,'2026-05-01T10:00Z',null);
  await close(c,april);
  await cancel(c,open,null);
  await denied(c,()=>cancel(c,past,null),'P0153');
  await denied(c,()=>cancel(c,past,'duplicate',manager));
  await cancel(c,past,'duplicate');
  await backfill(c,'2026-02-02T10:00Z',reason);
  expect(await read(c)).toMatchObject({closed:{people:1,seconds:3600},changes:[{after:null,reason:'Doppelt erfasst',deltaSeconds:-3600}]});
  expect(await read(c,'2026-02-01')).toMatchObject({closed:{people:0,seconds:0},changes:[{deltaSeconds:3600}]});
  await c.query('RESET ROLE');
  const usage=(await c.query("SELECT taptime_server.organization_monthly_usage_v1($1,'2026-05-10','2025-01-01') AS data",[org])).rows[0].data;
  expect(usage.months.map((m:{people:number})=>m.people)).toEqual([0,0,1,0]);
  for(const table of ['month_closures','month_corrections']){
    await denied(c,()=>c.query('UPDATE taptime_server.'+table+' SET month_start=month_start'),'55000');
    await denied(c,()=>c.query('DELETE FROM taptime_server.'+table),'55000');
  }
}));

it('rejects gaps, current and future periods and malformed dates even with a non-Berlin session clock',()=>transaction(async c=>{
  await c.query("SET LOCAL TIME ZONE 'America/New_York'");
  const now=(await c.query("SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Berlin')::date::text AS month")).rows[0].month;
  for(const month of [now,'2099-01-01']) {
    // The second organization has no other blockers that could mask this rule.
    expect(await close(c,month,foreign)).toMatchObject({closed:null,blockers:[],eligible:false});
  }
  await actor(c);
  await denied(c,()=>close(c,'2026-03-02'),'22023');
  await denied(c,()=>close(c,'-infinity'),'22023');
  await denied(c,()=>c.query('SELECT taptime_server.close_month_v1(NULL)'),'22023');
  await close(c);
  expect((await close(c,'2026-05-01')).closed).toBeNull();
  expect((await close(c,april)).closed).toBeTruthy();
  await denied(c,()=>c.query("SELECT taptime_server.read_month_close_v1('2026-04-01',now(),NULL)"),'42501');
  await actor(c,admin,'taptime_time_review_reader');
  await denied(c,()=>c.query("SELECT taptime_server.read_month_close_v1('2026-04-01',now(),NULL)"),'22023');
}));

it('enforces live tenant, actor and role on both operations, and grants no direct runtime access',()=>transaction(async c=>{
  await backfill(c,inMarch,null);
  for(const who of [employee,manager,{...foreign,org},{...admin,user:employee.user},{...admin,role:'employee'}]){
    await denied(c,()=>read(c,march,who),'42501');
    await denied(c,()=>close(c,march,who),'42501');
  }
  expect((await close(c,march,foreign)).closed).toMatchObject({people:0});
  expect((await read(c)).closed).toBeNull();
  // A foreign closure cannot constrain, supply totals or disclose edits here.
  const second=await backfill(c,end(inMarch),null);
  expect((await close(c)).closed.seconds).toBe(7200);
  await cancel(c,second,'duplicate');
  expect((await read(c,march,foreign)).changes).toEqual([]);
  await backfill(c,inMarch,reason,foreign,2,end(inMarch),foreign);
  await c.query('RESET ROLE');
  // Another organization's changes must not consume this page before the joins.
  await c.query(`INSERT INTO taptime_server.month_corrections(organization_id,month_start,time_record_id,command_id,
    user_id,actor_membership_id,reason,after_value,delta_seconds)
    SELECT $1,$2,gen_random_uuid(),gen_random_uuid(),$3,$4,'Fremd','{}',0 FROM generate_series(1,51)`,
    [org,march,employee.user,admin.member]);
  expect((await read(c,march,foreign)).changes).toMatchObject([{actor:'Admin B',deltaSeconds:3600}]);
  await c.query('RESET ROLE');
  for(const role of ['taptime_time_review_reader','taptime_time_review_writer','taptime_employee','taptime_offline_event_ingestor']){
    for(const table of ['month_closures','month_corrections']){
      const row=(await c.query(`SELECT relrowsecurity AND relforcerowsecurity AS secured,
        has_table_privilege($1,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS granted
        FROM pg_class WHERE oid=$2::regclass`,[role,'taptime_server.'+table])).rows[0];
      expect(row).toEqual({secured:true,granted:false});
    }
    const grants=(await c.query(`SELECT proname FROM pg_proc WHERE pronamespace='taptime_server'::regnamespace
      AND proname LIKE '%month%v1' AND has_function_privilege($1,oid,'EXECUTE')
      AND proname IN ('read_month_close_v1','close_month_v1','lock_month_v1','inspect_month_v1','guard_time_month_v1',
        'is_month_admin_v1','month_blockers_v1','capture_month_closed_v1','protect_month_v1')`,[role])).rows;
    expect(grants.map(r=>r.proname)).toEqual(role.endsWith('reader')?['read_month_close_v1']:role.endsWith('writer')?['close_month_v1']:
      role.endsWith('ingestor')?['capture_month_closed_v1']:[]);
  }
  await c.query('SAVEPOINT pause');
  await c.query("UPDATE taptime_server.organizations SET status='paused',pause_reason='Test',paused_at=now(),row_version=row_version+1 WHERE id=$1",[org]);
  await denied(c,()=>close(c),'42501');await denied(c,()=>read(c),'42501');
  await c.query('ROLLBACK TO pause');
  await c.query("UPDATE taptime_server.memberships SET revoked_at=now(),row_version=row_version+1 WHERE id=$1",[admin.member]);
  await denied(c,()=>close(c),'42501');await denied(c,()=>read(c),'42501');
}));

it('counts elapsed hours through both DST changes, assigns midnight crossings by Berlin start and reports overlaps',()=>transaction(async c=>{
  await backfill(c,'2026-03-29T00:30Z',null,admin,2,'2026-03-29T01:30Z');
  await backfill(c,'2026-03-31T21:59Z',null,admin,2,'2026-03-31T22:59Z');
  const id=await backfill(c,inApril,null);
  await correct(c,id,'2026-03-31T22:00Z',null);
  expect(await close(c)).toMatchObject({closed:{seconds:7200,people:1},overlaps:['Employee A']});
  expect(await close(c,april)).toMatchObject({closed:{seconds:3600},overlaps:['Employee A']});
  await backfill(c,'2026-10-25T00:30Z',reason,admin,2,'2026-10-25T01:30Z',admin);
  await actor(c);
  await c.query('SET LOCAL ROLE taptime_time_exporter');
  const exportRows=await c.query("SELECT * FROM taptime_server.read_effective_time_entry_export_v5($1,'2026-09-30T22:00Z','2026-10-31T23:00Z')",[org]);
  expect(Number(exportRows.rows.find(row=>row.employee_membership_id===admin.member).work_duration_seconds)).toBe(3600);
}));

async function stop(c:PoolClient) {
  await actor(c);
  const request={expectedMembershipId:admin.member,targetMembershipId:employee.member,timeRecordId:ids.activeEntryA,
    expectedRowVersion:1,commandId:randomUUID(),stoppedAt:'2026-07-21T11:00:00.000Z',reason};
  const context=(await c.query('SELECT taptime_server.prepare_administration_stop_v1($1) AS r',[request])).rows[0].r;
  expect(context.status).toBe('ready');
  const active=context.activeTimeEntry;
  const event:AdministrationWorkEvent={id:WorkEventId(randomUUID()),organizationId:active.organizationId,triggeredBy:active.userId,
    target:active.target,occurredAt:createTimestamp(request.stoppedAt),trigger:{type:'administration'}};
  const decision=new BusinessEngine().evaluate(event,{activeTimeEntryForUser:active,activeBreakIntervalForUser:null,
    previousAcceptedWorkEventForUserAndTarget:null});
  const result=await c.query('SELECT taptime_server.commit_administration_stop_v1($1,$2,$3) AS r',[request,event,decision]);
  expect(result.rows[0].r.status).toBe('committed');
}
async function resolve(c:PoolClient,who:Actor,id:string,start?:string,family=0){
  await actor(c,who);
  const type=start?'create_recovered_time_record':'no_time_record_change';
  if(family){
    const command={expectedMembershipId:who.member,commandId:randomUUID(),evidenceId:id,expectedEvidenceDigest:hash,
      resolution:start?{type,startedAt:start,stoppedAt:end(start)}:{type},reason};
    const result=await c.query('SELECT taptime_server.resolve_restore_review_v'+family+'($1) AS r',[command]);
    expect(result.rows[0].r.status).toBe('committed');
  } else {
    const result=await c.query(`SELECT * FROM taptime_server.adjudicate_time_review_items_v1(
      $1,$2,$3,$4,$5,$6,$7,NULL,NULL,NULL,$8,$9,$10)`,[org,who.user,who.member,randomUUID(),hash,[id],type,start??null,start?end(start):null,reason]);
    expect(result.rows[0].result_status).toBe('committed');
  }
}
async function evidence(c:PoolClient,family:number,when=inMarch,person=employee,auditReason?:string){
  await c.query('RESET ROLE');
  const id=randomUUID();
  if (family) {
    const operation=randomUUID();
    await c.query(`INSERT INTO taptime_server.restore_recovery_operations(id,cluster_identifier,timeline_id,target_kind,replay_lsn,time_basis,activated_at)
      VALUES($1,'0000000000000001',1,'latest','0/100','no_replayed_transaction','2026-07-22')`,[operation]);
    await c.query(`INSERT INTO taptime_server.restore_recovery_evidence(id,organization_id,user_id,membership_id,operation_id,binding_digest,device_sequence,
      claimed_work_event_id,claimed_receipt_id,envelope,request_hash,evidence_digest,reason)
      VALUES($1,$2,$3,$4,$5,sha256(uuid_send($1)),1,gen_random_uuid(),gen_random_uuid(),$7,$6,$6,'origin_lost')`,
      [id,org,employee.user,employee.member,operation,hash,{evidence:{workEvent:{occurredAt:when,target:{targetType:'customer',targetId:ids.customerA}}}}]);
  } else {
    await c.query(`INSERT INTO taptime_server.work_events(id,organization_id,assignment_id,nfc_tag_id,triggered_by_user_id,target_type,
      target_customer_id,occurred_at,received_at,content_hash,content_hash_algorithm,content_hash_version)
      VALUES($1,$2,$3,$4,$5,'customer',$6,$7,$7,repeat('c',64),'sha256',1)`,[id,org,ids.assignmentA,ids.tagA,person.user,ids.customerA,when]);
    await c.query(`INSERT INTO taptime_server.audit_events(id,organization_id,actor_user_id,work_event_user_id,work_event_id,event_type,
      entity_type,entity_id,occurred_at,correlation_id,payload) VALUES(gen_random_uuid(),$1,$2,$2,$3,'LifecycleDeferred','WorkEvent',$3,now(),'review',$4)`,
      [org,person.user,id,{reason:auditReason}]);
  }
  return id;
}

it('projects delayed legacy receipts through the current review reader and scopes the capture probe to the actor',()=>transaction(async c=>{
  await close(c);
  const event=await evidence(c,0,inMarch,employee,'month_closed');
  const late=await evidence(c,0,inApril,employee,'automatic_window_elapsed');
  const probe=async(who:Actor,id:string)=>{
    await actor(c,who,'taptime_server_lifecycle');
    return (await c.query('SELECT taptime_server.capture_month_closed_v1($1) AS closed',[id])).rows[0].closed;
  };
  expect(await probe(employee,event)).toBe(true);
  expect(await probe(employee,late)).toBe(false);
  expect(await probe(admin,event)).toBe(false);
  expect(await probe({...employee,org:foreign.org},event)).toBe(false);
  await actor(c,admin,'taptime_time_review_reader');
  const rows=await c.query('SELECT review_item_id,review_reason FROM taptime_server.read_time_review_items_v5($1,$2,$3,NULL,NULL,100)',
    [org,admin.user,admin.member]);
  expect(rows.rows).toEqual(expect.arrayContaining([{review_item_id:event,review_reason:'month_closed'},
    {review_item_id:late,review_reason:'automatic_window_elapsed'}]));
}));

it('rejects a valid actor under a different database role',()=>transaction(async c=>{
  await actor(c);
  await c.query('RESET ROLE');
  await denied(c,()=>c.query('SELECT taptime_server.close_month_v1($1)',[march]),'42501');
  await denied(c,()=>c.query('SELECT taptime_server.read_month_close_v1($1,NULL,NULL)',[march]),'42501');
  await close(c);
  await c.query('RESET ROLE');
  const direct=(why:string)=>c.query(`INSERT INTO taptime_server.time_record_revisions(organization_id,time_record_id,revision_number,
    user_id,target_type,target_customer_id,effective_started_at,effective_stopped_at,base_row_version,
    actor_user_id,actor_membership_id,reason,command_id,request_hash)
    VALUES ($1,gen_random_uuid(),1,$2,'customer',$3,$4,$5,0,$6,$7,$8,gen_random_uuid(),repeat('a',64))`,
    [org,employee.user,ids.customerA,inMarch,end(inMarch),admin.user,admin.member,why]);
  await denied(c,()=>direct(reason));
  // Simulate a writer that stores invisible characters instead of its validated reason.
  await c.query(`ALTER TABLE taptime_server.time_record_revisions DROP CONSTRAINT time_record_revisions_visible_text;
    CREATE FUNCTION pg_temp.blank_reason() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN NEW.reason:='\u200b'; RETURN NEW; END $$;
    CREATE TRIGGER blank_reason BEFORE INSERT ON taptime_server.time_record_revisions
      FOR EACH ROW EXECUTE FUNCTION pg_temp.blank_reason()`);
  await denied(c,()=>backfill(c,inMarch,reason),'P0153');
}));

it('from 081 capture and pending case through stop, review, close, payroll, correction and list',()=>transaction(async c=>{
  const july='2026-07-01';
  expect(await close(c,'2026-08-01')).toMatchObject({closed:null,blockers:[
    {kind:'review',month:'2026-07',person:'Employee A',count:1},{kind:'running',person:'Employee A',count:1}]});
  await stop(c);
  expect(await close(c,july)).toMatchObject({closed:null,blockers:[{kind:'review'}]});
  await resolve(c,manager,ids.legacyReviewEventA,'2026-07-21T12:00:00.000Z');
  // 08–16 plus 08–11 plus the recovered 12–13 = 12 hours.
  const closed=await close(c,july);
  expect(closed.closed).toMatchObject({people:1,seconds:43200,actor:'Admin A'});
  expect((await close(c,july)).closed).toEqual(closed.closed);
  const payroll=async()=>{
    await actor(c,admin,'taptime_time_exporter');
    const result=await c.query("SELECT * FROM taptime_server.read_effective_time_entry_export_v5($1,'2026-06-30T22:00Z','2026-07-31T22:00Z')",[org]);
    return Number(result.rows[0].work_duration_seconds);
  };
  expect(await payroll()).toBe(43200);
  await correct(c,ids.stoppedEntryA,'2026-07-20T08:00:00Z',reason,1,admin,2,0);
  expect(await payroll()).toBe(18000);
  expect(await read(c,july)).toMatchObject({closed:closed.closed,changes:[{person:'Employee A',actor:'Admin A',reason,
    before:{stoppedAt:'2026-07-20T16:00:00.000Z'},after:{stoppedAt:'2026-07-20T09:00:00.000Z'},deltaSeconds:-25200}]});
}));

it.each([0,1,2])('legacy adjudication (0) and restore v%i block, then record late decisions with their reason',family=>transaction(async c=>{
  await resolve(c,admin,ids.legacyReviewEventA);
  const id=await evidence(c,family);
  expect(await close(c)).toMatchObject({closed:null,blockers:[{kind:family?'recovery':'review',count:1}]});
  await c.query('SAVEPOINT before_decision');
  await resolve(c,manager,id,inMarch,family);
  expect((await close(c)).closed.seconds).toBe(3600);
  await c.query('ROLLBACK TO before_decision');
  await resolve(c,manager,id,undefined,family);
  expect((await close(c)).closed.seconds).toBe(0);
  const late=await evidence(c,family,end(inMarch));
  await denied(c,()=>resolve(c,manager,late,undefined,family));
  await denied(c,()=>resolve(c,manager,late,inMarch,family));
  await resolve(c,admin,late,inMarch,family);
  expect((await read(c)).changes).toMatchObject([{reason,actor:'Admin A',person:'Employee A',deltaSeconds:3600}]);
}));

it('protects comments and both canonical tables under the same month lock',()=>transaction(async c=>{
  const id=await backfill(c,inMarch,null);
  const add=async()=>{
    await actor(c,employee);
    const result=await c.query('SELECT taptime_server.comment_time_record_v1($1) AS r',
      [{expectedMembershipId:employee.member,commandId:randomUUID(),timeRecordId:id,comment:'Hinweis'}]);
    expect(result.rows[0].r.status).toBe('committed');
  };
  await add();
  await close(c);
  await denied(c,add);
  await c.query('RESET ROLE');
  const start=async (at:string)=>{
    const event=await evidence(c,0,at,admin);
    await c.query(`INSERT INTO taptime_server.time_entries(id,organization_id,user_id,target_type,target_customer_id,status,start_work_event_id,started_at)
      VALUES(gen_random_uuid(),$1,$2,'customer',$3,'started',$4,$5)`,[org,admin.user,ids.customerA,event,at]);
  };
  await denied(c,()=>start(inMarch));
  await start(inApril);
  expect((await close(c,april)).blockers).toEqual(expect.arrayContaining([expect.objectContaining({kind:'running'})]));
}));

it('enforces pause writes, administration stops, canonical insert/update and the transaction isolation boundary',()=>transaction(async c=>{
  // A normal close cannot leave a running entry behind. Exercise the guard
  // separately with a synthetic inconsistent snapshot in this rolled-back transaction.
  const pause=async()=>{
    await c.query('RESET ROLE');
    const event=randomUUID();
    await c.query(`INSERT INTO taptime_server.work_events(id,organization_id,triggered_by_user_id,occurred_at,subject_type,trigger_type,
      content_hash,content_hash_algorithm,content_hash_version) VALUES($1,$2,$3,'2026-07-21T09:00Z','break','manual',repeat('a',64),'sha256',3)`,[event,org,employee.user]);
    await c.query(`INSERT INTO taptime_server.break_intervals(id,organization_id,user_id,time_entry_id,status,start_work_event_id,started_at,started_via)
      VALUES(gen_random_uuid(),$1,$2,$3,'started',$4,'2026-07-21T09:00Z','manual')`,[org,employee.user,ids.activeEntryA,event]);
  };
  await c.query('SAVEPOINT before_pause');
  await pause();
  await c.query('ROLLBACK TO before_pause');
  await c.query("INSERT INTO taptime_server.month_closures VALUES($1,'2026-07-01',now(),$2,'{}',0)",[org,admin.member]);
  await denied(c,pause);
  await denied(c,()=>stop(c));
}));
it('does not trust an older repeatable-read snapshot after waiting',()=>transaction(async c=>{
  await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await denied(c,()=>close(c),'25000');
}));


// VORPRUEFUNG T-152 F1
it('F1 zeigt vor dem ersten Abschluss auch die Überschneidung im mitgeschlossenen Vormonat',()=>transaction(async c=>{
  const feb='2026-02-01';
  await backfill(c,'2026-02-10T09:00:00Z',null);
  const second=await backfill(c,'2026-02-10T11:00:00Z',null);
  await correct(c,second,'2026-02-10T09:30:00Z',null);
  expect((await read(c,feb)).overlaps).toEqual(['Employee A']);
  const preview=await read(c,march);
  expect(preview.eligible).toBe(true);
  await close(c,march);
  expect((await read(c,feb)).closed.seconds).toBe(7200);
  expect(preview.overlaps).toContain('Employee A');
}));

it('Vorprüfung trennt Berührung, Verschachtelung und stornierte Zeiten',()=>transaction(async c=>{
  await backfill(c,inMarch,null,admin,2,'2026-03-28T11:00:00Z');
  const b=await backfill(c,'2026-03-28T11:00:00Z',null);
  expect((await read(c)).overlaps).toEqual([]);
  await correct(c,b,'2026-03-28T09:00:00Z',null);
  expect((await read(c)).overlaps).toEqual(['Employee A']);
  await cancel(c,b,'duplicate');
  expect(await close(c)).toMatchObject({overlaps:[],closed:{seconds:4*3600}});
}));

it('Vorprüfung verrechnet Verschieben, Nachtrag und Storno mit tatsächlich exportierten Sekunden',()=>transaction(async c=>{
  const id=await backfill(c,inMarch,null);
  const payroll=async()=>{
    await actor(c,admin,'taptime_time_exporter');
    const data=await c.query("SELECT work_duration_seconds FROM taptime_server.read_effective_time_entry_export_v5($1,'2026-02-28T23:00Z','2026-03-31T22:00Z')",[org]);
    return data.rows.reduce((n,r)=>n+Number(r.work_duration_seconds),0);
  };
  const receipt=(await close(c)).closed;
  const sent=await payroll();
  expect(sent).toBe(3600);
  await correct(c,id,inApril,reason);
  const extra=await backfill(c,inMarch,reason,admin,2,'2026-03-28T08:30:00Z');
  expect(await payroll()).toBe(5400);
  await cancel(c,extra,'duplicate');
  const page=await read(c);
  expect(page.closed).toEqual(receipt);
  const deltas=page.changes.map((r:{deltaSeconds:number})=>r.deltaSeconds);
  expect(deltas).toEqual([-5400,5400,-3600]);
  expect(await payroll()).toBe(sent+deltas.reduce((n:number,v:number)=>n+v,0));
  const next=await close(c,april);
  expect(next.closed.seconds).toBe(3600);
  expect(next.changes).toEqual([]);
}));

it('Vorprüfung dokumentiert Nachtrag mit Notiz einmal und Folgekommentar mit null Stunden',()=>transaction(async c=>{
  await close(c);
  await actor(c);
  const request={commandId:randomUUID(),expectedMembershipId:admin.member,targetMembershipId:admin.member,
    targetType:'customer',targetId:ids.customerA,startedAt:inMarch,stoppedAt:end(inMarch),reason,comment:'Erster Hinweis'};
  const saved=(await c.query('SELECT taptime_server.backfill_time_record_v2($1) as r',[request])).rows[0].r;
  expect(saved.status).toBe('committed');
  const comment={commandId:randomUUID(),expectedMembershipId:admin.member,timeRecordId:saved.timeRecordId,comment:'Weitere Notiz'};
  for(const idempotentRetry of [false,true]) {
    const row=(await c.query('SELECT taptime_server.comment_time_record_v1($1) as r',[comment])).rows[0].r;
    expect(row).toMatchObject({status:'committed',idempotentRetry});
  }
  expect((await read(c)).changes).toMatchObject([{reason:comment.comment,deltaSeconds:0},{reason,deltaSeconds:3600}]);
}));

it.each([0,1,2])('Vorprüfung nimmt einen geschlossenen Monat bei offenem Beleg über Weg %i in die Liste auf',family=>transaction(async c=>{
  await resolve(c,admin,ids.legacyReviewEventA);
  await close(c);
  const id=await evidence(c,family,inApril);
  await resolve(c,admin,id,inMarch,family);
  expect(await read(c)).toMatchObject({closed:{seconds:0},changes:[{reason,deltaSeconds:3600}]});
  expect((await close(c,april)).closed.seconds).toBe(0);
}));

it.each([true,false])('Vorprüfung READ COMMITTED mit Sperrwarten und Rollback, Abschluss zuerst = %s',async firstClose=>{
  const a=await pool.connect(),b=await pool.connect();
  try {
    await a.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await b.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await b.query("SET LOCAL lock_timeout='6s'");
    const waits=await waitForLock(b);
    if(firstClose) {
      expect((await close(a)).closed.seconds).toBe(0);
      const edit=backfill(b,inMarch,null);
      await waits();
      await a.query('ROLLBACK');
      expect(await edit).toBeTruthy();
      expect((await read(b)).closed).toBeNull();
      expect((await close(b)).closed.seconds).toBe(3600);
    } else {
      await backfill(a,inMarch,null);
      const closing=close(b);
      await waits();
      await a.query('ROLLBACK');
      expect((await closing).closed.seconds).toBe(0);
    }
  } finally {
    await a.query('ROLLBACK');await b.query('ROLLBACK');a.release();b.release();
  }
});

it('Vorprüfung rechnet eine abgeschnittene Pause im Abschluss, in der Liste und im Lohnexport gleich',()=>transaction(async c=>{
  const id=randomUUID(),start=randomUUID(),finish=randomUUID();
  const from='2026-07-21T09:00:00Z',to='2026-07-21T09:30:00Z';
  for(const [event,instant] of [[start,from],[finish,to]]){
    await c.query(`INSERT INTO taptime_server.work_events(id,organization_id,triggered_by_user_id,occurred_at,subject_type,trigger_type,
      content_hash,content_hash_algorithm,content_hash_version) VALUES($1,$2,$3,$4,'break','manual',repeat('a',64),'sha256',3)`,
      [event,org,employee.user,instant]);
  }
  await c.query(`INSERT INTO taptime_server.break_intervals(id,organization_id,user_id,time_entry_id,status,start_work_event_id,started_at,started_via)
    VALUES($1,$2,$3,$4,'started',$5,$6,'manual')`,[id,org,employee.user,ids.activeEntryA,start,from]);
  await c.query(`UPDATE taptime_server.break_intervals SET status='stopped',stopped_at=$1,stop_work_event_id=$2,
    stopped_via='manual',row_version=row_version+1 WHERE id=$3`,[to,finish,id]);
  for(const [event,kind] of [[start,'break_started'],[finish,'break_stopped']]){
    await c.query(`INSERT INTO taptime_server.canonical_decisions(work_event_id,organization_id,actor_user_id,subject_type,decision_type,
      time_entry_id,break_interval_id,engine_version,decision_payload) VALUES($1,$2,$3,'break',$4,$5,$6,'test','{}')`,
      [event,org,employee.user,kind,ids.activeEntryA,id]);
  }
  await stop(c);
  await resolve(c,admin,ids.legacyReviewEventA);
  const july='2026-07-01';
  // 8 h am Vortag + 08–11 Uhr minus 30 min Pause.
  expect((await close(c,july)).closed.seconds).toBe(10.5*3600);
  await correct(c,ids.activeEntryA,'2026-07-21T09:15:00Z',reason,1,admin,2,0);
  // 09:15–10:15 minus die restlichen 15 min Pause.
  expect((await read(c,july)).changes).toMatchObject([{deltaSeconds:(0.75-2.5)*3600}]);
  await actor(c,admin,'taptime_time_exporter');
  const result=await c.query("SELECT * FROM taptime_server.read_effective_time_entry_export_v5($1,'2026-06-30T22:00Z','2026-07-31T22:00Z')",[org]);
  expect(Number(result.rows[0].work_duration_seconds)).toBe(8.75*3600);
}));

it('measures a pilot month with D-152 peak volume and checks the sums against the generated intervals',()=>transaction(async c=>{
  const count=Number((await c.query('SELECT taptime_server.maximum_time_entry_export_rows_v1()/2 AS n')).rows[0].n);
  const people=Array.from({length:200},()=>randomUUID());
  await c.query('INSERT INTO taptime_server.users(id) SELECT unnest($1::uuid[])',[people]);
  await c.query(`INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,display_name)
    SELECT gen_random_uuid(),$1,u,'employee','Pilot' FROM unnest($2::uuid[]) u`,[org,people]);
  await c.query(`INSERT INTO taptime_server.time_record_revisions(organization_id,time_record_id,revision_number,
    user_id,target_type,target_customer_id,effective_started_at,effective_stopped_at,base_row_version,
    actor_user_id,actor_membership_id,reason,command_id,request_hash)
    SELECT $1,gen_random_uuid(),1,($2::uuid[])[1+n%cardinality($2::uuid[])],'customer',$3,t,t+interval '30 min',0,
      $4,$5,'Pilot',gen_random_uuid(),repeat('a',64) FROM generate_series(0,$6::int-1) n
    CROSS JOIN LATERAL (SELECT '2026-03-01T04:00Z'::timestamptz+(n/cardinality($2::uuid[]))*interval '4 hours' AS t) stamp`,
    [org,people,ids.customerA,admin.user,admin.member,count]);
  await c.query('ANALYZE taptime_server.time_record_revisions');
  const start=performance.now();
  const result=await close(c);
  const elapsed=performance.now()-start;
  expect(result.closed).toMatchObject({people:people.length,seconds:count*1800});
  expect(result.overlaps).toEqual([]);
  await c.query('RESET ROLE');
  const totals=(await c.query('SELECT seconds_by_person FROM taptime_server.month_closures WHERE organization_id=$1',[org])).rows[0].seconds_by_person;
  people.forEach((id,i)=>expect(totals[id]).toBe(Math.ceil((count-i)/people.length)*1800));
  console.info('T152 pilot',count,'entries',people.length,'people',elapsed.toFixed(1),'ms');
}),60000);

it('keeps the first close precise and excludes earlier overlaps from later months',()=>transaction(async c=>{
  await backfill(c,'2026-02-10T09:00:00Z',null);
  const id=await backfill(c,'2026-02-10T11:00:00Z',null);
  await correct(c,id,'2026-02-10T09:30:00Z',null);
  const preview=await read(c);
  expect(preview.overlaps).toEqual(['Employee A']);
  await actor(c);
  const submit=async(version:string)=>(await c.query('SELECT taptime_server.close_month_v1($1,$2) AS page',[march,version])).rows[0].page;
  expect(await submit('')).toMatchObject({closed:null,eligible:true,overlaps:['Employee A']});
  expect(await submit(preview.overlapVersion)).toMatchObject({closed:{seconds:0},overlaps:[]});
  expect((await read(c,'2026-02-01')).closed.seconds).toBe(7200);
  expect((await read(c,april)).overlaps).toEqual([]);
}));

async function waitForLock(c:PoolClient){
  const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  return async()=>expect.poll(async()=>Number((await pool.query(
    'SELECT cardinality(pg_blocking_pids($1)) AS n',[pid])).rows[0].n),{timeout:2500}).toBeGreaterThan(0);
}
it('serializes a committed edit ahead of a close, then the opposite order and two competing closes',async()=>{
  const first=await pool.connect(),second=await pool.connect();
  try{
    const waiting=await waitForLock(second);
    await first.query('BEGIN');await second.query('BEGIN');
    await backfill(first,inMarch,null);
    const afterEdit=close(second);
    await waiting();await first.query('COMMIT');
    expect((await afterEdit).closed.seconds).toBe(3600);
    await second.query('COMMIT');
    await first.query('BEGIN');await second.query('BEGIN');
    const frozen=await close(first,april);
    const later=backfill(second,inApril,null).catch((error:Error & {code:string})=>error.code);
    await waiting();await first.query('COMMIT');
    expect(await later).toBe('P0153');
    await second.query('ROLLBACK');
    expect(frozen.closed.seconds).toBe(0);
    await first.query('BEGIN');await second.query('BEGIN');
    const winner=await close(first,'2026-05-01');
    const repeat=close(second,'2026-05-01');
    await waiting();await first.query('COMMIT');
    expect((await repeat).closed).toEqual(winner.closed);
    await second.query('COMMIT');
    expect((await pool.query("SELECT FROM taptime_server.month_closures WHERE organization_id=$1 AND month_start='2026-05-01'",[org])).rowCount).toBe(1);
  }finally{await first.query('ROLLBACK');await second.query('ROLLBACK');first.release();second.release();}
});

it('uses the deployed edit statuses and paginates without repeating rows',async()=>{
  const review=new TimeReviewCoordinator(pool,pool,verifier);
  const supplement=new TimeSupplementCoordinator(pool,verifier);
  const voids=new TimeVoidCoordinator(pool,verifier);
  const request={expectedMembershipId:admin.member,month:'2026-05',cursor:null};
  expect(await review.monthClose({accessToken:tokens.adminA,request},true)).toMatchObject({status:'ready',value:{closed:{people:0}}});
  expect(await review.monthClose({accessToken:tokens.employeeA,request},true)).toEqual({status:'authority_rejected'});
  expect(await review.monthClose({accessToken:tokens.adminB,request},false)).toEqual({status:'authority_rejected'});
  const input={expectedMembershipId:admin.member,targetMembershipId:employee.member,commandId:randomUUID(),
    targetType:'customer',targetId:ids.customerA,startedAt:'2026-05-01T08:00:00.000Z',stoppedAt:'2026-05-01T09:00:00.000Z',
    reason:null,comment:null};
  expect(await supplement.execute(tokens.adminA,'backfill',input)).toEqual({status:'reason_required'});
  const value=await supplement.execute(tokens.adminA,'backfill',{...input,reason});
  if(value.status!=='committed')throw new Error(value.status);
  const timeRecordId=value.timeRecordId;
  expect(await voids.void(tokens.adminA,{expectedMembershipId:admin.member,commandId:randomUUID(),timeRecordId,reasonCode:null,reasonText:null}))
    .toEqual({status:'reason_required'});
  expect(await review.correctTimeRecord({accessToken:tokens.adminA,request:{expectedMembershipId:admin.member,commandId:randomUUID(),
    timeRecordId,expectedBaseRowVersion:0,expectedRevisionNumber:1,startedAt:input.startedAt,stoppedAt:'2026-05-01T10:00:00.000Z',reason:null}}))
    .toEqual({status:'reason_required'});
  const db=await pool.connect();
  try {
    await db.query('BEGIN');
    for(let i=0;i<50;i++) await backfill(db,new Date(Date.parse('2026-05-02T00:00Z')+i*3600000).toISOString(),reason);
    await db.query('COMMIT');
  } finally {await db.query('ROLLBACK');db.release();}
  const head=await review.monthClose({accessToken:tokens.adminA,request},false);
  if(head.status!=='ready' || !head.value.nextCursor) throw new Error('Missing first page');
  const tail=await review.monthClose({accessToken:tokens.adminA,request:{...request,cursor:head.value.nextCursor}},false);
  if(tail.status!=='ready')throw new Error('Missing second page');
  expect(tail.value.nextCursor).toBeNull();
  expect(new Set([...head.value.changes,...tail.value.changes].map(row=>row.id)).size).toBe(51);
});

// VORPRUEFUNG T-152 F3
it('F3 zeigt eine während des Sperrwartens neu entstandene Überschneidung vor dem Abschluss',async()=>{
  // Wie im Portal zuerst die letzte Vorschau, dann die getrennte Abschlussanfrage.
  // Juni ist unabhängig von den früheren Abschlüssen. Die Buchungen bleiben für diesen letzten Test stehen.
  const a=await pool.connect(),b=await pool.connect();
  const june='2026-06-01';
  try {
    await a.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await b.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await b.query("SET LOCAL lock_timeout='6s'");
    const waits=await waitForLock(b);
    await backfill(a,'2026-06-10T09:00:00Z',null);
    const id=await backfill(a,'2026-06-10T11:00:00Z',null);
    await correct(a,id,'2026-06-10T09:30:00Z',null);
    const seen=await read(b,june);
    expect(seen).toMatchObject({closed:null,eligible:true,overlaps:[]});
    const closing=close(b,june);
    await waits();
    await a.query('COMMIT');
    const result=await closing;
    expect(result.overlaps).toEqual(['Employee A']);
    // Eine bereits gezeigte Überschneidung darf den Abschluss nicht verhindern.
    // Eine erstmals in der Abschlussantwort genannte Person kam für den Hinweis zu spät.
    expect({seen:seen.overlaps,closed:result.closed,newNames:result.overlaps})
      .toMatchObject({closed:null});
  } finally {
    await a.query('ROLLBACK');await b.query('ROLLBACK');a.release();b.release();
  }
});

it('checks the displayed people even when the edit committed before the close request',async()=>{
  const review=new TimeReviewCoordinator(pool,pool,verifier);
  const request={expectedMembershipId:foreign.member,month:'2026-03',cursor:null};
  const command={accessToken:tokens.adminB,request};
  expect(await review.monthClose(command,false)).toMatchObject({status:'ready',value:{overlaps:[],eligible:true}});
  const c=await pool.connect();
  try {
    await c.query('BEGIN');
    const person={...foreign,user:randomUUID(),member:randomUUID(),role:'employee'};
    await c.query('INSERT INTO taptime_server.users(id) VALUES($1)',[person.user]);
    await c.query("INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,display_name) VALUES($1,$2,$3,'employee','Kim')",
      [person.member,person.org,person.user]);
    await backfill(c,inMarch,reason,foreign,2,end(inMarch),person);
    const later='2026-03-28T10:00:00Z';
    const id=await backfill(c,later,reason,foreign,2,end(later),person);
    await correct(c,id,'2026-03-28T07:30:00Z',reason,1,foreign);
    await c.query('COMMIT');
  } finally {await c.query('ROLLBACK');c.release();}
  const updated=await review.monthClose(command,true);
  expect(updated).toMatchObject({status:'ready',value:{closed:null,eligible:true,overlaps:['Kim']}});
  if(updated.status!=='ready' || !updated.value.overlapVersion) throw new Error('Missing version');
  const confirmed={...command,request:{...request,overlapVersion:updated.value.overlapVersion}};
  const result=await review.monthClose(confirmed,true);
  expect(result).toMatchObject({status:'ready',value:{closed:{people:1,seconds:7200}}});
  expect(await review.monthClose(command,true)).toEqual(result);
});
