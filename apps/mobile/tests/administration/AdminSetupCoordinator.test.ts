import { describe, expect, it, vi } from 'vitest';
import { TAG_URI } from '../../src/nfc/tagAddress';
import { createCanonicalNfcUidPayload, createTimestamp } from '@taptime/core';
import { AdminSetupCoordinator } from '../../src/administration/AdminSetupCoordinator';
import type { AdminSessionSnapshot, AdminSetupApiPort } from '../../src/administration/contracts';
import type { NfcCaptureLifecyclePort } from '../../src/nfc/RnNfcScanAdapter';

const snapshot: AdminSessionSnapshot = { generation: 1, session: { userId: '10000000-0000-4000-8000-000000000001', membershipId: '20000000-0000-4000-8000-000000000001', organizationId: '30000000-0000-4000-8000-000000000001', role: 'administrator', nfcSetupAvailable: true } };
const projection = { status: 'succeeded' as const, organization: { id: snapshot.session.organizationId, name: 'Taptura' }, customers: [{ id: '40000000-0000-4000-8000-000000000001', displayName: 'Werkstatt', active: true }], nfcTags: [], nextCursor: null };

function setup(role: 'administrator' | 'standortleitung' | 'employee' = 'administrator', nfcSetupAvailable = role !== 'employee') {
  let current = { ...snapshot, session: { ...snapshot.session, role, nfcSetupAvailable } } as AdminSessionSnapshot; let listener: () => void = () => undefined;
  const session = { capture: vi.fn(() => current), isCurrent: vi.fn((candidate: AdminSessionSnapshot) => candidate === current), subscribe: vi.fn((next: () => void) => { listener = next; return () => undefined; }) };
  const nfc = { checkCapability: vi.fn(async () => 'ready' as const), scan: vi.fn(async () => ({ status: 'captured' as const, payload: createCanonicalNfcUidPayload('B55E8B6AEB30'), capturedAt: createTimestamp('2026-07-15T07:00:00.000Z') })), cancelCapture: vi.fn(async () => undefined), stop: vi.fn(async () => undefined) };
  const api: AdminSetupApiPort = {
    readProjection: vi.fn(async () => projection),
    provisionTag: vi.fn(async () => ({ status: 'succeeded' as const, validationFingerprint: 'A1B2C3D4E5F6' })),
    provisionBreakTag: vi.fn(async () => ({ status: 'succeeded' as const, validationFingerprint: 'A1B2C3D4E5F6' })),
  };
  const writer = { write: vi.fn(async (_payload: string, _uri: string): Promise<{ status: 'written' } | { status: 'failed'; reason: 'write_failed' }> => ({ status: 'written' })), cancel: vi.fn(async () => undefined) };
  const coordinator = new AdminSetupCoordinator(session, nfc, api, () => '50000000-0000-4000-8000-000000000001', writer);
  return { coordinator, session, nfc: nfc as typeof nfc & { scanWithTagAction?: NfcCaptureLifecyclePort['scanWithTagAction'] }, api, writer, replace(value: AdminSessionSnapshot) { current = value; listener(); } };
}

describe('AdminSetupCoordinator', () => {
  const provisions = [
    { name: 'work', run: (coordinator: AdminSetupCoordinator) => coordinator.provision(projection.customers[0]!.id, 'Eingang'), method: 'provisionTag' },
    { name: 'break', run: (coordinator: AdminSetupCoordinator) => coordinator.provisionBreak('Pause'), method: 'provisionBreakTag' },
  ] as const;

  it.each(provisions)('keeps iOS setup writing and registration inside the same capture ($name)', async ({ run, method }) => {
    const context = setup(); let open = false; let release!: () => void;
    const closed = new Promise<void>((resolve) => { release = resolve; });
    context.nfc.scanWithTagAction = vi.fn(async (action) => {
      open = true;
      const capture = await context.nfc.scan();
      await action(capture);
      await closed; open = false;
      return capture;
    });
    context.writer.write.mockImplementation(async () => {
      if (!open) throw new Error('iOS has no connected tag outside its session');
      return { status: 'written' };
    });
    await context.coordinator.start(); const pending = run(context.coordinator);
    await vi.waitFor(() => expect(context.writer.write).toHaveBeenCalled());
    expect(context.nfc.scanWithTagAction).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(context.api[method]).toHaveBeenCalled());
    release(); await pending;
    expect(context.api[method]).toHaveBeenCalled();
    expect(open).toBe(false);
  });

  it.each(provisions)('writes the dispatch URI before registering the captured UID ($name)', async ({ run, method }) => {
    const context = setup();
    let finishWrite!: (value: { status: 'written' }) => void;
    context.writer.write.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = resolve; }));
    await context.coordinator.start();
    const pending = run(context.coordinator);
    await vi.waitFor(() => expect(context.writer.write).toHaveBeenCalledWith('nfc:uid:v1:B55E8B6AEB30', TAG_URI, undefined, undefined));
    expect(context.api.provisionTag).not.toHaveBeenCalled();
    expect(context.api.provisionBreakTag).not.toHaveBeenCalled();
    finishWrite({ status: 'written' });
    await pending;
    expect(context.api[method]).toHaveBeenCalledWith(expect.objectContaining({ canonicalPayload: 'nfc:uid:v1:B55E8B6AEB30' }));
    await run(context.coordinator);
    expect(context.writer.write.mock.calls).toEqual([
      ['nfc:uid:v1:B55E8B6AEB30', TAG_URI, undefined, undefined],
      ['nfc:uid:v1:B55E8B6AEB30', TAG_URI, undefined, undefined],
    ]);
  });

  it.each(provisions)('registers nothing and reports tag_write_failed on a write error ($name)', async ({ run }) => {
    const context = setup();
    context.writer.write.mockResolvedValueOnce({ status: 'failed', reason: 'write_failed' });
    await context.coordinator.start();
    await run(context.coordinator);
    expect(context.api.provisionTag).not.toHaveBeenCalled();
    expect(context.api.provisionBreakTag).not.toHaveBeenCalled();
    expect(context.coordinator.getState()).toMatchObject({ status: 'ready', outcome: { status: 'tag_write_failed', reason: 'write_failed' } });
  });

  it.each(provisions)('does not register after cancellation during writing ($name)', async ({ run }) => {
    const context = setup();
    let finishWrite!: (value: { status: 'written' }) => void;
    context.writer.write.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = resolve; }));
    await context.coordinator.start();
    const pending = run(context.coordinator);
    await vi.waitFor(() => expect(context.writer.write).toHaveBeenCalled());
    await context.coordinator.cancel();
    finishWrite({ status: 'written' });
    await pending;
    expect(context.writer.cancel).toHaveBeenCalled();
    expect(context.api.provisionTag).not.toHaveBeenCalled();
    expect(context.api.provisionBreakTag).not.toHaveBeenCalled();
  });

  it.each(provisions)('does not register after membership changes during writing ($name)', async ({ run }) => {
    const context = setup();
    let finishWrite!: (value: { status: 'written' }) => void;
    context.writer.write.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = resolve; }));
    await context.coordinator.start();
    const pending = run(context.coordinator);
    await vi.waitFor(() => expect(context.writer.write).toHaveBeenCalled());
    context.replace({ ...snapshot, generation: 2 });
    finishWrite({ status: 'written' });
    await pending;
    expect(context.api.provisionTag).not.toHaveBeenCalled();
    expect(context.api.provisionBreakTag).not.toHaveBeenCalled();
  });

  it.each(provisions)('maps a thrown write failure without registering ($name)', async ({ run }) => {
    const context = setup();
    context.writer.write.mockRejectedValueOnce(new Error('private native error'));
    await context.coordinator.start();
    await run(context.coordinator);
    expect(context.api.provisionTag).not.toHaveBeenCalled();
    expect(context.api.provisionBreakTag).not.toHaveBeenCalled();
    expect(context.coordinator.getState()).toMatchObject({ outcome: { status: 'tag_write_failed', reason: 'write_failed' } });
    expect(JSON.stringify(context.coordinator.getState())).not.toContain('private');
  });

  it('keeps raw capture private and exposes only the safe fingerprint', async () => {
    const context = setup(); await context.coordinator.start();
    await context.coordinator.provision(projection.customers[0]!.id, 'Eingang');
    expect(context.api.provisionTag).toHaveBeenCalledWith(expect.objectContaining({ canonicalPayload: 'nfc:uid:v1:B55E8B6AEB30' }));
    expect(JSON.stringify(context.coordinator.getState())).not.toContain('nfc:uid');
    expect(JSON.stringify(context.coordinator.getState())).toContain('A1B2C3D4E5F6');
  });

  it('captures one Pausenkarte command without a customer or boundary direction', async () => {
    const context = setup();
    await context.coordinator.start();
    await context.coordinator.provisionBreak('Pause');
    expect(context.api.provisionBreakTag).toHaveBeenCalledWith({
      expectedMembershipId: snapshot.session.membershipId,
      commandId: '50000000-0000-4000-8000-000000000001',
      displayName: 'Pause',
      canonicalPayload: 'nfc:uid:v1:B55E8B6AEB30',
    });
    expect(JSON.stringify(vi.mocked(context.api.provisionBreakTag!).mock.calls[0])).not.toMatch(
      /customer|start|stop/i,
    );
  });

  it.each(['employee', 'standortleitung', 'administrator'] as const)('T060 h: never offers capture without capability (%s)', async (role) => {
    const context = setup(role, false); await context.coordinator.start();
    expect(context.coordinator.getState()).toEqual({ status: 'not_authorized' });
    await context.coordinator.provision(projection.customers[0]!.id, 'Eingang'); expect(context.nfc.scan).not.toHaveBeenCalled();
  });

  it.each(provisions)('T060 h: Standortleitung can provision $name with capability', async ({ run, method }) => {
    const context = setup('standortleitung', true);
    await context.coordinator.start();
    await run(context.coordinator);
    expect(context.api[method]).toHaveBeenCalled();
    expect(context.coordinator.getState()).toMatchObject({ status: 'ready', outcome: { status: 'tag_provisioned' } });
  });

  it('invalidates an in-flight operation when exact Membership changes', async () => {
    const context = setup(); let resolve!: (value: Awaited<ReturnType<AdminSetupApiPort['provisionTag']>>) => void;
    vi.mocked(context.api.provisionTag).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await context.coordinator.start(); const provisioning = context.coordinator.provision(projection.customers[0]!.id, 'Eingang');
    await vi.waitFor(() => expect(context.api.provisionTag).toHaveBeenCalled());
    context.replace({ ...snapshot, generation: 2, session: { ...snapshot.session, membershipId: '60000000-0000-4000-8000-000000000001' } });
    resolve({ status: 'succeeded', validationFingerprint: 'A1B2C3D4E5F6' }); await provisioning;
    expect(JSON.stringify(context.coordinator.getState())).not.toContain('A1B2C3D4E5F6');
  });

  it.each([
    [{ status: 'authority_rejected' as const }, 'session_rejected'],
    [{ status: 'tag_payload_already_registered' as const }, 'tag_already_registered'],
    [{ status: 'assignment_target_unavailable' as const }, 'customer_unavailable'],
    [{ status: 'invalid_request' as const }, 'invalid_input'],
    [{ status: 'command_id_conflict' as const }, 'request_failed'],
    [{ status: 'transient_failure' as const }, 'request_failed'],
    [{ status: 'unavailable' as const }, 'request_failed'],
  ])('maps a safe administration error %# to %s without exposing capture data', async (result, expected) => {
    const context = setup();
    vi.mocked(context.api.provisionTag).mockResolvedValueOnce(result);
    await context.coordinator.start();

    await context.coordinator.provision(projection.customers[0]!.id, 'Eingang');

    expect(context.coordinator.getState()).toEqual(result.status==='authority_rejected'?{status:'inactive'}:{
      status: 'ready', projection: {
        organization: projection.organization,
        customers: projection.customers,
        nfcTags: projection.nfcTags,
        nextCursor: null,
      }, outcome: { status: expected },
      ...(result.status === 'unavailable' || result.status === 'transient_failure' ? {pendingTag:{customerId:projection.customers[0]!.id,displayName:'Eingang'}} : {}),
    });
    expect(JSON.stringify(context.coordinator.getState())).not.toContain('nfc:uid');
  });

  it('loads and merges exactly one bounded cursor page', async () => {
    const context = setup();
    const cursor = 'v1:c:40000000-0000-4000-8000-000000000001';
    vi.mocked(context.api.readProjection).mockResolvedValueOnce({ ...projection, nextCursor: cursor });
    await context.coordinator.start();
    vi.mocked(context.api.readProjection).mockResolvedValueOnce({
      ...projection,
      customers: [{ id: '40000000-0000-4000-8000-000000000002', displayName: 'Lager', active: true }],
      nextCursor: null,
    });

    await context.coordinator.loadMore();

    expect(context.api.readProjection).toHaveBeenLastCalledWith(snapshot.session.membershipId, cursor);
    expect(context.coordinator.getState()).toEqual({
      status: 'ready', outcome: null,
      projection: {
        organization: projection.organization,
        customers: [...projection.customers, { id: '40000000-0000-4000-8000-000000000002', displayName: 'Lager', active: true }],
        nfcTags: [],
        nextCursor: null,
      },
    });
  });

  it('fails closed for cross-Organization or duplicate pagination data', async () => {
    const cursor = 'v1:c:40000000-0000-4000-8000-000000000001';
    const invalidPages = [
      {
        ...projection,
        organization: { id: '30000000-0000-4000-8000-000000000002', name: 'Andere Organisation' },
        customers: [{ id: '40000000-0000-4000-8000-000000000002', displayName: 'Lager', active: true }],
        nextCursor: null,
      },
      {
        ...projection,
        nextCursor: null,
      },
    ];

    for (const invalidPage of invalidPages) {
      const context = setup();
      vi.mocked(context.api.readProjection).mockResolvedValueOnce({ ...projection, nextCursor: cursor });
      await context.coordinator.start();
      vi.mocked(context.api.readProjection).mockResolvedValueOnce(invalidPage);

      await context.coordinator.loadMore();

      expect(context.coordinator.getState()).toEqual({
        status: 'ready',
        projection: {
          organization: projection.organization,
          customers: projection.customers,
          nfcTags: projection.nfcTags,
          nextCursor: cursor,
        },
        outcome: { status: 'request_failed' },
      });
    }
  });
});

it('T100 checks a tag without writing it or registering a time/assignment',async()=>{
  const context=setup();
  context.api.inspectTag=vi.fn(async()=>({status:'succeeded' as const,assignment:'customer' as const,customerName:'Werkstatt',locationName:'Nord',nfcTagId:'card',activeAssignmentId:'assignment'}));
  await context.coordinator.start();
  await context.coordinator.inspectTag();
  expect(context.nfc.scan).toHaveBeenCalledOnce();
  expect(context.writer.write).not.toHaveBeenCalled();
  expect(context.api.provisionTag).not.toHaveBeenCalled();
  expect(context.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_checked',assignment:'customer',customerName:'Werkstatt',locationName:'Nord'}});
});

it.each(['cancel','refresh'] as const)('T100 confirms management after %s without losing authority',async navigation=>{
 const context=setup();let finish!:(value:{status:'succeeded'})=>void;
 context.api.manageCustomer=vi.fn(()=>new Promise<{status:'succeeded'}>(resolve=>{finish=resolve;}));
 await context.coordinator.start();
 const pending=context.coordinator.manageCustomer(projection.customers[0]!.id,{action:'deactivate'});
 await vi.waitFor(()=>expect(context.api.manageCustomer).toHaveBeenCalledOnce());
 await context.coordinator[navigation]();
 finish({status:'succeeded'});
 expect(await pending).toEqual({status:'succeeded'});
 expect(context.api.readProjection).toHaveBeenCalledTimes(3);
});
it('T100 rejects management replies after a real session change',async()=>{
 const context=setup();let finish!:(value:{status:'succeeded'})=>void;
 context.api.manageCustomer=vi.fn(()=>new Promise<{status:'succeeded'}>(resolve=>{finish=resolve;}));
 await context.coordinator.start();
 const pending=context.coordinator.manageCustomer(projection.customers[0]!.id,{action:'deactivate'});
 await vi.waitFor(()=>expect(context.api.manageCustomer).toHaveBeenCalledOnce());
 context.replace({...snapshot,generation:2});
 finish({status:'succeeded'});
 expect(await pending).toEqual({status:'forbidden'});
});
it('T100 confirms management without cancelling a concurrent tag capture',async()=>{
 const context=setup();let finish!:(value:{status:'succeeded'})=>void,scan!:()=>void;
 context.api.manageCustomer=vi.fn(()=>new Promise<{status:'succeeded'}>(resolve=>{finish=resolve;}));
 context.nfc.scan.mockImplementationOnce(async()=>{await new Promise<void>(resolve=>{scan=resolve;});return {status:'captured',payload:createCanonicalNfcUidPayload('AA'),capturedAt:createTimestamp('2026-07-15T07:00:00.000Z')};});
 await context.coordinator.start();
 const pending=context.coordinator.manageCustomer(projection.customers[0]!.id,{action:'rename',displayName:'Neu'});
 await vi.waitFor(()=>expect(context.api.manageCustomer).toHaveBeenCalledOnce());
 const capture=context.coordinator.provisionBreak('Pause');
 await vi.waitFor(()=>expect(context.nfc.scan).toHaveBeenCalledOnce());
 finish({status:'succeeded'});
 expect(await pending).toEqual({status:'succeeded'});
 expect(context.coordinator.getState().status).toBe('capturing');
 scan();await capture;
 expect(context.api.provisionBreakTag).toHaveBeenCalledOnce();
});

it('T100 refreshes a deferred management projection after a read-only tag check',async()=>{
 const context=setup();let finish!:(value:{status:'succeeded'})=>void,scan!:()=>void;
 context.api.manageCustomer=vi.fn(()=>new Promise<{status:'succeeded'}>(resolve=>{finish=resolve;}));
 context.api.inspectTag=vi.fn(async()=>({status:'succeeded' as const,assignment:'unassigned' as const,customerName:null,locationName:null,nfcTagId:null,activeAssignmentId:null}));
 context.nfc.scan.mockImplementationOnce(async()=>{await new Promise<void>(resolve=>{scan=resolve;});return {status:'captured',payload:createCanonicalNfcUidPayload('AA'),capturedAt:createTimestamp('2026-07-15T07:00:00.000Z')};});
 await context.coordinator.start();
 const pending=context.coordinator.manageCustomer(projection.customers[0]!.id,{action:'deactivate'});
 await vi.waitFor(()=>expect(context.api.manageCustomer).toHaveBeenCalledOnce());
 const capture=context.coordinator.inspectTag();
 await vi.waitFor(()=>expect(context.nfc.scan).toHaveBeenCalledOnce());
 finish({status:'succeeded'});expect(await pending).toEqual({status:'succeeded'});
 vi.mocked(context.api.readProjection).mockResolvedValueOnce({...projection,customers:[]});
 scan();await capture;
 await vi.waitFor(()=>expect(context.coordinator.getState()).toMatchObject({status:'ready',projection:{customers:[]},outcome:{status:'tag_checked'}}));
 expect(context.writer.write).not.toHaveBeenCalled();
});

it.each(['provisionTag','provisionBreakTag'] as const)('T112 a sent %s wins cancellation and refresh',async method=>{
 const c=setup();let reply!:(value:any)=>void;
 vi.mocked(c.api[method]!).mockImplementationOnce(()=>new Promise(resolve=>{reply=resolve;}));
 await c.coordinator.start();
 const pending=method==='provisionTag'?c.coordinator.provision(projection.customers[0]!.id,'Eingang'):c.coordinator.provisionBreak('Pause');
 await vi.waitFor(()=>expect(c.api[method]).toHaveBeenCalled());
 await c.coordinator.cancel();await c.coordinator.refresh();
 expect(c.coordinator.getState()).toMatchObject({status:'submitting'});
 reply({status:'succeeded',validationFingerprint:'A1B2C3D4E5F6'});await pending;
 expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_provisioned'}});
 await c.coordinator.cancel();await c.coordinator.refresh();
 expect(c.coordinator.getState()).toMatchObject({outcome:{status:'tag_provisioned'}});
});
it('T112 retries an uncertain registration with the same ID, locks its inputs and does not capture another card',async()=>{
 const c=setup(); const ids=vi.fn().mockReturnValueOnce('first').mockReturnValue('second');
 const coordinator=new AdminSetupCoordinator(c.session,c.nfc,c.api,ids,c.writer);
 vi.mocked(c.api.provisionTag).mockResolvedValueOnce({status:'unavailable'});
 await coordinator.start();await coordinator.provision(projection.customers[0]!.id,'Eingang');
 expect(coordinator.getState()).toMatchObject({pendingTag:{customerId:projection.customers[0]!.id,displayName:'Eingang'}});
 await coordinator.provision(projection.customers[0]!.id,'Different');
 expect(c.api.provisionTag).toHaveBeenCalledOnce();
 await coordinator.provision(projection.customers[0]!.id,'Eingang');
 expect(vi.mocked(c.api.provisionTag).mock.calls.map(([command])=>command.commandId)).toEqual(['first','first']);
 expect(c.nfc.scan).toHaveBeenCalledOnce();
 expect(coordinator.getState()).not.toHaveProperty('pendingTag');
});
it('T112 checks online before opening NFC',async()=>{
 const c=setup(); const coordinator=new AdminSetupCoordinator(c.session,c.nfc,c.api,()=> 'id',c.writer,async()=>false);
 await coordinator.start();await coordinator.provisionBreak('Pause');
 expect(c.nfc.scan).not.toHaveBeenCalled();expect(c.writer.write).not.toHaveBeenCalled();
 expect(coordinator.getState()).toMatchObject({outcome:{status:'setup_offline'}});
});
it('T112 a failed list refresh after navigation cannot erase a confirmed registration',async()=>{
 const c=setup();await c.coordinator.start();await c.coordinator.provisionBreak('Pause');
 vi.mocked(c.api.readProjection).mockResolvedValueOnce({status:'unavailable'});
 await c.coordinator.cancel();
 expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_provisioned'}});
 vi.mocked(c.api.readProjection).mockRejectedValueOnce(new Error('network'));
 await c.coordinator.refresh();
 expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_provisioned'}});
});
it('T112 review: switches account immediately while the old sent command and native close are pending',async()=>{
 const c=setup();const feedback={perform:vi.fn(async()=>{})};
 const coordinator=new AdminSetupCoordinator(c.session,c.nfc,c.api,()=> 'cmd',c.writer,async()=>true,feedback);
 let reply!:(value:Awaited<ReturnType<AdminSetupApiPort['provisionTag']>>)=>void;
 vi.mocked(c.api.provisionTag).mockImplementationOnce(()=>new Promise(resolve=>{reply=resolve;}));
 await coordinator.start();const pending=coordinator.provision(projection.customers[0]!.id,'Eingang');
 await vi.waitFor(()=>expect(c.api.provisionTag).toHaveBeenCalled());
 c.nfc.cancelCapture.mockReturnValueOnce(new Promise(()=>{}));
 vi.mocked(c.api.readProjection).mockResolvedValueOnce({...projection,organization:{id:'new-org',name:'New'},customers:[]});
 c.replace({...snapshot,generation:2,session:{...snapshot.session,membershipId:'new-member',organizationId:'new-org',userId:'new-user'}});
 expect(JSON.stringify(coordinator.getState())).not.toContain('Werkstatt');
 expect(coordinator.getState()).not.toHaveProperty('pendingTag');
 await vi.waitFor(()=>expect(coordinator.getState()).toMatchObject({status:'ready',projection:{organization:{id:'new-org'}}}));
 reply({status:'succeeded',validationFingerprint:'OLD-RECEIPT'});await pending;
 expect(JSON.stringify(coordinator.getState())).not.toMatch(/Werkstatt|OLD-RECEIPT/);
 expect(feedback.perform).not.toHaveBeenCalled();
});
it('T112 review: retains the uncertain command privately across missing context and restores only its identity',async()=>{
 const c=setup();const ids=vi.fn().mockReturnValueOnce('cmd-1').mockReturnValue('cmd-2');
 const coordinator=new AdminSetupCoordinator(c.session,c.nfc,c.api,ids,c.writer);
 vi.mocked(c.api.provisionTag).mockResolvedValueOnce({status:'unavailable'});
 await coordinator.start();await coordinator.provision(projection.customers[0]!.id,'Eingang');
 c.replace(null as unknown as AdminSessionSnapshot);
 await vi.waitFor(()=>expect(coordinator.getState()).toEqual({status:'inactive'}));
 c.replace({...snapshot,generation:2});
 await vi.waitFor(()=>expect(coordinator.getState()).toMatchObject({status:'ready',pendingTag:{displayName:'Eingang'}}));
 await coordinator.provision(projection.customers[0]!.id,'Eingang');
 expect(vi.mocked(c.api.provisionTag).mock.calls.map(([command])=>command.commandId)).toEqual(['cmd-1','cmd-1']);
 expect(c.nfc.scan).toHaveBeenCalledOnce();
});
it('T112 review: a receipt arriving without context stays private and reappears for the same identity',async()=>{
 const c=setup();let reply!:(value:Awaited<ReturnType<AdminSetupApiPort['provisionTag']>>)=>void;
 vi.mocked(c.api.provisionTag).mockImplementationOnce(()=>new Promise(resolve=>{reply=resolve;}));
 await c.coordinator.start();const pending=c.coordinator.provision(projection.customers[0]!.id,'Eingang');
 await vi.waitFor(()=>expect(c.api.provisionTag).toHaveBeenCalled());
 c.replace(null as unknown as AdminSessionSnapshot);
 await vi.waitFor(()=>expect(c.coordinator.getState()).toEqual({status:'inactive'}));
 reply({status:'succeeded',validationFingerprint:'RECEIPT'});await pending;
 expect(c.coordinator.getState()).toEqual({status:'inactive'});
 c.replace({...snapshot,generation:3});
 await vi.waitFor(()=>expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_provisioned',validationFingerprint:'RECEIPT'}}));
 expect(c.coordinator.getState()).not.toHaveProperty('pendingTag');
 c.replace({...snapshot,generation:3});
 await vi.waitFor(()=>expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:null}));
});

it('T116 removal refreshes projection and reuses a command after uncertain transport',async()=>{
 const c=setup();c.api.removeTag=vi.fn().mockResolvedValueOnce({status:'unavailable'}).mockResolvedValue({status:'succeeded',removedAt:new Date().toISOString()});await c.coordinator.start();
 expect(await c.coordinator.removeTag('tag','assignment')).toEqual({status:'unavailable'});expect(await c.coordinator.removeTag('tag','assignment')).toMatchObject({status:'succeeded'});
 expect(c.api.removeTag).toHaveBeenCalledTimes(2);expect(vi.mocked(c.api.removeTag).mock.calls[0]).toEqual(vi.mocked(c.api.removeTag).mock.calls[1]);expect(c.api.readProjection).toHaveBeenCalledTimes(2);
});
it('T117 inspect leaves an unloaded card outside the paged list',async()=>{
 const c=setup();const tag={id:'card',displayName:'Eingang',validationFingerprint:'AAAAAAAAAAAA',assignmentState:'assigned' as const,assignmentType:'work' as const,targetCustomerId:projection.customers[0]!.id,activeAssignmentId:'assignment'};
 c.api.inspectTag=vi.fn<NonNullable<AdminSetupApiPort['inspectTag']>>(async()=>({status:'succeeded',assignment:'customer',customerName:'Werkstatt',locationName:null,nfcTagId:'card',activeAssignmentId:'assignment'}));
 vi.mocked(c.api.readProjection).mockResolvedValueOnce({...projection,nextCursor:'next'}).mockResolvedValueOnce({...projection,nextCursor:'next'}).mockResolvedValueOnce({...projection,customers:[],nfcTags:[tag]});await c.coordinator.start();await c.coordinator.inspectTag();
 expect(c.coordinator.getState()).toMatchObject({status:'ready',projection:{nfcTags:[]},outcome:{status:'tag_checked',nfcTagId:'card',activeAssignmentId:'assignment'}});expect(c.api.readProjection).toHaveBeenCalledTimes(1);
});

it('T116 keeps confirmed removal visible if the list refresh fails',async()=>{
 const c=setup();const tag={id:'card',displayName:'Eingang',validationFingerprint:'AAAAAAAAAAAA',assignmentState:'assigned' as const,assignmentType:'work' as const,targetCustomerId:projection.customers[0]!.id,activeAssignmentId:'assignment'};
 c.api.removeTag=vi.fn<NonNullable<AdminSetupApiPort['removeTag']>>(async()=>({status:'succeeded',removedAt:new Date().toISOString()}));
 vi.mocked(c.api.readProjection).mockResolvedValueOnce({...projection,nfcTags:[tag]}).mockRejectedValueOnce(new Error('offline'));await c.coordinator.start();
 expect(await c.coordinator.removeTag('card','assignment')).toMatchObject({status:'succeeded'});expect(c.coordinator.getState()).toMatchObject({status:'ready',projection:{nfcTags:[{id:'card',assignmentState:'unassigned',activeAssignmentId:null}]}});
});
it('T116 rejects a late removal response after the session changes',async()=>{
 const c=setup();let finish!:(value:{status:'succeeded';removedAt:string})=>void;c.api.removeTag=vi.fn(()=>new Promise<{status:'succeeded';removedAt:string}>(resolve=>{finish=resolve;}));await c.coordinator.start();
 const pending=c.coordinator.removeTag('card','assignment');await vi.waitFor(()=>expect(c.api.removeTag).toHaveBeenCalledOnce());c.replace({...snapshot,generation:2,session:{...snapshot.session,membershipId:'other',role:'employee',nfcSetupAvailable:false}});finish({status:'succeeded',removedAt:new Date().toISOString()});expect(await pending).toEqual({status:'forbidden'});expect(c.coordinator.getState().status).toBe('not_authorized');
});

it('T117 inspect does not reload a complete cached projection',async()=>{
 const c=setup();const tag={id:'new-card',displayName:'Neuer Eingang',validationFingerprint:'AAAAAAAAAAAA',assignmentState:'assigned' as const,assignmentType:'work' as const,targetCustomerId:projection.customers[0]!.id,activeAssignmentId:'new-assignment'};
 c.api.inspectTag=vi.fn<NonNullable<AdminSetupApiPort['inspectTag']>>(async()=>({status:'succeeded',assignment:'customer',customerName:'Werkstatt',locationName:null,nfcTagId:tag.id,activeAssignmentId:tag.activeAssignmentId}));
 vi.mocked(c.api.readProjection).mockResolvedValueOnce(projection).mockResolvedValueOnce({...projection,nfcTags:[tag]});
 await c.coordinator.start();await c.coordinator.inspectTag();
 expect(c.api.readProjection).toHaveBeenCalledTimes(1);expect(c.api.readProjection).toHaveBeenLastCalledWith(snapshot.session.membershipId,null);
 expect(c.coordinator.getState()).toMatchObject({status:'ready',projection:{nfcTags:[]},outcome:{status:'tag_checked',nfcTagId:tag.id,activeAssignmentId:tag.activeAssignmentId}});
});

it('T116b consumes a displayed receipt before later session notifications',async()=>{
 const c=setup(); await c.coordinator.start();
 await c.coordinator.provision(projection.customers[0]!.id,'Karte');
 expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_provisioned'}});
 c.replace({...snapshot,generation:2});
 await vi.waitFor(()=>expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:null}));
 c.replace({...snapshot,generation:3});
 await vi.waitFor(()=>expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:null}));
});

it.each(['succeeded','unavailable'] as const)('T116b retains a private receipt through overlapping restoration reads (%s)',async reload=>{
 const c=setup();let reply!:(value:Awaited<ReturnType<AdminSetupApiPort['provisionTag']>>)=>void;
 vi.mocked(c.api.provisionTag).mockImplementationOnce(()=>new Promise(resolve=>{reply=resolve;}));
 await c.coordinator.start();const pending=c.coordinator.provision(projection.customers[0]!.id,'Eingang');
 await vi.waitFor(()=>expect(c.api.provisionTag).toHaveBeenCalledOnce());
 c.replace(null as unknown as AdminSessionSnapshot);
 await vi.waitFor(()=>expect(c.coordinator.getState()).toEqual({status:'inactive'}));
 reply({status:'succeeded',validationFingerprint:'RECEIPT'});await pending;
 const displayed:unknown[]=[];
 c.coordinator.subscribe(()=>{const state=c.coordinator.getState();if(state.status==='ready'&&state.outcome?.status==='tag_provisioned')displayed.push(state.outcome);});
 let finish!:(value:typeof projection)=>void;
 const delayed=new Promise<typeof projection>(resolve=>{finish=resolve;});
 vi.mocked(c.api.readProjection).mockImplementationOnce(()=>delayed).mockResolvedValueOnce(reload==='succeeded'?projection:{status:'unavailable'});
 c.replace({...snapshot,generation:2});
 await vi.waitFor(()=>expect(c.api.readProjection).toHaveBeenCalledTimes(2));
 expect(c.coordinator.getState().status).toBe('loading');
 c.replace({...snapshot,generation:3});
 await vi.waitFor(()=>expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_provisioned',validationFingerprint:'RECEIPT'}}));
 finish(projection);await delayed;await Promise.resolve();
 expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_provisioned',validationFingerprint:'RECEIPT'}});
 expect(displayed).toHaveLength(1);
 c.replace({...snapshot,generation:4});
 await vi.waitFor(()=>expect(c.coordinator.getState()).toMatchObject({status:'ready',outcome:null}));
 expect(displayed).toHaveLength(1);
});

it('T117: inspect retains removal IDs without reading any list page',async()=>{
  const context=setup();await context.coordinator.start();
  vi.mocked(context.api.readProjection).mockClear();
  context.api.inspectTag=vi.fn().mockResolvedValue({status:'succeeded',assignment:'customer',customerName:'Außerhalb',locationName:null,nfcTagId:'60000000-0000-4000-8000-000000000001',activeAssignmentId:'70000000-0000-4000-8000-000000000001'});
  await context.coordinator.inspectTag();
  expect(context.api.readProjection).not.toHaveBeenCalled();
  expect(context.coordinator.getState()).toMatchObject({status:'ready',outcome:{status:'tag_checked',nfcTagId:'60000000-0000-4000-8000-000000000001'}});
});

it('T117: authority rejection discards a private tag receipt and its fallback projection',async()=>{
 const c=setup();let reply!:(value:Awaited<ReturnType<AdminSetupApiPort['provisionTag']>>)=>void;
 vi.mocked(c.api.provisionTag).mockImplementationOnce(()=>new Promise(resolve=>{reply=resolve;}));
 await c.coordinator.start();const pending=c.coordinator.provision(projection.customers[0]!.id,'Eingang');
 await vi.waitFor(()=>expect(c.api.provisionTag).toHaveBeenCalledOnce());
 c.replace(null as unknown as AdminSessionSnapshot);reply({status:'succeeded',validationFingerprint:'RECEIPT'});await pending;
 vi.mocked(c.api.readProjection).mockResolvedValueOnce({status:'authority_rejected'}).mockResolvedValueOnce({status:'unavailable'});
 c.replace({...snapshot,generation:2});await vi.waitFor(()=>expect(c.api.readProjection).toHaveBeenCalledTimes(2));
 await vi.waitFor(()=>expect(c.coordinator.getState()).toEqual({status:'inactive'}));
 c.replace({...snapshot,generation:3});await vi.waitFor(()=>expect(c.api.readProjection).toHaveBeenCalledTimes(3));
 await Promise.resolve();expect(c.coordinator.getState()).toEqual({status:'inactive'});
});

it('T117: authority rejection after registration discards the displayed receipt',async()=>{
 const c=setup();await c.coordinator.start();
 vi.mocked(c.api.readProjection).mockResolvedValueOnce({status:'authority_rejected'}).mockResolvedValueOnce({status:'unavailable'});
 await c.coordinator.provision(projection.customers[0]!.id,'Eingang');
 expect(c.coordinator.getState()).toEqual({status:'inactive'});
 c.replace({...snapshot,generation:2});
 await vi.waitFor(()=>expect(c.api.readProjection).toHaveBeenCalledTimes(3));
 expect(c.coordinator.getState()).toEqual({status:'inactive'});
});
