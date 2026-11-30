import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../../backend-schema/src/index.js';
import { ids, seedB3 } from '../../backend-schema/tests/fixtures.js';
import { EmployeeMembershipEnrollmentCoordinator } from '@taptime/backend-administration';
import { PostgresIdentityMembershipResolver } from '@taptime/backend-identity';
import { OfflineCaptureLeaseCoordinator, OfflineLifecycleIngestionCoordinator } from '@taptime/backend-offline-sync';
import { ManualLifecycleIngestionCoordinator } from '@taptime/backend-lifecycle';
import { MobileWorkReadCoordinator } from '@taptime/backend-mobile-work';
import { TimeReviewCoordinator, TimeSupplementCoordinator } from '@taptime/backend-time-review';
import { B4SessionAuthorityResolver } from '../src/B4SessionAuthorityResolver.js';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import type { BackendApiDependencies } from '../src/types.js';
import { listen, closeServer } from './fixtures.js';

// Load the mobile transport without bringing React Native globals into the backend typecheck.
const mobile = (file: string) => import(/* @vite-ignore */ new URL('../../mobile/src/' + file + '.ts', import.meta.url).href);
const { TapTimeSessionApiClient } = await mobile('auth/TapTimeSessionApiClient');
const { AuthenticatedHttpRequestExecutor } = await mobile('transport/AuthenticatedHttpRequestExecutor');
const { OfflineLifecycleClient } = await mobile('offline/OfflineLifecycleClient');
const { TapTimeMobileWorkApiClient } = await mobile('work/TapTimeMobileWorkApiClient');
const { TapTimeEmployeesApiClient } = await mobile('employees/TapTimeEmployeesApiClient');
const { TimeEditingCoordinator } = await mobile('timeEditing/TimeEditingCoordinator');

const pool = new Pool({connectionString: process.env.B3_DATABASE_URL ?? 'postgresql://localhost/taptime_b3'});
const verifier = {verify: async (token: string) => ({status: 'verified' as const, identity: {issuer:'https://synthetic.invalid/auth', subject:token === 'offline.mobile.token' ? 'admin-b' : 'admin-a'}})};
const identity = new PostgresIdentityMembershipResolver(pool);
const server = createBackendHttpServer({
  offlineLifecycleIngestor: new OfflineLifecycleIngestionCoordinator(pool,verifier,randomUUID,randomUUID,{
    requireOffsiteArchive: async () => ({requiredWalFile:'000000010000000000000001',offsiteArchived:true}),
  }),
  sessionAuthority: new B4SessionAuthorityResolver(verifier, identity, identity),
  manualLifecycleIngestor: new ManualLifecycleIngestionCoordinator(pool, verifier, {
    requireOffsiteArchive: async () => ({requiredWalFile:'000000010000000000000001',offsiteArchived:true}),
  }),
  mobileWorkReader: new MobileWorkReadCoordinator(pool,pool,verifier,Buffer.alloc(32,1).toString('base64url')),
  employeeEnrollment: new EmployeeMembershipEnrollmentCoordinator(pool,pool,verifier),
  timeReview: new TimeReviewCoordinator(pool,pool,verifier),
  timeSupplement: new TimeSupplementCoordinator(pool,verifier),
} as unknown as BackendApiDependencies);
let base: URL;
beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS taptime_server CASCADE; DROP TABLE IF EXISTS public.taptime_server_schema_migrations');
  await migrate(pool);
  await seedB3(pool);
  await pool.query('UPDATE taptime_server.organizations SET work_mode_enabled=true,row_version=row_version+1 WHERE id=ANY($1::uuid[])',[[ids.organizationA,ids.organizationB]]);
  await listen(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing test address');
  base = new URL('http://127.0.0.1:' + address.port);
});
afterAll(async () => { if (server.listening) await closeServer(server); await pool.end(); });

it('carries the mobile choice through a real session, start, backfill, correction and readback', async () => {
  const token = 'test.mobile.token';
  const session = await new TapTimeSessionApiClient(base.href).resolve(token);
  expect(session).toMatchObject({status:'resolved',session:{workModeEnabled:true}});
  const member = session.session.membershipId;
  const requests = new AuthenticatedHttpRequestExecutor({
    executeAuthenticatedRequest: (run: (getToken: () => string) => unknown) => run(() => token),
  });
  const work = new TapTimeMobileWorkApiClient(base, requests, randomUUID);
  expect(await work.triggerManual(member,{targetType:'customer',targetId:ids.customerA},'online'))
    .toEqual({status:'accepted',outcome:'time_entry_started'});
  const read = () => work.read(member, null, true);
  expect((await read()).ownTime.activeRecord.details.workMode).toBe('online');

  const editing = new TimeEditingCoordinator(base,requests,{
    capture: () => session, isCurrent: () => true,
  },randomUUID,{get:async () => true});
  const employee = randomUUID();
  const targetMembershipId = randomUUID();
  await pool.query('INSERT INTO taptime_server.users (id) VALUES ($1)',[employee]);
  await pool.query(`INSERT INTO taptime_server.memberships (id,organization_id,user_id,role,created_at,created_by_user_id)
    VALUES ($1,$2,$3,'employee',now()-interval '3 days',$4)`,[targetMembershipId,ids.organizationA,employee,ids.adminA]);
  const start = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const stop = new Date(Date.now() - 3_600_000).toISOString();
  const backfill = await editing.save('backfill',{targetMembershipId:member,targetType:'customer',targetId:ids.customerA,
    startedAt:start,stoppedAt:stop,reason:null,comment:null,workMode:'online'});
  expect(backfill.status).toBe('committed');
  const other = {targetMembershipId,targetType:'customer',targetId:ids.customerA,startedAt:start,stoppedAt:stop,comment:null,reason:'Nachtrag'};
  expect(await editing.save('backfill',other)).toMatchObject({status:'invalid_request'});
  expect(await editing.save('backfill',{...other,workMode:'onsite'})).toMatchObject({status:'committed'});
  const record = async () => (await read()).ownTime.records.find((r:{timeRecordId:string})=>r.timeRecordId===backfill.timeRecordId);
  const original = await record();
  expect(original.details.workMode).toBe('online');
  expect(await editing.save('correct',{timeRecordId:backfill.timeRecordId,expectedBaseRowVersion:original.details.baseRowVersion,
    expectedRevisionNumber:original.details.effectiveRevisionNumber,startedAt:start,stoppedAt:stop,workMode:'onsite',reason:'Arbeitsort berichtigt'}))
    .toMatchObject({status:'committed'});
  const person = new TapTimeEmployeesApiClient(base.href,requests);
  const managed = await person.personTime({expectedMembershipId:member,targetMembershipId:member,
    fromInclusive:start,toExclusive:new Date().toISOString(),cursor:null,limit:20},true);
  expect(managed).toMatchObject({status:'ready',value:{activeRecord:{details:{workMode:'online'}},
    records:expect.arrayContaining([expect.objectContaining({timeRecordId:backfill.timeRecordId,details:expect.objectContaining({workMode:'onsite'})})])}});
  expect((await record()).details).toMatchObject({workMode:'onsite',effectiveRevisionNumber:original.details.effectiveRevisionNumber+1});
});

it('synchronizes an Online receipt over v5 and reads its effective mode from the server', async () => {
  const token = 'offline.mobile.token';
  const session = await new TapTimeSessionApiClient(base.href).resolve(token);
  expect(session.status).toBe('resolved');
  const {membershipId,organizationId} = session.session;
  const requests = new AuthenticatedHttpRequestExecutor({
    executeAuthenticatedRequest: (run: (getToken: () => string) => unknown) => run(() => token),
  });
  const installationBinding = Buffer.alloc(32,2).toString('base64url');
  const lease = await new OfflineCaptureLeaseCoordinator(pool,verifier).issueV3({accessToken:token, command:{
    commandId:randomUUID(), installationBinding, lookupKey:Buffer.alloc(32,3).toString('base64url'),
  }});
  if (lease.status !== 'ready') throw Error('Missing test lease');
  const item = lease.page.items.find(row=>row.itemType === 'manual_target' && row.subjectType === 'work' && row.targetId === ids.customerB);
  if (!item) throw Error('Missing manual target');
  const client = new OfflineLifecycleClient(base, requests);
  const response = await client.ingest({
    provenanceVersion:4,organizationId,expectedMembershipId:membershipId,deviceSequence:1,
    installationBinding,leaseId:lease.page.leaseId,leaseItemId:item.itemId,
    clock:{bootMarker:'test-boot',monotonicAnchorMilliseconds:1000,monotonicDeltaMilliseconds:0,
      wallClockAnchor:lease.page.issuedAt,clockProofVersion:1,clockProofStatus:'verified_same_boot'},
    receipt:{id:randomUUID(),attemptNumber:1},
    workEvent:{id:randomUUID(),subject:{type:'work'},trigger:{type:'manual'},workMode:'online',
      target:{targetType:'customer',targetId:ids.customerB},occurredAt:lease.page.issuedAt},
  });
  expect(response).toMatchObject({status:'synchronized',decision:{status:'time_entry_started'}});
  const result = await new TapTimeMobileWorkApiClient(base,requests,randomUUID).read(membershipId,null,true);
  expect(result.ownTime.activeRecord.details.workMode).toBe('online');
});
