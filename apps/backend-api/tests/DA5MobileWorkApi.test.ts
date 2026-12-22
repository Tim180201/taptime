import { WorkEventId } from '@taptime/core';
import type { Server } from 'node:http';
import { LifecycleArchivePendingError } from '@taptime/backend-lifecycle';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBackendHttpServer } from '../src/BackendHttpServer.js';
import {
  createBackendApiRuntime,
  type BackendApiRuntimeConfiguration,
} from '../src/runtime.js';
import type { BackendApiDependencies } from '../src/types.js';
import { TIME_CALENDAR_ACCEPT_V2 } from '@taptime/mobile-work-contract';
import { unavailableOfflineDependencies } from './offlineTestDependencies.js';

const ids = {
  membership: '10000000-0000-4000-8000-000000000001',
  project: '20000000-0000-4000-8000-000000000001',
  command: '30000000-0000-4000-8000-000000000001',
  event: '40000000-0000-4000-8000-000000000001',
  receipt: '50000000-0000-4000-8000-000000000001',
  timeEntry: '60000000-0000-4000-8000-000000000001',
} as const;

const servers: Server[] = [];

it('T103 preserves every old own-time Accept byte form and opts into active capture only for v2', async () => {
  const base = {timeRecordId:ids.timeEntry,source:'canonical' as const,targetType:'customer' as const,targetDisplayName:'Kunde X',
    status:'started' as const,startedAt:'2026-10-04T06:12:00.000Z',stoppedAt:null,startedVia:'manual' as const,stoppedVia:null};
  const details = {origin:'manual' as const,baseRowVersion:2,effectiveRevisionNumber:0,changed:false,comment:null,change:null,overlapsAnotherRecord:false};
  const calendar = {asOf:'2026-10-04T08:30:00.000Z',workDurationSeconds:8280,breakDurationSeconds:0,breakIntervals:[]};
  const value = (d=false,c=false,a=false)=>({activeRecord:{...base,...(d?{details}:{}),...(c?{calendar}:{}),
    ...(a?{targetId:ids.project,breakStartedAt:calendar.asOf}:{})},records:[],nextCursor:null,
    windowStartedAt:'2026-08-31T22:00:00.000Z',windowEndedAt:calendar.asOf});
  const query = vi.fn<NonNullable<BackendApiDependencies['mobileWorkReader']>['queryOwnTime']>(async command=>({status:'succeeded',
    response:value(command.includeTimeDetails,command.includeCalendarBreaks,command.includeActiveCapture)}));
  const origin = await start({mobileWorkReader:{queryOwnTime:query,async queryWorkTargets(){return {status:'forbidden'};}}});
  for (const [accept,d,c,a] of [[undefined,false,false,false],['application/json',false,false,false],
    ['application/vnd.taptime.unknown+json',false,false,false],['application/vnd.taptime.time-details.v2+json',true,false,false],
    ['application/vnd.taptime.time-calendar.v1+json',true,true,false],[TIME_CALENDAR_ACCEPT_V2,true,true,true]] as const) {
    const response = await fetch(`${origin}/v1/mobile/own-time/query`,{method:'POST',headers:{authorization:'Bearer abc.def.ghi',
      'content-type':'application/json',...(accept?{accept}:{})},body:JSON.stringify({expectedMembershipId:ids.membership,limit:20,cursor:null})});
    expect(response.status).toBe(200);expect(response.headers.get('vary')).toBe('Accept');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe(JSON.stringify(value(d,c,a)));
    expect(query.mock.lastCall?.[0].includeActiveCapture).toBe(a?true:undefined);
  }
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map(close));
});

it('T084 forwards only a closed month request, rejects client scope and preserves a versioned self response', async () => {
  const responseValue={version:'customer-hours.v1' as const,scope:'self' as const,asOf:'2026-09-28T08:00:00.000Z',customers:[]};
  const queryCustomerHours=vi.fn(async()=>({status:'succeeded' as const,response:responseValue}));
  const origin=await start({mobileWorkReader:{queryCustomerHours,queryOwnTime:async()=>({status:'forbidden'}),queryWorkTargets:async()=>({status:'forbidden'})}});
  const request={expectedMembershipId:ids.membership,fromInclusive:'2026-08-31T22:00:00.000Z',toExclusive:'2026-09-30T22:00:00.000Z'};
  const response=await post(origin,'/v1/customers/hours/query',request);
  expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual(responseValue);
  expect(queryCustomerHours).toHaveBeenCalledWith({accessToken:'abc.def.ghi',request});
  for(const extra of [{role:'administrator'},{organizationId:ids.project},{userId:ids.project},{locationId:ids.project},{customerId:ids.project}])
    await expectError(await post(origin,'/v1/customers/hours/query',{...request,...extra}),400,'invalid_request');
  expect(queryCustomerHours).toHaveBeenCalledTimes(1);
});

describe('DA5 Mobile work HTTP boundaries', () => {
  it('starts and serves unrelated routes without an account invitation service-role key', async () => {
    const runtime = createBackendApiRuntime({ ...mobileRuntimeConfiguration(),
      supabaseServiceRoleKey: undefined, employeeInvitationRedirectUrl: undefined });
    try {
      await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
      const address = runtime.server.address();
      if (address === null || typeof address === 'string') throw new Error('Expected local test address');
      const response = await fetch(`http://127.0.0.1:${address.port}/v1/session`);
      expect(response.status).toBe(401);
    } finally { await runtime.close(); }
  });

  it('requires and validates the server-only own-time cursor key during runtime composition',
    async () => {
      const configuration = mobileRuntimeConfiguration();
      expect(() => createBackendApiRuntime({
        ...configuration,
        mobileOwnTimeCursorHmacKey: undefined,
      })).toThrow('Backend API mobile own-time cursor HMAC key is required');

      const invalidKey = 'not-a-secret-key';
      expect(() => createBackendApiRuntime({
        ...configuration,
        mobileOwnTimeCursorHmacKey: invalidKey,
      })).toThrow('cursor HMAC key must be canonical unpadded base64url');
      try {
        createBackendApiRuntime({
          ...configuration,
          mobileOwnTimeCursorHmacKey: invalidKey,
        });
      } catch (error) {
        expect(String(error)).not.toContain(invalidKey);
      }

      const runtime = createBackendApiRuntime(configuration);
      await runtime.close();
    });

  it('Abnahme DS-2: forwards only the exact self-only own-time request and returns no-store', async () => {
    const queryOwnTime = vi.fn(async () => ({
      status: 'succeeded' as const,
      response: {
        activeRecord: null,
        records: [],
        nextCursor: null,
        windowStartedAt: '2026-06-23T10:00:00.000Z',
        windowEndedAt: '2026-07-24T10:00:00.000Z',
      },
    }));
    const origin = await start({
      mobileWorkReader: {
        queryOwnTime,
        async queryWorkTargets() {
          return { status: 'forbidden' };
        },
      },
    });

    const response = await post(origin, '/v1/mobile/own-time/query', {
      expectedMembershipId: ids.membership,
      cursor: null,
      limit: 20,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(queryOwnTime).toHaveBeenCalledWith({
      accessToken: 'abc.def.ghi',
      request: {
        expectedMembershipId: ids.membership,
        cursor: null,
        limit: 20,
      },
    });
    await expectError(await post(origin, '/v1/mobile/own-time/query', {
      expectedMembershipId: ids.membership,
      cursor: null,
      limit: 20,
      userId: ids.project,
    }), 400, 'invalid_request');
  });

  it('keeps the server-issued own-time cursor opaque across separate HTTP requests', async () => {
    const cursor = `v1:${'a'.repeat(80)}.${'b'.repeat(43)}`;
    const queryOwnTime = vi.fn()
      .mockResolvedValueOnce({
        status: 'succeeded' as const,
        response: {
          activeRecord: null,
          records: [],
          nextCursor: cursor,
          windowStartedAt: '2026-06-23T10:00:00.000Z',
          windowEndedAt: '2026-07-24T10:00:00.000Z',
        },
      })
      .mockResolvedValueOnce({
        status: 'succeeded' as const,
        response: {
          activeRecord: null,
          records: [],
          nextCursor: null,
          windowStartedAt: '2026-06-23T10:00:00.000Z',
          windowEndedAt: '2026-07-24T10:00:00.000Z',
        },
      });
    const origin = await start({
      mobileWorkReader: {
        queryOwnTime,
        async queryWorkTargets() {
          return { status: 'forbidden' };
        },
      },
    });

    expect((await post(origin, '/v1/mobile/own-time/query', {
      expectedMembershipId: ids.membership,
      cursor: null,
      limit: 1,
    })).status).toBe(200);
    expect((await post(origin, '/v1/mobile/own-time/query', {
      expectedMembershipId: ids.membership,
      cursor,
      limit: 1,
    })).status).toBe(200);

    expect(queryOwnTime).toHaveBeenNthCalledWith(2, {
      accessToken: 'abc.def.ghi',
      request: { expectedMembershipId: ids.membership, cursor, limit: 1 },
    });
  });

  it('maps strict Project create and active-use deactivation conflicts', async () => {
    const createProject = vi.fn(async () => ({
      status: 'succeeded' as const,
      idempotentRetry: false,
      project: {
        projectId: ids.project,
        displayName: 'Innenausbau',
        active: true,
        rowVersion: 1,
      },
      receiptId: ids.command,
    }));
    const origin = await start({
      projectAdministration: {
        async queryProjects() { return { status: 'forbidden' }; },
        createProject,
        async deactivateProject() { return { status: 'project_in_use' }; },
      },
    });

    const created = await post(origin, '/v1/administration/projects/create', {
      expectedMembershipId: ids.membership,
      commandId: ids.command,
      projectId: ids.project,
      displayName: 'Innenausbau',
    });
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({
      status: 'succeeded',
      project: { projectId: ids.project, active: true },
    });

    await expectError(await post(origin, '/v1/administration/projects/deactivate', {
      expectedMembershipId: ids.membership,
      commandId: ids.command,
      projectId: ids.project,
      expectedRowVersion: 1,
    }), 409, 'project_in_use');
    expect(createProject).toHaveBeenCalledOnce();
  });

  it('accepts a manual trigger without caller time or Start/Stop intent', async () => {
    const ingestManual = vi.fn(async () => ({
      status: 'synchronized' as const,
      idempotentRetry: false,
      decision: { status: 'time_entry_started' as const, timeEntryId: ids.timeEntry },
      workEventId: ids.event,
      receiptId: ids.receipt,
      serverTimeEntryId: ids.timeEntry,
    }));
    const origin = await start({
      manualLifecycleIngestor: {
        ingestManual: ingestManual as never,
        ingestManualBreak: vi.fn() as never,
      },
    });
    const request = {
      expectedMembershipId: ids.membership,
      workEvent: {
        id: ids.event,
        target: { targetType: 'project', targetId: ids.project },
      },
      receipt: { id: ids.receipt, attemptNumber: 1 },
    };

    const accepted = await post(origin, '/v1/lifecycle-events/manual', request);

    expect(accepted.status).toBe(200);
    expect(ingestManual).toHaveBeenCalledOnce();
    await expectError(await post(origin, '/v1/lifecycle-events/manual', {
      ...request,
      workEvent: { ...request.workEvent, occurredAt: '2026-07-24T10:00:00.000Z' },
    }), 400, 'invalid_request');
    await expectError(await post(origin, '/v1/lifecycle-events/manual', {
      ...request,
      action: 'start',
    }), 400, 'invalid_request');
  });

  it('accepts one undirected manual pause trigger and rejects Start/Stop intent', async () => {
    const ingestManualBreak = vi.fn(async () => ({
      status: 'synchronized' as const,
      idempotentRetry: false,
      decision: {
        status: 'break_started' as const,
        timeEntryId: ids.timeEntry,
        breakIntervalId: ids.project,
      },
      workEventId: ids.event,
      receiptId: ids.receipt,
      serverTimeEntryId: ids.timeEntry,
    }));
    const origin = await start({
      manualLifecycleIngestor: {
        ingestManual: vi.fn() as never,
        ingestManualBreak: ingestManualBreak as never,
      },
    });
    const request = {
      expectedMembershipId: ids.membership,
      workEvent: { id: ids.event, subject: { type: 'break' } },
      receipt: { id: ids.receipt, attemptNumber: 1 },
    };

    const accepted = await post(origin, '/v1/lifecycle-events/manual-break', request);

    expect(accepted.status).toBe(200);
    expect(ingestManualBreak).toHaveBeenCalledWith({
      accessToken: 'abc.def.ghi',
      expectedMembershipId: ids.membership,
      workEvent: { id: ids.event, subject: { type: 'break' } },
      receipt: { id: ids.receipt, attemptNumber: 1 },
    });
    for (const action of ['start', 'stop']) {
      await expectError(await post(origin, '/v1/lifecycle-events/manual-break', {
        ...request,
        action,
      }), 400, 'invalid_request');
    }
    expect(ingestManualBreak).toHaveBeenCalledOnce();
  });

  it('withholds both manual HTTP acknowledgements while offsite archival is pending',
    async () => {
      const unavailable = async (): Promise<never> => {
        throw new LifecycleArchivePendingError();
      };
      const origin = await start({
        manualLifecycleIngestor: {
          ingestManual: unavailable,
          ingestManualBreak: unavailable,
        },
      });

      await expectError(await post(origin, '/v1/lifecycle-events/manual', {
        expectedMembershipId: ids.membership,
        workEvent: {
          id: ids.event,
          target: { targetType: 'project', targetId: ids.project },
        },
        receipt: { id: ids.receipt, attemptNumber: 1 },
      }), 503, 'service_unavailable');
      await expectError(await post(origin, '/v1/lifecycle-events/manual-break', {
        expectedMembershipId: ids.membership,
        workEvent: { id: ids.event, subject: { type: 'break' } },
        receipt: { id: ids.receipt, attemptNumber: 1 },
      }), 503, 'service_unavailable');
    });
});

function mobileRuntimeConfiguration(): BackendApiRuntimeConfiguration {
  const databaseUrl = (login: string) => `postgresql://${login}@127.0.0.1/taptime`;
  return {
    sessionDatabaseUrl: databaseUrl('da5_cursor_session'),
    readModelDatabaseUrl: databaseUrl('da5_cursor_read_model'),
    lifecycleDatabaseUrl: databaseUrl('da5_cursor_lifecycle'),
    administrationDatabaseUrl: databaseUrl('da5_cursor_administration'),
    employeeInvitationDatabaseUrl: databaseUrl('da5_cursor_invitation'),
    employeeEnrollmentDatabaseUrl: databaseUrl('da5_cursor_enrollment'),
    reassignmentDatabaseUrl: databaseUrl('da5_cursor_reassignment'),
    offlineLeaseDatabaseUrl: databaseUrl('da5_cursor_offline_lease'),
    offlineEventDatabaseUrl: databaseUrl('da5_cursor_offline_event'),
    offlineReconciliationDatabaseUrl: databaseUrl('da5_cursor_offline_reconciliation'),
    timeEntryExportDatabaseUrl: databaseUrl('da5_cursor_export'),
    timeReviewReadDatabaseUrl: databaseUrl('da5_cursor_review_read'),
    timeReviewWriteDatabaseUrl: databaseUrl('da5_cursor_review_write'),
    mobileOwnTimeDatabaseUrl: databaseUrl('da5_cursor_own_time'),
    mobileTargetDatabaseUrl: databaseUrl('da5_cursor_targets'),
    mobileOwnTimeCursorHmacKey: Buffer.alloc(32, 0x61).toString('base64url'),
    supabaseIssuer: 'https://synthetic.supabase.co/auth/v1',
  };
}

async function start(overrides: Partial<BackendApiDependencies>): Promise<string> {
  const server = createBackendHttpServer({
    ...unavailableOfflineDependencies(),
    sessionAuthority: { async resolve() { return { status: 'rejected' }; } },
    scanContextResolver: { async resolve() { return { status: 'not_resolved' }; } },
    lifecycleIngestor: {
      async ingest() {
        return {
          status: 'deferred',
          evidenceStored: false,
          reason: 'configuration_unavailable_or_inactive',
        };
      },
    },
    deferredLifecycleIngestor: {
      async ingestDeferred() {
        return {
          status: 'deferred',
          evidenceStored: false,
          reason: 'configuration_unavailable_or_inactive',
        };
      },
    },
    administration: {
      async createCustomer() { return { status: 'unauthorized' }; },
      async provisionNfcTag() { return { status: 'unauthorized' }; },
      async readSetupProjection() { return { status: 'unauthorized' }; },
    },
    employeeEnrollment: {
      async createInvitation() { return { status: 'unauthorized' }; },
      async redeemInvitation() { return { status: 'unauthorized' }; },
      async readEmployeeMembershipsProjection() { return { status: 'unauthorized' }; },
      async revokeMembership() { return { status: 'unauthorized' }; },
      async changeMembershipRole() { return { status: 'unauthorized' }; },
      async recordPasswordReset() { return { status: 'unauthorized' }; },
    },
    tagReassignment: {
      async reassignNfcTag() { return { status: 'unauthorized' }; },
    },
    ...overrides,
  }, { operationTimeoutMilliseconds: 10_000 });
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No TCP address');
  return `http://127.0.0.1:${address.port}`;
}

function post(origin: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${origin}${path}`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer abc.def.ghi',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: { code } });
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error === undefined ? resolve() : reject(error));
  });
}

it('T-066 keeps old own-time bytes and exposes details only after explicit negotiation',async()=>{
  const legacy={activeRecord:null,records:[],nextCursor:null,windowStartedAt:'2026-08-01T00:00:00.000Z',windowEndedAt:'2026-09-21T12:00:00.000Z'};
  const query=vi.fn(async (command: {includeTimeDetails?:boolean})=>({status:'succeeded' as const,response:command.includeTimeDetails
    ? {...legacy,records:[{timeRecordId:ids.timeEntry,source:'recovered' as const,targetType:'customer' as const,targetDisplayName:'Kunde',status:'stopped' as const,
      startedAt:'2026-09-20T08:00:00.000Z',stoppedAt:'2026-09-20T09:00:00.000Z',startedVia:null,stoppedVia:null,
      details:{origin:'backfilled' as const,baseRowVersion:0,effectiveRevisionNumber:1,changed:false,comment:null,change:null,overlapsAnotherRecord:false}}]} : legacy}));
  const origin=await start({mobileWorkReader:{queryOwnTime:query,async queryWorkTargets(){return {status:'forbidden'};}}});
  for (const accept of [undefined,'application/json','application/vnd.taptime.unknown+json']) {
    const response=await fetch(`${origin}/v1/mobile/own-time/query`,{method:'POST',headers:{authorization:'Bearer abc.def.ghi','content-type':'application/json',...(accept?{accept}:{})},body:JSON.stringify({expectedMembershipId:ids.membership,limit:20,cursor:null})});
    expect(await response.text()).toBe(JSON.stringify(legacy)); expect(response.headers.get('vary')).toBe('Accept');
    expect(query.mock.lastCall?.[0].includeTimeDetails).toBeUndefined();
  }
  const response=await fetch(`${origin}/v1/mobile/own-time/query`,{method:'POST',headers:{authorization:'Bearer abc.def.ghi','content-type':'application/json',accept:'application/vnd.taptime.time-details.v2+json'},body:JSON.stringify({expectedMembershipId:ids.membership,limit:20,cursor:null})});
  expect(await response.json()).toMatchObject({records:[{details:{origin:'backfilled'}}]}); expect(query.mock.lastCall?.[0].includeTimeDetails).toBe(true);
});

it.each(['backfill','comment'] as const)('T-066 validates and authenticates the HTTP %s command before dispatch',async kind=>{
  const execute=vi.fn(async()=>({status:'committed' as const,timeRecordId:ids.timeEntry,idempotentRetry:false}));
  const origin=await start({timeSupplement:{execute}});
  const body=kind==='comment'?{expectedMembershipId:ids.membership,commandId:ids.command,timeRecordId:ids.timeEntry,comment:'Notiz'}
    :{expectedMembershipId:ids.membership,commandId:ids.command,targetMembershipId:ids.membership,targetType:'project',targetId:ids.project,
      startedAt:'2026-09-20T08:00:00.000Z',stoppedAt:'2026-09-20T09:00:00.000Z',reason:null,comment:null};
  const path=`/v1/time-records/${kind}`;
  const unauthenticated=await fetch(`${origin}${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  expect(unauthenticated.status).toBe(401);expect(execute).not.toHaveBeenCalled();
  const malformed=await post(origin,path,{...body,role:'administrator'});expect(malformed.status).toBe(400);expect(execute).not.toHaveBeenCalled();
  const response=await post(origin,path,body);expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');expect(execute).toHaveBeenCalledWith('abc.def.ghi',kind,body);
});

it('T-066 serves a bounded negotiated person page with maximum Unicode comments and reasons',async()=>{
  const details={origin:'backfilled' as const,baseRowVersion:0,effectiveRevisionNumber:2,changed:true,comment:'😀'.repeat(500),change:{at:'2026-09-21T10:00:00.000Z',reason:'😀'.repeat(500),actor:'administration' as const},overlapsAnotherRecord:false};
  const records=Array.from({length:20},(_,i)=>({timeRecordId:`60000000-0000-4000-8000-${String(i).padStart(12,'0')}`,source:'recovered' as const,targetType:'customer' as const,targetDisplayName:'Kunde',status:'stopped' as const,startedAt:'2026-09-20T08:00:00.000Z',stoppedAt:'2026-09-20T09:00:00.000Z',startedVia:null,stoppedVia:null}));
  const legacy={activeRecord:null,records,nextCursor:null,windowStartedAt:'2026-09-01T00:00:00.000Z',windowEndedAt:'2026-10-01T00:00:00.000Z'};
  const origin=await start({employeeEnrollment:{
    async readManagedPersonTime(command){return {status:'succeeded',value:command.includeTimeDetails?{...legacy,records:records.map(r=>({...r,details}))}:legacy};},
    async createInvitation(){return {status:'unauthorized'};},async redeemInvitation(){return {status:'unauthorized'};},
    async readEmployeeMembershipsProjection(){return {status:'unauthorized'};},async revokeMembership(){return {status:'unauthorized'};},
    async changeMembershipRole(){return {status:'unauthorized'};},async recordPasswordReset(){return {status:'unauthorized'};},
  }});
  for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json']) {
    const response=await fetch(`${origin}/v1/administration/managed-person-time`,{method:'POST',headers:{authorization:'Bearer abc.def.ghi','content-type':'application/json',accept},body:JSON.stringify({expectedMembershipId:ids.membership,targetMembershipId:ids.membership,fromInclusive:legacy.windowStartedAt,toExclusive:legacy.windowEndedAt,cursor:null,limit:20})});
    expect(response.status).toBe(200);
    const text=await response.text();
    if(accept==='application/json') expect(text).toBe(JSON.stringify(legacy));
    else expect(JSON.parse(text)).toEqual({...legacy,records:records.map(r=>({...r,details}))});
  }
});

it('T-069 authenticates, validates and dispatches an administrative stop and its domain errors',async()=>{
  const execute=vi.fn(async()=>({status:'committed' as const,timeRecordId:ids.timeEntry,idempotentRetry:false,requiredWalFile:'000000010000000000000002',offsiteArchived:false}));
  const origin=await start({administrationStop:{execute}});
  const body={expectedMembershipId:ids.membership,targetMembershipId:ids.project,commandId:ids.command,timeRecordId:ids.timeEntry,
    expectedRowVersion:1,stoppedAt:'2026-09-21T12:00:00.000Z',reason:'Stopp vergessen'};
  const path='/v1/time-records/stop';
  expect((await fetch(`${origin}${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).status).toBe(401);
  expect(execute).not.toHaveBeenCalled();
  expect((await post(origin,path,{...body,role:'administrator'})).status).toBe(400);
  expect(execute).not.toHaveBeenCalled();
  expect((await post(origin,path,body)).status).toBe(200);
  expect(execute).toHaveBeenCalledWith('abc.def.ghi',body);
});
it.each(['/v1/lifecycle-events/manual','/v1/lifecycle-events/manual-break'])('T-069 maps new review reasons for legacy clients on %s',async path=>{
  const result={status:'synchronized' as const,idempotentRetry:false,workEventId:WorkEventId(ids.event),receiptId:ids.receipt,
    serverTimeEntryId:null,decision:{status:'escalation_required' as const,reason:'administration_stopped' as const}};
  const origin=await start({manualLifecycleIngestor:{async ingestManual(){return result;},async ingestManualBreak(){return result;}}});
  const body={expectedMembershipId:ids.membership,workEvent:{id:ids.event,...(path.endsWith('manual-break')?{subject:{type:'break'}}:{target:{targetType:'project',targetId:ids.project}})},receipt:{id:ids.receipt,attemptNumber:1}};
  for(const accept of ['application/json','application/vnd.taptime.time-details.v2+json']) {
    const response=await fetch(`${origin}${path}`,{method:'POST',headers:{authorization:'Bearer abc.def.ghi','content-type':'application/json',accept},body:JSON.stringify(body)});
    expect(response.status).toBe(200);expect(response.headers.get('vary')).toBe('Accept');
    expect(await response.text()).toBe(JSON.stringify({...result,decision:{...result.decision,reason:accept==='application/json'?'work_event_precedes_previous_accepted_work_event':'administration_stopped'}}));
  }
});

it.each(['own','person'] as const)('T-079 keeps both old %s byte forms and opts into calendar seconds separately',async route=>{
 const record={timeRecordId:ids.timeEntry,source:'canonical' as const,targetType:'customer' as const,targetDisplayName:'Kunde',status:'stopped' as const,startedAt:'2026-09-20T08:00:00.000Z',stoppedAt:'2026-09-20T09:00:00.000Z',startedVia:'manual' as const,stoppedVia:'manual' as const};
 const details={origin:'manual' as const,baseRowVersion:2,effectiveRevisionNumber:0,changed:false,comment:null,change:null,overlapsAnotherRecord:false};
 const calendar={asOf:'2026-09-21T12:00:00.000Z',workDurationSeconds:3500,breakDurationSeconds:100,breakIntervals:[{startedAt:'2026-09-20T08:10:00.000Z',stoppedAt:'2026-09-20T08:11:40.000Z'}]};
 const value=(d=false,b=false)=>({activeRecord:null,records:[{...record,...(d?{details}:{}),...(b?{calendar}:{})}],nextCursor:null,windowStartedAt:'2026-09-01T00:00:00.000Z',windowEndedAt:'2026-10-01T00:00:00.000Z'});
 const commands:{includeTimeDetails?:boolean;includeCalendarBreaks?:boolean}[]=[];
 const origin=await start({mobileWorkReader:{async queryOwnTime(c){commands.push(c);return {status:'succeeded',response:value(c.includeTimeDetails,c.includeCalendarBreaks)};},async queryWorkTargets(){return {status:'forbidden'};}},employeeEnrollment:{
  async readManagedPersonTime(c){commands.push(c);return {status:'succeeded',value:value(c.includeTimeDetails,c.includeCalendarBreaks)};},
  async createInvitation(){return {status:'unauthorized'};},async redeemInvitation(){return {status:'unauthorized'};},async readEmployeeMembershipsProjection(){return {status:'unauthorized'};},async revokeMembership(){return {status:'unauthorized'};},async changeMembershipRole(){return {status:'unauthorized'};},async recordPasswordReset(){return {status:'unauthorized'};},
 }});
 for(const [accept,d,b] of [['application/json',false,false],['application/vnd.taptime.time-details.v2+json',true,false],['application/vnd.taptime.time-calendar.v1+json',true,true]] as const){
  const body={expectedMembershipId:ids.membership,cursor:null,limit:20,...(route==='person'?{targetMembershipId:ids.membership,fromInclusive:value().windowStartedAt,toExclusive:value().windowEndedAt}:{})};
  const response=await fetch(origin+(route==='own'?'/v1/mobile/own-time/query':'/v1/administration/managed-person-time'),{method:'POST',headers:{authorization:'Bearer abc.def.ghi','content-type':'application/json',accept},body:JSON.stringify(body)});
  expect(response.status).toBe(200);expect(response.headers.get('vary')).toBe('Accept');expect(await response.text()).toBe(JSON.stringify(value(d,b)));
  expect(commands.at(-1)?.includeCalendarBreaks).toBe(b?true:undefined);
 }
});

it('T085 validates the closed quota command, preserves current actor and maps conflict/denial',async()=>{
 const setCustomerQuota=vi.fn(async()=>({status:'succeeded' as const}));
 const origin=await start({administration:{setCustomerQuota} as unknown as BackendApiDependencies['administration']});
 const request={expectedMembershipId:ids.membership,commandId:ids.command,customerId:ids.project,minutes:2430};
 const response=await post(origin,'/v1/administration/customers/quota',request);
 expect(response.status).toBe(200);expect(await response.json()).toEqual({status:'succeeded'});
 expect(setCustomerQuota).toHaveBeenCalledWith({...request,accessToken:'abc.def.ghi'});
 for(const extra of [{role:'administrator'},{organizationId:ids.project},{minutes:31},{minutes:0}])
   await expectError(await post(origin,'/v1/administration/customers/quota',{...request,...extra}),400,'invalid_request');
 expect(setCustomerQuota).toHaveBeenCalledTimes(1);
});

it.each(['Bad\nName', ' Bad', 'e\u0301', 'Bad\u0000Name'])('T090 rejects noncanonical project name before writing (%s)', async displayName => {
  const createProject = vi.fn(async () => ({ status: 'invalid_request' as const }));
  const origin = await start({ projectAdministration: { createProject, async queryProjects() { return { status: 'forbidden' }; }, async deactivateProject() { return { status: 'forbidden' }; } } });
  await expectError(await post(origin, '/v1/administration/projects/create', {
    expectedMembershipId: ids.membership, commandId: ids.command, projectId: ids.project, displayName,
  }), 400, 'invalid_request');
  expect(createProject).not.toHaveBeenCalled();
});

it.each(['succeeded','running_time','customer_unavailable','command_id_conflict','forbidden'] as const)('T100 validates customer commands and preserves %s',async status=>{
 const manageCustomer=vi.fn(async()=>({status}));
 const origin=await start({administration:{manageCustomer} as unknown as BackendApiDependencies['administration']});
 const request={expectedMembershipId:ids.membership,commandId:ids.command,customerId:ids.project,action:'rename',displayName:'Schon vorhanden'};
 const response=await post(origin,'/v1/administration/customers/manage',request);
 expect(response.status).toBe(status==='succeeded'?200:status==='forbidden'?403:409);
 expect(await response.json()).toEqual({status});
 expect(manageCustomer).toHaveBeenCalledWith({...request,accessToken:'abc.def.ghi'});
 for(const extra of [{role:'administrator'},{organizationId:ids.project},{displayName:''},{action:'reactivate'}])
  await expectError(await post(origin,'/v1/administration/customers/manage',{...request,...extra}),400,'invalid_request');
 expect(manageCustomer).toHaveBeenCalledTimes(1);
});
it('T100 tag inspection is a separate read capability with a closed payload',async()=>{
 const inspectTag=vi.fn(async()=>({status:'succeeded' as const,assignment:'unassigned' as const,customerName:null,locationName:null}));
 const origin=await start({administration:{inspectTag} as unknown as BackendApiDependencies['administration']});
 const request={expectedMembershipId:ids.membership,canonicalPayload:'nfc:uid:v1:AA'};
 expect((await post(origin,'/v1/administration/nfc-tags/inspect',request)).status).toBe(200);
 await expectError(await post(origin,'/v1/administration/nfc-tags/inspect',{...request,organizationId:ids.project}),400,'invalid_request');
 expect(inspectTag).toHaveBeenCalledTimes(1);
});

it.each(['customer','break'] as const)('T100 reuses a free tag for %s with a closed command',async target=>{
 const reuseTag=vi.fn(async()=>({status:'succeeded',validationFingerprint:'A1B2C3D4E5F6'}));
 const origin=await start({administration:{reuseTag} as unknown as BackendApiDependencies['administration']});
 const request={expectedMembershipId:ids.membership,commandId:ids.command,displayName:'Tag',canonicalPayload:'nfc:uid:v1:AA',...(target==='customer'?{customerId:ids.project}:{})};
 expect((await post(origin,'/v1/administration/nfc-tags/reuse',request)).status).toBe(200);
 expect(reuseTag).toHaveBeenCalledWith({...request,accessToken:'abc.def.ghi'});
 await expectError(await post(origin,'/v1/administration/nfc-tags/reuse',{...request,organizationId:ids.project}),400,'invalid_request');
 expect(reuseTag).toHaveBeenCalledOnce();
});

it.each(['succeeded','assignment_changed','command_id_conflict','forbidden','unauthorized','invalid_request','unavailable'] as const)('T116 removal route maps %s and validates closed payload',async status=>{
 const result=status==='succeeded'?{status,removedAt:new Date().toISOString()}:{status};const removeTag=vi.fn(async()=>result);
 const origin=await start({administration:{removeTag} as unknown as BackendApiDependencies['administration']});
 const request={expectedMembershipId:ids.membership,commandId:ids.project,nfcTagId:ids.project,expectedAssignmentId:ids.project};
 const response=await post(origin,'/v1/administration/nfc-tags/remove',request);
 expect(response.status).toBe({succeeded:200,assignment_changed:409,command_id_conflict:409,forbidden:403,unauthorized:401,invalid_request:400,unavailable:503}[status]);expect(await response.json()).toEqual(result);
 expect(removeTag).toHaveBeenCalledWith({...request,accessToken:'abc.def.ghi'});
 await expectError(await post(origin,'/v1/administration/nfc-tags/remove',{...request,reason:'x'}),400,'invalid_request');expect(removeTag).toHaveBeenCalledOnce();
});
it('T116 inspect v2 dispatches independently and preserves identifiers',async()=>{
 const result={status:'succeeded',assignment:'customer',customerName:'Kunde',locationName:null,nfcTagId:ids.project,activeAssignmentId:ids.project};
 const inspectTagV2=vi.fn(async()=>result),inspectTag=vi.fn();const origin=await start({administration:{inspectTagV2,inspectTag} as unknown as BackendApiDependencies['administration']});
 const response=await post(origin,'/v2/administration/nfc-tags/inspect',{expectedMembershipId:ids.membership,canonicalPayload:'nfc:uid:v1:AA'});expect(response.status).toBe(200);expect(await response.json()).toEqual(result);expect(inspectTag).not.toHaveBeenCalled();
});

it('routes setup inspection only to v3 and rejects client-supplied tenant information', async () => {
  const result = {status:'succeeded',cardKind:'sun',nfcTagId:ids.project,activeAssignmentId:null};
  const inspectTagV3 = vi.fn(async () => result), inspectTagV2 = vi.fn(), inspectTag = vi.fn();
  const origin = await start({administration:{inspectTagV3,inspectTagV2,inspectTag} as unknown as BackendApiDependencies['administration']});
  const request = {expectedMembershipId:ids.membership,canonicalPayload:'nfc:uid:v1:AA'};
  const path = '/v3/administration/nfc-tags/inspect';
  const response = await post(origin, path, request);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(result);
  await expectError(await post(origin, path, {...request,organizationId:ids.project}),400,'invalid_request');
  await expectError(await fetch(origin + path, { method:'POST', body:JSON.stringify(request), headers:{
    authorization:'Bearer abc.def.ghi','content-type':'application/json','x-taptime-expected-membership-id':ids.membership,
  }}),400,'invalid_request');
  expect(inspectTagV3).toHaveBeenCalledExactlyOnceWith({...request,accessToken:'abc.def.ghi'});
  expect(inspectTagV2).not.toHaveBeenCalled();
  expect(inspectTag).not.toHaveBeenCalled();
});

it('never falls back to general inspection if the setup capability is missing', async () => {
  const inspectTagV2 = vi.fn(), inspectTag = vi.fn();
  const origin = await start({administration:{inspectTagV2,inspectTag} as unknown as BackendApiDependencies['administration']});
  await expectError(await post(origin,'/v3/administration/nfc-tags/inspect',
    {expectedMembershipId:ids.membership,canonicalPayload:'nfc:uid:v1:AA'}),503,'service_unavailable');
  expect(inspectTagV2).not.toHaveBeenCalled();
  expect(inspectTag).not.toHaveBeenCalled();
});

it.each([
  ['manage','manageCustomer',{action:'deactivate'}, {expectedRowVersion:1}, {expectedRowVersion:0}],
  ['manage','manageCustomer',{action:'rename',displayName:'Neu'}, {expectedRowVersion:2}, {expectedRowVersion:1.5}],
  ['quota','setCustomerQuota',{minutes:null}, {expectedMinutes:30}, {expectedMinutes:31}],
  ['quota','setCustomerQuota',{minutes:60}, {expectedMinutes:null}, {expectedMinutes:'30'}],
] as const)('requires the viewed state on v2 %s and keeps v1 closed (%j, %j)',async(path,method,change,expected,invalid)=>{
  const write=vi.fn(async()=>({status:'stale'}));
  const origin=await start({administration:{[method]:write} as unknown as BackendApiDependencies['administration']});
  const base={expectedMembershipId:ids.membership,commandId:ids.command,customerId:ids.project,...change};
  const url='/v2/administration/customers/'+path;
  const response=await post(origin,url,{...base,...expected});
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({status:'stale'});
  expect(write).toHaveBeenCalledWith({...base,...expected,accessToken:'abc.def.ghi'});
  for(const extra of [{},invalid,{...expected,role:'administrator'}])
    await expectError(await post(origin,url,{...base,...extra}),400,'invalid_request');
  await expectError(await post(origin,'/v1/administration/customers/'+path,{...base,...expected}),400,'invalid_request');
  expect(write).toHaveBeenCalledOnce();
});
