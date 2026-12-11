import {randomUUID} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import {Pool} from 'pg';
import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {SupabaseAccountInviter} from '@taptime/backend-administration';
import {migrate} from '@taptime/backend-schema';
import {createBackendHttpServer} from '../src/BackendHttpServer.js';
import {OperatorCoordinator} from '../src/OperatorCoordinator.js';
import {createBackendApiDiagnosticLogSink} from '../src/diagnosticLog.js';
import type {BackendApiDependencies} from '../src/types.js';
import {closeServer,listen} from './fixtures.js';

const pool=new Pool({connectionString:process.env.B3_DATABASE_URL??'postgresql://timbartz@127.0.0.1:5432/taptime_b3'});
const issuer='https://synthetic.invalid/auth/v1', actor=randomUUID();
let subject:string;
const email='first@example.invalid', key='synthetic-provider-key', token='synthetic.operator.token';
const log:string[]=[];
const verifier={verify:async (value:string)=>({status:'verified' as const,identity:{issuer,subject:value==='synthetic.member.token'?'tenant-member':actor},
  aal:value==='synthetic.low.token'?'aal1' as const:'aal2' as const})};
let delivery='succeeded';
let reservationAtDispatch: string | undefined;
let currentCommand: string;
const fetchProvider=vi.fn<typeof fetch>(async (url,init)=>{
  const path=new URL(String(url)).pathname;
  if (path.endsWith('/settings')) {
    const {rows}=await pool.query("SELECT action FROM taptime_server.platform_audit_events WHERE command_id=$1 AND action='administrator_invitation_resend_requested'",[currentCommand]);
    reservationAtDispatch=rows[0]?.action;
    return Response.json({disable_signup:delivery!=='account_creation_not_configured',mailer_autoconfirm:false});
  }
  if (path.endsWith('/admin/users/'+subject)) return Response.json({id:subject,email,invited_at:'2026-01-01T10:00:00Z',
    email_confirmed_at:delivery==='invitation_already_accepted'?'2026-01-01T11:00:00Z':null});
  if (path.endsWith('/invite') && init?.method==='POST') {
    expect(JSON.parse(String(init.body))).toEqual({email});
    if (delivery==='succeeded') return Response.json({id:subject,email});
    if (delivery==='invitation_needs_attention') return Response.json({id:randomUUID(),email});
    return Response.json({message:'provider-private-detail '+email}, {status:delivery==='invitation_rate_limited'?429:503});
  }
  throw new Error('Unexpected provider request');
});
const inviter=new SupabaseAccountInviter(issuer,key,'https://portal.invalid/willkommen',d=>log.push(JSON.stringify(d)),fetchProvider,'synthetic-public');
const coordinator=new OperatorCoordinator(pool,verifier,inviter);
const createServer=()=>createBackendHttpServer({operator:coordinator} as unknown as BackendApiDependencies,{onDiagnostic:createBackendApiDiagnosticLogSink({
  output:{write:value=>{log.push(String(value));return true;}}})});
let origin:string;
const path='organizations/administrator-invitation/resend';
const post=async (route:string,body:unknown,bearer=token,accept='application/json')=>{
  const r=await fetch(origin+'/v1/operator/'+route,{method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json',
    'x-forwarded-host':'betreiber.tb-infra.de',accept},body:JSON.stringify(body)});
  return {http:r.status,body:await r.json()};
};
async function organization() {
  subject=randomUUID();
  const c=await pool.connect();
  try {
    await c.query('BEGIN; SET LOCAL ROLE taptime_platform_operator');
    await c.query('SELECT taptime_server.read_operator_session_v1($1,$2)',[issuer,actor]);
    const {rows}=await c.query(`SELECT taptime_server.operator_create_organization_v4($1,'Testbetrieb',$2,$3,$4,true,null,'Testperson') AS result`,
      [randomUUID(),Buffer.alloc(32),issuer,subject]);
    await c.query('COMMIT');
    return rows[0].result.organization_id as string;
  } finally {await c.query('ROLLBACK');c.release();}
}
let server:ReturnType<typeof createServer>;
beforeAll(async()=>{
  await migrate(pool);
  await pool.query('INSERT INTO taptime_server.platform_operators(id,issuer,subject) VALUES($1,$2,$3)',[actor,issuer,actor]);
});
beforeEach(async()=>{
  server=createServer();
  await listen(server);
  origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
});
afterEach(()=>closeServer(server));
afterAll(()=>pool.end());

it.each([
  ['succeeded',200],['invitation_already_accepted',200],['invitation_rate_limited',429],
  ['invitation_needs_attention',503],['invitation_service_unavailable',503],['account_creation_not_configured',503],
] as const)('reserves before contacting Supabase and replays %s without another provider call',async(status,http)=>{
  delivery=status; log.length=0; fetchProvider.mockClear();
  const commandId=randomUUID(),organizationId=await organization(),body={commandId,organizationId};
  currentCommand=commandId; reservationAtDispatch=undefined;
  const expected={http,body:http===200?{status}:{error:{code:status}}};
  const [first,replay]=await Promise.all([post(path,body),post(path,body)]);
  expect(reservationAtDispatch).toBe('administrator_invitation_resend_requested');
  expect(first).toEqual(expected); expect(replay).toEqual(expected);
  const calls=fetchProvider.mock.calls.map(([url])=>new URL(String(url)).pathname);
  expect(calls.filter(p=>p.endsWith('/settings'))).toHaveLength(1);
  expect(calls.filter(p=>p.endsWith('/invite'))).toHaveLength(['account_creation_not_configured','invitation_already_accepted'].includes(status)?0:1);
  expect(await post(path,{...body,commandId:randomUUID()})).toEqual({http:429,body:{error:{code:'invitation_rate_limited'}}});
  expect(await post(path,{...body,organizationId:randomUUID()})).toEqual({http:409,body:{error:{code:'command_id_conflict'}}});
  const audit=(await pool.query('SELECT * FROM taptime_server.platform_audit_events WHERE command_id=$1',[commandId])).rows;
  const receipts=(await pool.query('SELECT * FROM taptime_server.platform_command_receipts WHERE command_id=$1',[commandId])).rows;
  const serialized=JSON.stringify([audit,receipts,first,replay,log]);
  for (const secret of [email,token,subject,key,'provider-private-detail']) expect(serialized).not.toContain(secret);
  if (status!=='account_creation_not_configured') expect(log.map(line=>JSON.parse(line))).toContainEqual(expect.objectContaining({operatorId:actor,correlationId:commandId,organizationId}));
});

it('requires an operator with MFA, exact fields and UUIDs before reserving or calling Supabase',async()=>{
  fetchProvider.mockClear();
  const body={organizationId:await organization(),commandId:randomUUID()};
  expect(await post(path,body,'synthetic.member.token')).toEqual({http:403,body:{error:{code:'forbidden'}}});
  expect(await post(path,body,'synthetic.low.token')).toEqual({http:403,body:{error:{code:'mfa_required'}}});
  for (const invalid of [{...body,email},{...body,membershipId:randomUUID()},{organizationId:body.organizationId},{...body,commandId:'bad'},{...body,organizationId:'bad'}])
    expect(await post(path,invalid)).toEqual({http:400,body:{error:{code:'invalid_request'}}});
  expect(await new OperatorCoordinator(pool,verifier).execute(token,'administrator_resend',body)).toEqual({status:'account_creation_not_configured'});
  expect(fetchProvider).not.toHaveBeenCalled();
  expect((await pool.query('SELECT FROM taptime_server.platform_command_receipts WHERE command_id=$1',[body.commandId])).rowCount).toBe(0);
});

it('negotiates the sign-in field only for v7 and reads the prior shape for v6',async()=>{
  const id=await organization();
  const row=async(version:number)=>{
    const response=await post('overview',{},token,`application/vnd.taptime.operator.v${version}+json`);
    expect(response.http).toBe(200);
    return (response.body as {organizations:{organization_id:string}[]}).organizations.find(org=>org.organization_id===id);
  };
  expect(await row(7)).toEqual({...await row(6),first_administrator_signed_in:false});
  expect(await row(6)).not.toHaveProperty('first_administrator_signed_in');
});

it.each(['unrecognized provider code','thrown provider error'])('retains the cooldown and a safe result for %s',async failure=>{
  const resend=vi.fn(async()=>{
    if(failure==='thrown provider error') throw new Error(email+' '+key);
    return {status:email+' '+key};
  });
  const api=new OperatorCoordinator(pool,verifier,{issuer,resend,invite:vi.fn(),diagnose:vi.fn(),needsAttention:vi.fn()});
  const body={commandId:randomUUID(),organizationId:await organization()};
  const expected={status:failure==='thrown provider error'?'invitation_needs_attention':'invitation_service_unavailable'};
  expect(await api.execute(token,'administrator_resend',body)).toEqual(expected);
  expect(await api.execute(token,'administrator_resend',body)).toEqual(expected);
  expect(await api.execute(token,'administrator_resend',{...body,commandId:randomUUID()})).toEqual({status:'invitation_rate_limited'});
  expect(resend).toHaveBeenCalledTimes(1);
});

it('rechecks authority when a revocation commits with the reservation',async()=>{
  const retired=randomUUID();
  await pool.query('INSERT INTO taptime_server.platform_operators(id,issuer,subject) VALUES($1,$2,$3)',[retired,issuer,retired]);
  const api=new OperatorCoordinator(pool,{verify:async()=>({status:'verified',aal:'aal2',identity:{issuer,subject:retired}})},inviter);
  const body={organizationId:await organization(),commandId:randomUUID()};
  await pool.query(`CREATE FUNCTION taptime_server.t173_test_revoke() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
    BEGIN UPDATE taptime_server.platform_operators SET revoked_at=clock_timestamp() WHERE id=NEW.operator_id; RETURN NULL; END $$`);
  try {
    await pool.query(`CREATE CONSTRAINT TRIGGER t173_test_revoke AFTER INSERT ON taptime_server.platform_audit_events
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.action='administrator_invitation_resend_requested')
      EXECUTE FUNCTION taptime_server.t173_test_revoke()`);
    fetchProvider.mockClear();
    expect(await api.execute(token,'administrator_resend',body)).toEqual({status:'forbidden'});
    expect(fetchProvider).not.toHaveBeenCalled();
  } finally {await pool.query('DROP FUNCTION taptime_server.t173_test_revoke() CASCADE');}
});
