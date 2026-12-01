import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { ids, seedB3, truncateB3 } from './fixtures.js';

const pool = new Pool({connectionString:process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1/taptime_b3'});
const adminMember = '12000000-0000-4000-8000-000000000001';
const privateFn = 'organization_monthly_usage_v1';
let db: PoolClient;
beforeAll(async () => {
  await migrate(pool);
  await truncateB3(pool);
  await seedB3(pool);
});
beforeEach(async () => {
  db = await pool.connect();
  await db.query('BEGIN');
});
afterEach(async () => { await db.query('ROLLBACK'); db.release(); });
afterAll(() => pool.end());

async function usage(asAt: string, created = '2020-01-01T00:00:00Z') {
  return (await db.query('SELECT taptime_server.organization_monthly_usage_v1($1,$2,$3) AS data',
    [ids.organizationA, asAt, created])).rows[0].data;
}
async function revision(user: string, start: string, record = randomUUID(), version = 1) {
  await db.query(`INSERT INTO taptime_server.time_record_revisions(organization_id,time_record_id,revision_number,
    previous_revision_number,user_id,target_type,target_customer_id,effective_started_at,effective_stopped_at,
    base_row_version,actor_user_id,actor_membership_id,reason,command_id,request_hash)
    VALUES($1,$2,$3,$4,$5,'customer',$6,$7::timestamptz,$7::timestamptz+interval '1 hour',0,$8,$9,'Test',gen_random_uuid(),repeat('a',64))`,
    [ids.organizationA,record,version,version === 1 ? null : version-1,user,ids.customerA,start,ids.adminA,adminMember]);
  return record;
}
const monthly = (months: string[], counts: number[], average: number|null) =>
  ({months:months.map((month,i)=>({month,people:counts[i]})),average});

it('counts distinct people with effective starts, including running, backfilled and revoked members',async()=>{
  // The seed contains two running July entries in A, and one in B.
  await revision(ids.employeeA,'2026-07-14T08:00:00Z');
  const moved = await revision(ids.adminA,'2026-06-30T21:59:59Z');
  await revision(ids.adminA,'2026-06-30T22:00:00Z',moved,2);
  const voidedUser = randomUUID();
  await db.query('INSERT INTO taptime_server.users(id) VALUES($1)',[voidedUser]);
  await db.query(`INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,created_by_user_id)
    VALUES(gen_random_uuid(),$1,$2,'employee',$3)`,[ids.organizationA,voidedUser,ids.adminA]);
  const voided = await revision(voidedUser,'2026-05-01T08:00:00Z');
  await setContext(ids.organizationA,ids.adminA,adminMember,'administrator');
  await db.query('SET LOCAL ROLE taptime_time_review_writer');
  const cancellation = await db.query('SELECT taptime_server.void_time_record_v1($1) AS result',[
    {expectedMembershipId:adminMember,commandId:randomUUID(),timeRecordId:voided,reasonCode:'duplicate',reasonText:null},
  ]);
  expect(cancellation.rows[0].result.status).toBe('committed');
  await db.query('RESET ROLE');
  await db.query("UPDATE taptime_server.memberships SET role='standortleitung',row_version=row_version+1 WHERE user_id=$1",[ids.employeeA2]);
  await db.query('UPDATE taptime_server.memberships SET revoked_at=now(),row_version=row_version+1 WHERE user_id=$1',[ids.employeeA2]);
  expect(await usage('2026-08-15Z')).toEqual(monthly(['2026-08','2026-07','2026-06','2026-05'],[0,3,0,0],1));
});
it.each([
  ['2026-05-01T12:00Z','2026-02-28T22:59:59Z','2026-02-28T23:00:00Z','2026-03-31T21:59:59Z','2026-03-31T22:00:00Z',['2026-05','2026-04','2026-03','2026-02']],
  ['2026-12-01T12:00Z','2026-09-30T21:59:59Z','2026-09-30T22:00:00Z','2026-10-31T22:59:59Z','2026-10-31T23:00:00Z',['2026-12','2026-11','2026-10','2026-09']],
] as const)('uses half-open Berlin months across the clock change at %s',async(at,before,start,last,next,months)=>{
  await revision(ids.employeeA,before);
  await revision(ids.employeeA,start);
  await revision(ids.adminA,last);
  await revision(ids.employeeA2,next);
  expect(await usage(at)).toEqual(monthly([...months],[0,1,2,1],1.3));
});
it('shows the average only after three complete Berlin months, including the exact founding boundary',async()=>{
  await revision(ids.adminA,'2026-12-01T08:00Z');
  expect((await usage('2026-12-05Z','2026-08-31T22:00:00Z')).average).toBe(0);
  expect((await usage('2026-12-05Z','2026-08-31T22:00:01Z')).average).toBeNull();
});
async function setContext(org: string, user: string, membership: string, role: string) {
  await db.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
    set_config('app.membership_id',$3,true),set_config('app.membership_role',$4,true)`,[org,user,membership,role]);
  await db.query('SET LOCAL ROLE taptime_membership_manager');
}
const readPackage = async () => (await db.query('SELECT taptime_server.read_organization_package_v2() AS value')).rows[0].value;
it('binds the customer aggregate to the live organization administrator',async()=>{
  await setContext(ids.organizationA,ids.adminA,adminMember,'administrator');
  const own = await readPackage();
  expect(Object.keys(own).sort()).toEqual(['activeAccessCount','monthlyUsage','packageSize']);
  await db.query('RESET ROLE');
  const expected = await db.query(`SELECT taptime_server.organization_monthly_usage_v1(id,now(),created_at) AS value
    FROM taptime_server.organizations WHERE id=$1`,[ids.organizationA]);
  expect(own.monthlyUsage).toEqual(expected.rows[0].value);
  await setContext(ids.organizationB,ids.adminA,adminMember,'administrator');
  expect(await readPackage()).toBeNull();
  await setContext(ids.organizationA,ids.employeeA,'12000000-0000-4000-8000-000000000002','employee');
  expect(await readPackage()).toBeNull();
  await db.query('RESET ROLE');
  await db.query("UPDATE taptime_server.memberships SET role='standortleitung',row_version=row_version+1 WHERE user_id=$1",[ids.employeeA]);
  await setContext(ids.organizationA,ids.employeeA,'12000000-0000-4000-8000-000000000002','standortleitung');
  expect(await readPackage()).toBeNull();
});
const operatorOwner = 'taptime_platform_operator_owner';
const managementOwner = 'taptime_membership_management_function_owner';
it('limits EXECUTE on every new function to its designated caller and owner',async()=>{
  for (const [signature,owner,caller] of [
    [privateFn+'(uuid,timestamptz,timestamptz)',managementOwner,operatorOwner],
    ['read_organization_package_v2()',managementOwner,'taptime_membership_manager'],
    ['read_operator_overview_v5()',operatorOwner,'taptime_platform_operator'],
  ] as const) {
    const definition = await db.query(`SELECT proowner::regrole::text AS owner,prosecdef,proconfig
      FROM pg_proc WHERE oid=$1::regprocedure`,['taptime_server.'+signature]);
    expect(definition.rows).toEqual([{owner,prosecdef:true,proconfig:['search_path=pg_catalog']}]);
    const direct = (await db.query(`SELECT pg_get_userbyid(a.grantee) AS role FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid=$1::regprocedure AND a.privilege_type='EXECUTE' ORDER BY 1`,['taptime_server.'+signature])).rows;
    expect(direct.map(row=>row.role)).toEqual([owner,caller].sort());
  }
});

it('reads the audited overview for all organizations within eight seconds at pilot size',async()=>{
  const org = randomUUID(), customer = randomUUID(), operator = randomUUID();
  await db.query("INSERT INTO taptime_server.organizations(id,name,created_at) VALUES($1,'Lastprobe',now()-interval '1 year')",[org]);
  await db.query("INSERT INTO taptime_server.customers(id,organization_id,display_name,active,activated_at) VALUES($1,$2,'Test',true,now())",[customer,org]);
  const people = Array.from({length:200},()=>randomUUID());
  await db.query('INSERT INTO taptime_server.users(id) SELECT unnest($1::uuid[])',[people]);
  await db.query(`INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,created_at)
    SELECT gen_random_uuid(),$1,u,'employee',now()-interval '1 year' FROM unnest($2::uuid[]) u`,[org,people]);
  await db.query(`INSERT INTO taptime_server.time_record_revisions(organization_id,time_record_id,revision_number,
    user_id,target_type,target_customer_id,effective_started_at,effective_stopped_at,base_row_version,
    actor_user_id,actor_membership_id,reason,command_id,request_hash)
    SELECT $1,gen_random_uuid(),1,m.user_id,'customer',$2,dt,dt+interval '1 minute',0,
      m.user_id,m.id,'Lastprobe',gen_random_uuid(),repeat('a',64)
    FROM taptime_server.memberships m CROSS JOIN generate_series(0,3) months CROSS JOIN generate_series(0,24) slot
    CROSS JOIN LATERAL (SELECT (date_trunc('month',now() AT TIME ZONE 'Europe/Berlin')-months*interval '1 month'
      +slot*interval '2 minutes') AT TIME ZONE 'Europe/Berlin' AS dt) stamp WHERE m.organization_id=$1`,[org,customer]);
  await db.query('ANALYZE taptime_server.time_record_revisions; ANALYZE taptime_server.memberships');
  await db.query("INSERT INTO taptime_server.platform_operators(id,issuer,subject) VALUES($1,'test','t156')",[operator]);
  await db.query("SET LOCAL ROLE taptime_platform_operator; SET LOCAL statement_timeout='8s'");
  await db.query("SELECT taptime_server.read_operator_session_v1('test','t156')");
  const start = performance.now();
  const result = (await db.query('SELECT taptime_server.read_operator_overview_v5() AS value')).rows[0].value;
  const elapsed = performance.now()-start;
  const row = result.organizations.find((item:{organization_id:string})=>item.organization_id===org);
  expect(row.monthly_usage.months.map((month:{people:number})=>month.people)).toEqual(Array(4).fill(people.length));
  expect(row.monthly_usage.average).toBe(people.length);
  expect(result.organizations.map((item:{organization_id:string})=>item.organization_id).sort()).toEqual(
    [org,ids.organizationA,ids.organizationB].sort());
  console.info(`T156 operator overview: ${elapsed.toFixed(1)} ms (${people.length} people, 20,000 records, 4 months)`);
});

it('refuses customer reads without the membership role and operator reads without a resolved operator',async()=>{
  await setContext(ids.organizationA,ids.adminA,adminMember,'administrator');
  await db.query('RESET ROLE');
  expect(await readPackage()).toBeNull();
  await db.query('SET LOCAL ROLE taptime_platform_operator');
  await expect(db.query('SELECT taptime_server.read_operator_overview_v5()')).rejects.toMatchObject({code:'42501'});
});

it('counts the new Berlin month during its first hour, including both ends of the four-month window', async () => {
  await revision(ids.adminA, '2026-02-28T22:59:59Z');
  await revision(ids.employeeA, '2026-02-28T23:00:00Z');
  await revision(ids.adminA, '2026-05-31T21:59:59Z');
  await revision(ids.employeeA2, '2026-05-31T22:00:00Z');
  await revision(ids.adminA, '2026-06-30T21:59:59Z');
  await revision(ids.employeeA, '2026-06-30T22:00:00Z');
  expect(await usage('2026-05-31T22:30:00Z')).toEqual(
    monthly(['2026-06', '2026-05', '2026-04', '2026-03'], [2, 1, 0, 1], 0.7),
  );
});

it('uses each organization’s own founding date for the average in the operator overview', async () => {
  const old = randomUUID(), young = randomUUID();
  await db.query(`INSERT INTO taptime_server.organizations(id,name,created_at)
    VALUES ($1,'Older fixture',now() - interval '1 year'), ($2,'Younger fixture',now())`, [old, young]);
  await db.query("INSERT INTO taptime_server.platform_operators(issuer,subject) VALUES ('test','t146')");
  await db.query('SET LOCAL ROLE taptime_platform_operator');
  await db.query("SELECT taptime_server.read_operator_session_v1('test','t146')");
  const { rows } = await db.query(`SELECT item->>'organization_id' AS id, item->'monthly_usage' AS usage
    FROM jsonb_array_elements(taptime_server.read_operator_overview_v5()->'organizations') item`);
  expect(rows).toEqual(expect.arrayContaining([
    { id: old, usage: expect.objectContaining({ average: 0 }) },
    { id: young, usage: expect.objectContaining({ average: null }) },
  ]));
});
