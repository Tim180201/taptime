import {randomUUID} from 'node:crypto';
import {Pool, type PoolClient} from 'pg';
import {beforeAll,afterAll,it,expect} from 'vitest';
import {migrate} from '../src/index.js';

const pool = new Pool({connectionString:process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_b3'});
const issuer = 'https://t173.invalid/auth/v1';
const operator = randomUUID();
const otherOperator = randomUUID();
const reserveFn = 'operator_reserve_administrator_invitation_resend_v1';
const finishFn = 'operator_administrator_invitation_resend_result_v1';
const requested = 'administrator_invitation_resend_requested';

beforeAll(async () => {
  await migrate(pool);
  await pool.query('INSERT INTO taptime_server.platform_operators(id,issuer,subject) VALUES($1::uuid,$3,$1::uuid::text),($2::uuid,$3,$2::uuid::text)',
    [operator,otherOperator,issuer]);
});
afterAll(()=>pool.end());

async function asOperator<T>(work:(c:PoolClient)=>Promise<T>, who=operator) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN; SET LOCAL ROLE taptime_platform_operator');
    await c.query('SELECT taptime_server.read_operator_session_v1($1,$2)',[issuer,who]);
    const result = await work(c);
    await c.query('COMMIT');
    return result;
  } finally { await c.query('ROLLBACK'); c.release(); }
}
async function createOrg() {
  const subject = randomUUID();
  const result = await asOperator(async c=>(await c.query(`SELECT taptime_server.operator_create_organization_v4(
    $1,'Testbetrieb',$2,$3,$4,true,null,'Erster Admin') AS r`,[randomUUID(),Buffer.alloc(32),issuer,subject])).rows[0].r);
  const org:string = result.organization_id;
  const {id,user_id:user} = (await pool.query('SELECT id,user_id FROM taptime_server.memberships WHERE organization_id=$1',[org])).rows[0];
  return {org,subject,member:id as string,user:user as string};
}
const reserve = (org:string|null, cmd:string|null=randomUUID(), provider:string|null=issuer, who=operator) => asOperator(async c=>
  (await c.query(`SELECT taptime_server.${reserveFn}($1,$2,$3) r`,[cmd,org,provider])).rows[0].r,who);
const finish = (cmd:string, status:string|null, who=operator) => asOperator(async c=>
  (await c.query(`SELECT taptime_server.${finishFn}($1,$2) r`,[cmd,status])).rows[0].r,who);
async function addMember(org:string, role:string, creator?:string, createdWithOrg?:string) {
  const user=randomUUID(), member=randomUUID();
  await pool.query('INSERT INTO taptime_server.users(id) VALUES($1)',[user]);
  await pool.query(`INSERT INTO taptime_server.memberships(id,organization_id,user_id,role,created_by_user_id,created_at)
    VALUES($1,$2,$3,$4,$5,coalesce((SELECT created_at FROM taptime_server.organizations WHERE id=$6),now()))`,
    [member,org,user,role,creator??user,createdWithOrg??null]);
  await pool.query('INSERT INTO taptime_server.identity_bindings(id,user_id,issuer,subject) VALUES(gen_random_uuid(),$1,$2,$3)',[user,issuer,randomUUID()]);
  return {member,user};
}

it('limits EXECUTE on every new definer to its owner and the operator, and requires a resolved operator',async()=>{
  const privileges=await pool.query(`SELECT column_name,
    has_column_privilege('taptime_platform_operator_owner','taptime_server.membership_sign_ins',column_name,'SELECT') AS owner_read,
    has_column_privilege('taptime_platform_operator','taptime_server.membership_sign_ins',column_name,'SELECT') AS operator_read
    FROM information_schema.columns WHERE table_schema='taptime_server' AND table_name='membership_sign_ins'`);
  expect(privileges.rows.length).toBeGreaterThan(0);
  for (const row of privileges.rows) {
    expect(row.operator_read).toBe(false);
    expect(row.owner_read).toBe(['organization_id','membership_id'].includes(row.column_name));
  }
  for (const [fn,args] of [[reserveFn,'uuid,uuid,text'],[finishFn,'uuid,text'],['read_operator_overview_v6','']] as const) {
    const {rows} = await pool.query(`SELECT p.prosecdef,p.proconfig,pg_get_userbyid(p.proowner) owner,
      ARRAY(SELECT pg_get_userbyid(a.grantee)::text FROM aclexplode(p.proacl) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) allowed
      FROM pg_proc p WHERE oid=$1::regprocedure`,[`taptime_server.${fn}(${args})`]);
    expect(rows).toEqual([{prosecdef:true,proconfig:['search_path=pg_catalog'],owner:'taptime_platform_operator_owner',
      allowed:['taptime_platform_operator','taptime_platform_operator_owner']}]);
    const sql = `SELECT taptime_server.${fn}(${args ? args.split(',').map(t=>'null::'+t).join(',') : ''})`;
    const roles = (await pool.query("SELECT rolname FROM pg_roles WHERE rolname LIKE 'taptime_%' AND NOT rolcanlogin AND NOT rolsuper AND rolname<>'taptime_platform_operator_owner'")).rows;
    for (const {rolname} of roles) {
      const c=await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SET LOCAL ROLE "${rolname}"`);
        await expect(c.query(sql),rolname).rejects.toMatchObject({code:'42501'});
      } finally { await c.query('ROLLBACK'); c.release(); }
    }
  }
});

it('rejects invalid reservation arguments and snapshots which cannot observe a concurrent reservation',async()=>{
  const {org}=await createOrg();
  for (const [id,cmd,idp] of [[null,randomUUID(),issuer],[org,null,issuer],[org,randomUUID(),null],[org,randomUUID(),'  ']] as const)
    expect(await reserve(id,cmd,idp)).toEqual({status:'invalid_request'});
  const c=await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL ROLE taptime_platform_operator');
    await c.query('SELECT taptime_server.read_operator_session_v1($1,$2)',[issuer,operator]);
    expect((await c.query(`SELECT taptime_server.${reserveFn}($1,$2,$3) r`,[randomUUID(),org,issuer])).rows[0].r).toEqual({status:'invalid_request'});
  } finally {await c.query('ROLLBACK');c.release();}
});

it('selects only the active self-created administrator of this organization with exactly one active issuer binding',async()=>{
  const {org,subject,user}=await createOrg();
  await addMember(org,'administrator',user);
  await addMember(org,'employee');
  await createOrg();
  const cmd=randomUUID();
  await asOperator(async c=>{
    const acquire=async()=>(await c.query(`SELECT taptime_server.${reserveFn}($1,$2,$3) r`,[cmd,org,issuer])).rows[0].r;
    const dispatch=async()=>(await c.query("SELECT current_setting('app.administrator_resend_subject') AS subject")).rows[0].subject;
    const reservation=await acquire();
    expect(reservation).toEqual({status:'reserved',organization_id:org});
    expect(await dispatch()).toBe(subject);
    expect(await acquire()).toEqual(reservation);
    expect(await dispatch()).toBe('');
  });
  await pool.query('UPDATE taptime_server.memberships SET revoked_at=clock_timestamp(),row_version=row_version+1 WHERE organization_id=$1 AND user_id=$2',[org,user]);
  expect(await reserve(org)).toEqual({status:'invitation_needs_attention'});
  const fresh=await createOrg();
  expect(await reserve(fresh.org,randomUUID(),'other-issuer')).toEqual({status:'invitation_needs_attention'});
  await pool.query('UPDATE taptime_server.identity_bindings SET revoked_at=clock_timestamp() WHERE user_id=$1',[fresh.user]);
  expect(await reserve(fresh.org)).toEqual({status:'invitation_needs_attention'});
  await pool.query('DELETE FROM taptime_server.identity_bindings WHERE user_id=$1',[fresh.user]);
  expect(await reserve(fresh.org)).toEqual({status:'invitation_needs_attention'});
  const ambiguous=await createOrg();
  const second=await addMember(ambiguous.org,'administrator');
  expect(await reserve(ambiguous.org)).toEqual({status:'invitation_needs_attention'});
  await pool.query('DELETE FROM taptime_server.identity_bindings WHERE user_id=$1',[second.user]);
  expect(await reserve(ambiguous.org)).toEqual({status:'invitation_needs_attention'});
  const multiple=await createOrg();
  await pool.query('INSERT INTO taptime_server.identity_bindings(id,user_id,issuer,subject) VALUES(gen_random_uuid(),$1,$2,$3)',[multiple.user,issuer,randomUUID()]);
  expect(await reserve(multiple.org)).toEqual({status:'invitation_needs_attention'});
  const malformed=await createOrg();
  await pool.query('UPDATE taptime_server.identity_bindings SET subject=$1 WHERE user_id=$2',['invalid@example.invalid',malformed.user]);
  expect(await reserve(malformed.org)).toEqual({status:'invitation_needs_attention'});
});

it('persists audited reservations, scopes the window per organization and serializes simultaneous commands',async()=>{
  const {org}=await createOrg(), other=await createOrg();
  await pool.query(`INSERT INTO taptime_server.platform_audit_events(operator_id,operator_principal,organization_id,command_id,action,created_at)
    VALUES($1,'operator',$2,gen_random_uuid(),$3,clock_timestamp()-interval '10 minutes')`,[operator,org,requested]);
  const ids=[randomUUID(),randomUUID()];
  const pair=await Promise.all(ids.map(cmd=>reserve(org,cmd)));
  expect(pair.map(r=>r.status).sort()).toEqual(['invitation_rate_limited','reserved']);
  const otherCommand=randomUUID();
  expect((await reserve(other.org,otherCommand)).status).toBe('reserved');
  expect(await finish(otherCommand,'succeeded')).toEqual({status:'succeeded'});
  const creation=(await pool.query("SELECT command_id FROM taptime_server.platform_audit_events WHERE organization_id=$1 AND action='organization_created'",[org])).rows[0].command_id;
  expect(await finish(creation,'succeeded')).toEqual({status:'command_id_conflict'});
  const winner=ids[pair.findIndex(r=>r.status==='reserved')]!;
  const limited=ids[pair.findIndex(r=>r.status==='invitation_rate_limited')]!;
  expect((await pool.query('SELECT command_id,operator_id,organization_id,operator_principal,action,reason FROM taptime_server.platform_audit_events WHERE command_id=ANY($1)',[ids])).rows)
    .toEqual([{command_id:winner,operator_id:operator,organization_id:org,operator_principal:'operator',action:requested,reason:null}]);
  expect((await pool.query('SELECT result FROM taptime_server.platform_command_receipts WHERE command_id=$1',[winner])).rows)
    .toEqual([{result:{status:'reserved',organization_id:org}}]);
  expect(await finish(winner,null)).toEqual({status:'invitation_needs_attention'});
  for (const cmd of [winner,limited]) {
    expect(await reserve(other.org,cmd)).toEqual({status:'command_id_conflict'});
    expect(await reserve(org,cmd,'different')).toEqual({status:'command_id_conflict'});
    expect(await reserve(org,cmd,issuer,otherOperator)).toEqual({status:'command_id_conflict'});
  }
  expect(await finish(winner,'succeeded',otherOperator)).toEqual({status:'command_id_conflict'});
  expect(await finish(limited,'succeeded')).toEqual({status:'command_id_conflict'});
  expect(await finish(winner,'invalid@example.invalid')).toEqual({status:'invalid_request'});
  expect(await finish(winner,'invitation_service_unavailable')).toEqual({status:'invitation_service_unavailable'});
  expect(await finish(winner,'succeeded')).toEqual({status:'invitation_service_unavailable'});
  expect(await finish(winner,null)).toEqual({status:'invitation_service_unavailable'});
  expect(await reserve(org,winner)).toEqual({status:'reserved',organization_id:org});
});

it('adds only the founding administrator sign-in to the new overview, including after a role change and revocation',async()=>{
  const first=await createOrg(), other=await createOrg();
  const additional=await addMember(first.org,'administrator',first.user,first.org);
  const employee=await addMember(first.org,'employee');
  const simultaneous=await addMember(other.org,'administrator',undefined,first.org);
  const mark = (org:string, member:string)=>pool.query('INSERT INTO taptime_server.membership_sign_ins VALUES($1,$2,now(),now())',[org,member]);
  await mark(first.org,additional.member); await mark(other.org,other.member); await mark(other.org,simultaneous.member); await mark(first.org,employee.member);
  const rows = (version:number)=>asOperator(async c=>(await c.query(`SELECT item FROM jsonb_array_elements(taptime_server.read_operator_overview_v${version}()->'organizations') item WHERE item->>'organization_id'=$1`,[first.org])).rows[0].item);
  expect(await rows(6)).toEqual({...await rows(5),first_administrator_signed_in:false});
  await mark(first.org,first.member);
  expect((await rows(6)).first_administrator_signed_in).toBe(true);
  // A second administrator can demote the founder through the production capability.
  const manager=await pool.connect(), change=randomUUID();
  try {
    await manager.query('BEGIN; SET LOCAL ROLE taptime_membership_manager');
    await manager.query(`SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),
      set_config('app.membership_id',$3,true),set_config('app.membership_role','administrator',true),set_config('app.correlation_id',$4,true)`,
      [first.org,additional.user,additional.member,change]);
    expect((await manager.query("SELECT result_status FROM taptime_server.manage_membership_v1($1,$2,1,'change_role','employee')",[change,first.member])).rows)
      .toEqual([{result_status:'succeeded'}]);
    await manager.query('COMMIT');
  } finally {await manager.query('ROLLBACK');manager.release();}
  expect((await rows(6)).first_administrator_signed_in).toBe(true);
  expect(await reserve(first.org)).toEqual({status:'invitation_needs_attention'});
  await addMember(first.org,'administrator');
  expect(await reserve(first.org)).toEqual({status:'invitation_needs_attention'});
  await pool.query('UPDATE taptime_server.memberships SET revoked_at=clock_timestamp(),row_version=row_version+1 WHERE id=$1',[first.member]);
  expect((await rows(6)).first_administrator_signed_in).toBe(true);
});

it.each(['same organization','same command'])('waits for an uncommitted reservation with the %s',async overlap=>{
  const first=await createOrg(), other=await createOrg(), command=randomUUID();
  const holder=await pool.connect();
  let pending:Promise<{status:string}>|undefined;
  try {
    await holder.query('BEGIN; SET LOCAL ROLE taptime_platform_operator');
    await holder.query('SELECT taptime_server.read_operator_session_v1($1,$2)',[issuer,operator]);
    const sql=`SELECT taptime_server.${reserveFn}($1,$2,$3) r`;
    expect((await holder.query(sql,[command,first.org,issuer])).rows[0].r.status).toBe('reserved');
    const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    let done=false;
    pending=reserve(overlap==='same command'?other.org:first.org,overlap==='same command'?command:randomUUID()).finally(()=>{done=true;});
    for (let i=0;i<100 && !done;i++) {
      if ((await pool.query('SELECT FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount) break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    await holder.query('COMMIT');
    expect(await pending).toEqual({status:overlap==='same command'?'command_id_conflict':'invitation_rate_limited'});
  } finally {await holder.query('ROLLBACK');holder.release();await pending?.catch(()=>{});}
});
