import {randomUUID} from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { migrate } from '../../backend-schema/src/index.js';
import { ids, seedB3, truncateB3 } from '../../backend-schema/tests/fixtures.js';
import { OperatorCoordinator } from '../src/OperatorCoordinator.js';
import { createBackendHttpServer, requestRateLimitScope } from '../src/BackendHttpServer.js';
import { createBackendApiRuntime, type BackendApiRuntimeConfiguration } from '../src/runtime.js';
import type { BackendApiDependencies } from '../src/types.js';
import { closeServer, listen } from './fixtures.js';
import { EmployeeMembershipEnrollmentCoordinator } from '../../backend-administration/src/EmployeeMembershipEnrollmentCoordinator.js';
import type { SupabaseAccountInviter } from '../../backend-administration/src/SupabaseAccountInviter.js';
import { MembershipId } from '@taptime/core';

const pool = new Pool({connectionString:process.env.B3_DATABASE_URL ?? 'postgresql://timbartz@127.0.0.1:5432/taptime_b3'});
const issuer='https://synthetic.invalid/auth';
const operator='90000000-0000-4000-8000-000000000001';
const verifier={verify:vi.fn(async (token:string) => ({status:'verified' as const,
  identity:{issuer,subject:token==='member'?'employee-a':'operator'},aal:token==='low'?'aal1' as const:'aal2' as const}))};
beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS taptime_server CASCADE; DROP TABLE IF EXISTS public.taptime_server_schema_migrations');
  await migrate(pool);
});
beforeEach(async () => {
  await truncateB3(pool); await pool.query('TRUNCATE taptime_server.platform_operators CASCADE'); await seedB3(pool);
  await pool.query('INSERT INTO taptime_server.platform_operators(id,issuer,subject) VALUES($1,$2,\'operator\')',[operator,issuer]);
});
afterAll(() => pool.end());
it('requires MFA for every action and active operator authority even for session', async () => {
  const coordinator=new OperatorCoordinator(pool,verifier);
  expect(await coordinator.execute('low','session',{})).toEqual({status:'mfa_required',aal:'aal1'});
  for (const action of ['overview','create','status','audit','health'] as const) {
    expect(await coordinator.execute('low',action,{})).toEqual({status:'mfa_required'});
    expect(await coordinator.execute('member',action,{})).toEqual({status:'forbidden'});
  }
  expect(await coordinator.execute('high','session',{})).toEqual({status:'active',aal:'aal2'});
  await pool.query('UPDATE taptime_server.platform_operators SET revoked_at=now() WHERE id=$1',[operator]);
  expect(await coordinator.execute('high','session',{})).toEqual({status:'forbidden'});
});
it('rolls back provider failures and uses an idempotent command before sending mail', async () => {
  const invite=vi.fn().mockResolvedValue({status:'invitation_delivery_failed'});
  const inviter={issuer,invite,diagnose:vi.fn(),needsAttention:vi.fn()};
  const coordinator=new OperatorCoordinator(pool,verifier,inviter);
  const request={commandId:'93000000-0000-4000-8000-000000000001',name:'Neuer Betrieb',email:'admin@example.invalid'};
  expect(await coordinator.execute('high','create',request)).toEqual({status:'invitation_delivery_failed'});
  expect((await pool.query('SELECT count(*)::int count FROM taptime_server.organizations')).rows[0].count).toBe(2);
  invite.mockResolvedValue({status:'invited',subject:'new-admin'});
  const result=await coordinator.execute('high','create',request);
  expect(result.status).toBe('succeeded');
  expect(await coordinator.execute('high','create',request)).toEqual(result);
  expect(invite).toHaveBeenCalledTimes(2);
  invite.mockResolvedValue({status:'existing',subject:'employee-a',wasInvited:true});
  expect(await coordinator.execute('high','create',{...request,commandId:'93000000-0000-4000-8000-000000000002'}))
    .toEqual({status:'email_unavailable'});
});
it('has a separate 30/min budget and returns 404 for other forwarded hosts', async () => {
  expect(requestRateLimitScope('/v1/operator/overview')).toBe('operator_api');
  const execute=vi.fn().mockResolvedValue({status:'active',aal:'aal2'});
  const server=createBackendHttpServer({operator:{execute}} as unknown as BackendApiDependencies);
  await listen(server); const address=server.address();
  if (!address || typeof address==='string') throw new Error('No address');
  try {
    for (const host of ['portal.taptura.de','api.taptura.de','betreiber.tb-infra.de.evil','']) {
      const response=await fetch(`http://127.0.0.1:${address.port}/v1/operator/session`,{headers:{'x-forwarded-host':host,authorization:'Bearer a.b.c'}});
      expect(response.status).toBe(404); await response.text();
    }
    expect(execute).not.toHaveBeenCalled();
    const response=await fetch(`http://127.0.0.1:${address.port}/v1/operator/session`,{headers:{'x-forwarded-host':'betreiber.tb-infra.de',authorization:'Bearer a.b.c'}});
    expect(response.status).toBe(200); await response.text();
  } finally {await closeServer(server);}
});
it('starts without operator credentials and rejects a reused tenant login', async () => {
  const fields=['session','readModel','lifecycle','administration','employeeInvitation','employeeEnrollment','reassignment',
    'offlineLease','offlineEvent','offlineReconciliation','timeEntryExport','timeReviewRead','timeReviewWrite'];
  const config={...Object.fromEntries(fields.map(f => [`${f}DatabaseUrl`,`postgresql://${f}@127.0.0.1:55468/taptime_t068a`])),
    supabaseIssuer:'https://example.supabase.co/auth/v1'} as unknown as BackendApiRuntimeConfiguration;
  expect(() => createBackendApiRuntime({...config,operatorDatabaseUrl:config.sessionDatabaseUrl})).toThrow(/distinct|separate|different/i);
  const runtime=createBackendApiRuntime(config); await listen(runtime.server);
  const address=runtime.server.address(); if (!address || typeof address==='string') throw new Error('No address');
  try {
    const response=await fetch(`http://127.0.0.1:${address.port}/v1/operator/session`,{headers:{'x-forwarded-host':'betreiber.tb-infra.de'}});
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({error:{code:'operator_not_configured'}});
  } finally {await runtime.close();}
});

it('serializes concurrent operator and 026 invitations for the same normalized email', async () => {
  const arrived = gate();
  const release = gate();
  const subject = '94000000-0000-4000-8000-000000000001';
  const operatorInviter = { issuer, diagnose: vi.fn(), needsAttention: vi.fn(), invite: vi.fn(async () => {
    arrived.resolve(); await release.promise;
    return { status: 'invited' as const, subject };
  }) };
  const memberInviter = { issuer, diagnose: vi.fn(), needsAttention: vi.fn(),
    invite: vi.fn(async () => ({ status: 'existing' as const, subject,wasInvited:true })) };
  const memberVerifier = { verify: async () => ({ status: 'verified' as const, identity: { issuer, subject: 'admin-a' } }) };
  const operatorCoordinator = new OperatorCoordinator(pool, verifier, operatorInviter);
  const memberCoordinator = new EmployeeMembershipEnrollmentCoordinator(pool, pool, memberVerifier,
    memberInviter as unknown as SupabaseAccountInviter);
  const creating = operatorCoordinator.execute('high', 'create', {
    commandId: '94000000-0000-4000-8000-000000000002', name: 'Concurrent', email: ' SAME@Example.invalid ',
  });
  await arrived.promise;
  const inviting = memberCoordinator.createAccountInvitation({ accessToken: 'admin',
    expectedMembershipId: MembershipId('12000000-0000-4000-8000-000000000001'),
    commandId: '94000000-0000-4000-8000-000000000003', displayName: 'Same person',
    email: 'same@example.invalid', locationId: null });
  try {
    await vi.waitFor(async () => {
      const waiting = await pool.query(`SELECT FROM pg_stat_activity WHERE datname=current_database()
        AND pid<>pg_backend_pid() AND query LIKE '%employee_account_invitation_v2(%' AND wait_event_type='Lock'`);
      expect(waiting.rowCount! > 0 || memberInviter.invite.mock.calls.length > 0).toBe(true);
    });
    expect(memberInviter.invite).not.toHaveBeenCalled();
  } finally { release.resolve(); await Promise.allSettled([creating, inviting]); }
  expect((await creating).status).toBe('succeeded');
  expect(await inviting).toEqual({ status: 'email_unavailable' });
  expect(operatorInviter.needsAttention).not.toHaveBeenCalled();
});

function gate(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>(complete => { resolve = complete; });
  return { promise, resolve };
}

it('reports ambiguous invitations', async () => {
  const invite = vi.fn().mockResolvedValue({ status: 'invitation_needs_attention' });
  const needsAttention = vi.fn();
  const coordinator = new OperatorCoordinator(pool, verifier, { issuer, invite, needsAttention, diagnose:vi.fn() });
  const request = { commandId: '95000000-0000-4000-8000-000000000001', name: 'Rejected', email: 'repair@example.invalid' };
  expect(await coordinator.execute('high', 'create', request)).toEqual({ status: 'invitation_needs_attention' });
  expect(needsAttention).toHaveBeenCalledWith(request.email,
    expect.objectContaining({ correlationId: request.commandId, operatorId: operator }));
});
it('reports external success without a local completion', async () => {
  const invite = vi.fn();
  const needsAttention = vi.fn();
  const coordinator = new OperatorCoordinator(pool, verifier, { issuer, invite, needsAttention, diagnose:vi.fn() });
  const request = { commandId: '95000000-0000-4000-8000-000000000001', name: 'Rejected', email: 'repair@example.invalid' };
  const subject = '95000000-0000-4000-8000-000000000002';
  invite.mockResolvedValue({ status: 'invited', subject });
  await pool.query("ALTER TABLE taptime_server.organizations ADD CONSTRAINT t068a_completion_failure CHECK(name <> 'Rejected')");
  try {
    expect(await coordinator.execute('high', 'create', request)).toEqual({ status: 'invitation_needs_attention' });
    expect(needsAttention).toHaveBeenCalledWith(request.email,
      expect.objectContaining({ correlationId: request.commandId, operatorId: operator }), subject);
    expect((await pool.query('SELECT FROM taptime_server.identity_bindings WHERE subject=$1', [subject])).rowCount).toBe(0);
  } finally { await pool.query('ALTER TABLE taptime_server.organizations DROP CONSTRAINT t068a_completion_failure'); }
});

it('T075 negotiates package fields, rejects old request additions and requires MFA for changes',async()=>{
  const inviter={issuer,invite:vi.fn().mockResolvedValue({status:'invited',subject:'package-admin'}),diagnose:vi.fn(),needsAttention:vi.fn()};
  const coordinator=new OperatorCoordinator(pool,verifier,inviter);
  const input={commandId:'96000000-0000-4000-8000-000000000001',name:'Paketbetrieb',email:'package@example.invalid',packageSize:1};
  expect(await coordinator.execute('high','create',input)).toEqual({status:'invalid_request'});
  for(const packageSize of [0,-1,1.5,'1',2147483648]) expect(await coordinator.execute('high','create',{...input,packageSize},true)).toEqual({status:'invalid_request'});
  expect(inviter.invite).not.toHaveBeenCalled();
  const created=await coordinator.execute('high','create',input,true);expect(created.status).toBe('succeeded');
  const change={commandId:'96000000-0000-4000-8000-000000000002',organizationId:created.organization_id,packageSize:2,reason:'Mehr Zugänge',rowVersion:1};
  expect(await coordinator.execute('low','package',change)).toEqual({status:'mfa_required'});
  expect(await coordinator.execute('member','package',change)).toEqual({status:'forbidden'});
  expect(await coordinator.execute('high','package',{...change,reason:' '})).toEqual({status:'invalid_request'});
  expect((await coordinator.execute('high','package',change)).status).toBe('succeeded');
  const {overviewResult,overviewResultV2,auditResultV2}=await import('../../operator-web/src/contracts.js');
  const old=await coordinator.execute('high','overview',{}),current=await coordinator.execute('high','overview',{},true);
  expect(()=>overviewResult(old)).not.toThrow();expect(()=>overviewResult(current)).toThrow();
  const parsed=overviewResultV2(current);expect(parsed.organizations.find(o=>o.organization_id===created.organization_id)?.package_usage).toMatchObject({package_size:2,active_access_count:1});
  const audit=await coordinator.execute('high','audit',{},true);expect(()=>auditResultV2(audit)).not.toThrow();
});

it('T075 invitation reserves one access, accepting/resending/reinviting never doubles it, revocation preserves the peak',async()=>{
  await pool.query('UPDATE taptime_server.organizations SET package_size=1,row_version=row_version+1 WHERE id=$1',[ids.organizationA]);
  const inviter={issuer,invite:vi.fn().mockResolvedValue({status:'invited',subject:'package-employee'}),diagnose:vi.fn(),needsAttention:vi.fn()};
  const memberVerifier={verify:async()=>({status:'verified' as const,identity:{issuer,subject:'admin-a'}})};
  const coordinator=new EmployeeMembershipEnrollmentCoordinator(pool,pool,memberVerifier,inviter as unknown as SupabaseAccountInviter);
  const operatorCoordinator=new OperatorCoordinator(pool,verifier);
  const read=async()=>{
    const overview=await operatorCoordinator.execute('high','overview',{},true);
    return (overview.organizations as {organization_id:string;package_usage:{active_access_count:number;current_month_peak:number}}[]).find(o=>o.organization_id===ids.organizationA)!.package_usage;
  };
  const before=await read();
  const request={accessToken:'admin',expectedMembershipId:MembershipId('12000000-0000-4000-8000-000000000001'),commandId:'96000000-0000-4000-8000-000000000003',displayName:'Beispiel',email:'member@example.invalid',locationId:null};
  expect((await coordinator.createAccountInvitation(request)).status).toBe('succeeded');
  expect(await read()).toMatchObject({active_access_count:before.active_access_count+1,current_month_peak:before.active_access_count+1});
  expect((await coordinator.createAccountInvitation(request)).status).toBe('succeeded');
  inviter.invite.mockResolvedValue({status:'existing',subject:'package-employee',wasInvited:true});
  expect((await coordinator.createAccountInvitation({...request,commandId:'96000000-0000-4000-8000-000000000004'})).status).toBe('membership_exists');
  // Accepting the provider invitation only enables authentication; the membership already exists.
  const member=(await pool.query('SELECT * FROM taptime_server.resolve_request_actor($1,$2)',[issuer,'package-employee'])).rows[0];
  expect(member.membership_id).toBeTruthy();expect((await read()).active_access_count).toBe(before.active_access_count+1);
  // Resend reservation targets that same membership and has no count side effect.
  const c=await pool.connect();try{
    await c.query('BEGIN; SET LOCAL ROLE taptime_membership_manager');
    const command='96000000-0000-4000-8000-000000000005';
    await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.user_id',$2,true),set_config('app.membership_id',$3,true),set_config('app.membership_role','administrator',true),set_config('app.correlation_id',$4,true)",[ids.organizationA,ids.adminA,request.expectedMembershipId,command]);
    expect((await c.query('SELECT * FROM taptime_server.reserve_account_invitation_resend_v1($1,$2,$3)',[command,member.membership_id,issuer])).rows[0].result_status).toBe('reserved');
    await c.query('COMMIT');
  }finally{await c.query('ROLLBACK');c.release();}
  expect((await read()).active_access_count).toBe(before.active_access_count+1);
  await pool.query('UPDATE taptime_server.memberships SET revoked_at=clock_timestamp(),row_version=row_version+1 WHERE id=$1',[member.membership_id]);
  expect(await read()).toMatchObject({active_access_count:before.active_access_count,current_month_peak:before.active_access_count+1});
  expect((await coordinator.createAccountInvitation({...request,commandId:'96000000-0000-4000-8000-000000000006'})).status).toBe('former_membership');
  expect((await read()).active_access_count).toBe(before.active_access_count);
});

it.each(['\u0001','\u0085','\u200b','\u00a0\t'])('T106 rejects invisible operator input before mutation %j',async reason=>{
 const coordinator=new OperatorCoordinator(pool,verifier);
 const base={commandId:'96000000-0000-4000-8000-000000000099',organizationId:ids.organizationA,reason,rowVersion:1};
 expect(await coordinator.execute('high','status',{...base,status:'paused'})).toEqual({status:'invalid_request'});
 expect(await coordinator.execute('high','package',{...base,packageSize:2})).toEqual({status:'invalid_request'});
});

it('T107 requires and persists the first administrator name with an idempotent new contract',async()=>{
 const inviter={issuer,invite:vi.fn().mockResolvedValue({status:'invited',subject:'named-admin'}),diagnose:vi.fn(),needsAttention:vi.fn()};
 const coordinator=new OperatorCoordinator(pool,verifier,inviter);
 const input={commandId:'97000000-0000-4000-8000-000000000001',name:'Namensbetrieb',email:'name@example.invalid',packageSize:2,administratorName:'  Erika Beispiel  '};
 for(const administratorName of ['', '\u00a0\t','\u200b','x'.repeat(121)]) expect(await coordinator.execute('high','create',{...input,administratorName},true,true)).toEqual({status:'invalid_request'});
 expect(inviter.invite).not.toHaveBeenCalled();
 const result=await coordinator.execute('high','create',input,true,true);expect(result.status).toBe('succeeded');
 expect((await pool.query('SELECT display_name FROM taptime_server.memberships WHERE organization_id=$1',[result.organization_id])).rows).toEqual([{display_name:'Erika Beispiel'}]);
 expect(await coordinator.execute('high','create',input,true,true)).toEqual(result);
 expect(await coordinator.execute('high','create',{...input,administratorName:'Andere Person'},true,true)).toEqual({status:'command_id_conflict'});
 expect(inviter.invite).toHaveBeenCalledOnce();
});

it('T107 negotiates the named administrator while preserving older HTTP variants',async()=>{
 const execute=vi.fn().mockResolvedValue({status:'invalid_request'});
 const server=createBackendHttpServer({operator:{execute}} as unknown as BackendApiDependencies);
 await listen(server);const address=server.address();if(!address||typeof address==='string')throw Error('No address');
 try{for(const [accept,withPackage,withName] of [['application/json',false,false],['application/vnd.taptime.operator.v2+json',true,false],['application/vnd.taptime.operator.v3+json',true,true]] as const){
  const response=await fetch(`http://127.0.0.1:${address.port}/v1/operator/organizations/create`,{method:'POST',headers:{'x-forwarded-host':'betreiber.tb-infra.de',authorization:'Bearer a.b.c','content-type':'application/json',accept},body:'{}'});
  await response.text();expect(execute).toHaveBeenLastCalledWith('a.b.c','create',{},withPackage,withName);
 }}finally{await closeServer(server);}
});

it('T148a lets only an active operator change the work mode switch with a reason', async()=>{
  const coordinator=new OperatorCoordinator(pool,verifier);
  const command={commandId:randomUUID(),organizationId:ids.organizationA,enabled:true,reason:'Getrennte Auswertung',rowVersion:1};
  expect(await coordinator.execute('member','work_mode',command)).toEqual({status:'forbidden'});
  expect(await coordinator.execute('low','work_mode',command)).toEqual({status:'mfa_required'});
  expect(await coordinator.execute('high','work_mode',{...command,reason:' '})).toEqual({status:'invalid_request'});
  const before=await coordinator.execute('high','overview',{},true,true,true);
  expect(before.organizations).toEqual(expect.arrayContaining([expect.objectContaining({organization_id:ids.organizationA,work_mode_enabled:false})]));
  const saved=await coordinator.execute('high','work_mode',command);
  expect(saved.status).toBe('succeeded');
  expect(await coordinator.execute('high','work_mode',command)).toEqual(saved);
  const after=await coordinator.execute('high','overview',{},true,true,true);
  expect(after.organizations).toEqual(expect.arrayContaining([expect.objectContaining({organization_id:ids.organizationA,work_mode_enabled:true})]));
  expect((await pool.query('SELECT action,reason FROM taptime_server.platform_audit_events WHERE command_id=$1',[command.commandId])).rows)
    .toEqual([{action:'work_mode_enabled',reason:command.reason}]);
});

it('projects only a validity flag for SUN keys in the negotiated operator health response', async () => {
  const execute = vi.fn().mockResolvedValue({status:'succeeded',database_bytes:42});
  const server = createBackendHttpServer({ operator:{execute} } as unknown as BackendApiDependencies);
  await listen(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address');
  const health = async (version: number) => {
    const reply = await fetch(`http://127.0.0.1:${address.port}/v1/operator/health`,{method:'POST',
      headers:{'x-forwarded-host':'betreiber.tb-infra.de',authorization:'Bearer a.b.c',
        accept:`application/vnd.taptime.operator.v${version}+json`, 'content-type':'application/json'},body:'{}'});
    return reply.json();
  };
  try {
    vi.stubEnv('TAPTIME_SUN_V1_MASTER_SECRET','ce'.repeat(32));
    for (const meta of [undefined, 'ab'.repeat(15), 'zz'.repeat(16), 'ab'.repeat(16)]) {
      vi.stubEnv('TAPTIME_SUN_V1_META_KEY',meta);
      expect(await health(8)).toEqual({status:'succeeded',database_bytes:42,sun_keys_configured:meta === 'ab'.repeat(16)});
    }
    vi.stubEnv('TAPTIME_SUN_V1_MASTER_SECRET','bad');
    expect(await health(8)).toEqual({status:'succeeded',database_bytes:42,sun_keys_configured:false});
    expect(await health(5)).toEqual({status:'succeeded',database_bytes:42});
    execute.mockResolvedValue({status:'forbidden'});
    expect(await health(8)).toEqual({error:{code:'forbidden'}});
  } finally { vi.unstubAllEnvs(); await closeServer(server); }
});
