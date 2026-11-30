import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {afterAll, beforeAll, expect, it} from 'vitest';
import {ids, resetMigratePrepareAndSeed} from './fixtures.js';

const pool = new Pool({connectionString: process.env.DA3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_da3'});
beforeAll(() => resetMigratePrepareAndSeed(pool, 'work-mode-fixture'));
afterAll(() => pool.end());

it('reads old card starts and inherits only the latest explicit revision in the same organization', async () => {
  const client = await pool.connect();
  const effective = async () => (await client.query(
    'SELECT taptime_server.effective_work_mode_v1($1,$2) AS mode', [ids.organizationA, ids.stoppedEntryA],
  )).rows[0].mode;
  try {
    await client.query('BEGIN');
    expect(await effective()).toBe('onsite');
    const {rows: [base]} = await client.query(
      'SELECT * FROM taptime_server.effective_time_records_v2 WHERE organization_id=$1 AND time_record_id=$2',
      [ids.organizationA, ids.stoppedEntryA],
    );
    for (const [index, mode] of (['online', null, 'onsite', null] as const).entries()) {
      await client.query(`INSERT INTO taptime_server.time_record_revisions
        (organization_id,time_record_id,revision_number,canonical_time_entry_id,user_id,target_type,target_customer_id,
         effective_started_at,effective_stopped_at,base_row_version,actor_user_id,actor_membership_id,reason,
         previous_revision_number,command_id,request_hash,work_mode)
        VALUES ($1,$2,$3,$2,$4,'customer',$5,$6,$7,$8,$9,$10,'Prüfung',nullif($3::bigint-1,0),$11,repeat('a',64),$12)`,
        [ids.organizationA, ids.stoppedEntryA, index+1, ids.employeeA, ids.customerA, base.effective_started_at,
          base.effective_stopped_at, base.base_row_version, ids.adminA, ids.membershipAdminA, randomUUID(), mode]);
      expect(await effective()).toBe(index < 2 ? 'online' : 'onsite');
    }
    expect((await client.query('SELECT taptime_server.effective_work_mode_v1($1,$2) AS mode',
      [ids.organizationB, ids.stoppedEntryA])).rows[0].mode).toBeNull();
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

it('writes a backfill to revision one, corrects only its mode with a reason, and gates the scoped projection',async()=>{
  const c=await pool.connect();
  const start=new Date(); start.setUTCDate(start.getUTCDate()-3);start.setUTCHours(8,0,0,0);
  const stop=new Date(start.getTime()+3_600_000);
  const data={expectedMembershipId:ids.membershipAdminA,targetMembershipId:ids.membershipAdminA,commandId:randomUUID(),
    targetType:'customer',targetId:ids.customerA,startedAt:start.toISOString(),stoppedAt:stop.toISOString(),reason:null,comment:null,workMode:'online'};
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
      set_config('app.membership_id',$3,true),set_config('app.membership_role','administrator',true)`,
      [ids.organizationA,ids.adminA,ids.membershipAdminA]);
    await c.query('SET LOCAL ROLE taptime_time_review_writer');
    const write=async()=>(await c.query('SELECT taptime_server.backfill_time_record_v2($1::jsonb) AS value',[data])).rows[0].value;
    const first=await write();
    expect(first.status).toBe('committed');
    expect(await write()).toMatchObject({timeRecordId:first.timeRecordId,idempotentRetry:true});
    const record=first.timeRecordId;
    const correct=async(reason:string|null,org:string)=>(await c.query(
      "SELECT * FROM taptime_server.correct_time_record_v2($1,$2,$3,$4,repeat('a',64),$5,0,1,$6,$7,$8,'onsite')",
      [org,ids.adminA,ids.membershipAdminA,randomUUID(),record,start,stop,reason])).rows[0];
    expect((await correct(null,ids.organizationA)).result_status).toBe('reason_required');
    expect((await correct('Kartenstart vor Ort',ids.organizationB)).result_status).not.toBe('committed');
    expect((await correct('Arbeitsort berichtigt',ids.organizationA)).result_status).toBe('committed');
    await c.query('RESET ROLE');
    expect((await c.query('SELECT revision_number::int AS n,work_mode AS mode,canonical_time_entry_id AS entry FROM taptime_server.time_record_revisions WHERE time_record_id=$1 ORDER BY n',[record])).rows)
      .toEqual([{n:1,mode:'online',entry:null},{n:2,mode:'onsite',entry:null}]);
    await c.query('SET LOCAL ROLE taptime_mobile_own_time_reader');
    const details=async(version:1|2)=>(await c.query(`SELECT details FROM taptime_server.read_time_record_details_v${version}(ARRAY[$1::uuid])`,[record])).rows[0].details;
    expect(await details(2)).toEqual(await details(1));
    await c.query('RESET ROLE');
    await c.query('UPDATE taptime_server.organizations SET work_mode_enabled=true,row_version=row_version+1 WHERE id=$1',[ids.organizationA]);
    await c.query('SET LOCAL ROLE taptime_mobile_own_time_reader');
    expect(await details(2)).toEqual({...await details(1),workMode:'onsite'});
  } finally {await c.query('ROLLBACK');c.release();}
});
