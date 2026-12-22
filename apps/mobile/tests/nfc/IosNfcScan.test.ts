import { proof, file } from './sunFixture';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createTimestamp } from '@taptime/core';

const { manager, errors, listeners, alert, diagnostic } = vi.hoisted(() => ({
  manager: { isoDepHandler: { transceive: vi.fn() }, start: vi.fn(), isSupported: vi.fn(), isEnabled: vi.fn(), requestTechnology: vi.fn(),
    getTag: vi.fn(), cancelTechnologyRequest: vi.fn(), setAlertMessageIOS: vi.fn(), invalidateSessionWithErrorIOS: vi.fn(), restartTechnologyRequestIOS: vi.fn(), setEventListener: vi.fn(),
    registerTagEvent: vi.fn(), unregisterTagEvent: vi.fn() },
  errors: { UserCancel: class extends Error {}, Timeout: class extends Error {}, TagConnectionLost: class extends Error {}, RetryExceeded: class extends Error {}, TagResponseError: class extends Error {}, TagNotConnected: class extends Error {}, TagUpdateFailure: class extends Error {}, TagNotWritable: class extends Error {} },
  alert: vi.fn(), diagnostic: vi.fn(),
  listeners: new Map<string, ((value: unknown) => void) | null>(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Alert: { alert } }));
vi.mock('../../src/nfc/IosNfcDiagnostics', () => ({ recordNfcDiagnostic: diagnostic }));
vi.mock('react-native-nfc-manager', () => ({ default: manager, NfcTech: { MifareIOS: 'mifare', IsoDep: 'IsoDep' },
  NfcEvents: { SessionClosed: 'closed', DiscoverTag: 'discover' }, NfcError: errors }));
import { RnNfcScanAdapter, normalizeTag } from '../../src/nfc/RnNfcScanAdapter';
import { AdminSetupCoordinator } from '../../src/administration/AdminSetupCoordinator';
import type { AdminSessionSnapshot, AdminSetupApiPort } from '../../src/administration/contracts';
import { ExclusiveNfcCaptureArbiter } from '../../src/nfc/ExclusiveNfcCaptureArbiter';

const capturedAt = createTimestamp('2026-09-23T10:00:00.000Z');
const tag = { id: '0400A1b2C3d4E5', type: 'mifare', ndefMessage: [] };
function adapter(timeoutMilliseconds = 20_000) { return new RnNfcScanAdapter({ platform: 'ios', captureTimestamp: () => capturedAt, timeoutMilliseconds }); }
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function close(error: unknown = null) { listeners.get('closed')?.(error); }

beforeEach(() => {
  vi.resetAllMocks(); listeners.clear();
  manager.setAlertMessageIOS.mockResolvedValue(undefined);
  manager.restartTechnologyRequestIOS.mockResolvedValue('mifare');
  manager.invalidateSessionWithErrorIOS.mockImplementation(async () => { queueMicrotask(() => close()); });
  manager.start.mockResolvedValue(undefined); manager.isSupported.mockResolvedValue(true);
  manager.requestTechnology.mockResolvedValue('mifare'); manager.getTag.mockResolvedValue(tag);
  manager.setEventListener.mockImplementation((name, listener) => { listeners.set(name, listener); });
  // One allowed ordering; delayed/early/missing closure are exercised separately below.
  manager.cancelTechnologyRequest.mockImplementation(async () => { queueMicrotask(() => close()); });
});
afterEach(() => vi.useRealTimers());

describe('iOS explicit tag reader', () => {
  it('retains a completed iPhone read when the view closes during native cleanup', async () => {
    const reader = new ExclusiveNfcCaptureArbiter(adapter()).scope('lifecycle');
    const cleanup = deferred<void>();
    manager.cancelTechnologyRequest.mockReturnValueOnce(cleanup.promise);
    manager.getTag.mockResolvedValueOnce({id:'04AABBCC'});
    const reading = reader.scan();
    await vi.waitFor(() => expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce());
    const leaving = reader.cancelCapture();
    close();
    cleanup.resolve();
    await leaving;
    expect(await reading).toEqual({status:'captured',payload:'nfc:uid:v1:04AABBCC',capturedAt});
  });

  it('T179 timestamps the connection before getTag crosses midnight in Berlin', async () => {
    const connected = createTimestamp('2026-12-20T22:59:59.999Z');
    let now = capturedAt;
    const reader = new RnNfcScanAdapter({platform:'ios', captureTimestamp: () => now});
    manager.requestTechnology.mockImplementationOnce(async () => { now = connected; return 'mifare'; });
    manager.getTag.mockImplementationOnce(async () => {
      now = createTimestamp('2026-12-20T23:00:00.001Z');
      return tag;
    });
    expect(await reader.scan()).toMatchObject({status:'captured',capturedAt:connected});
  });

  it('reads the SUN file on the same connected ISO 7816 session before closing it', async () => {
    manager.getTag.mockResolvedValue({ ...tag, tech: 'IsoDep' });
    manager.isoDepHandler.transceive.mockImplementation(async (apdu: number[]) => {
      expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
      if (apdu[1] === 0xa4) return [0x90,0];
      expect(apdu).toEqual([0x90,0xad,0,0,7,2,apdu[6],0,0,apdu[9],0,0,0]);
      return [...file.slice(apdu[6],apdu[6]+apdu[9]),0x91,0];
    });
    expect(await adapter().scan()).toEqual({status:'captured',payload:'nfc:uid:v1:0400A1B2C3D4E5',capturedAt,sunProof:proof});
    expect(manager.requestTechnology).toHaveBeenCalledOnce();
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(proof.e);
  });
  it('puts the second-tap instruction on the system sheet above the app',async () => {
    const arbiter = new ExclusiveNfcCaptureArbiter(adapter());
    expect(arbiter.scope('administration').readAgain).toBeUndefined();
    expect((await arbiter.scope('lifecycle').readAgain!()).status).toBe('captured');
    expect(manager.requestTechnology).toHaveBeenCalledExactlyOnceWith(['IsoDep','mifare'],{
      alertMessage:'Kein Netz. Halte die Karte noch einmal kurz an dein iPhone.',
    });
  });
  it('checks TagReader support without opening a session or asking Android isEnabled', async () => {
    await expect(adapter().checkCapability()).resolves.toBe('ready');
    expect(manager.isSupported).toHaveBeenCalledWith('mifare');
    expect(manager.requestTechnology).not.toHaveBeenCalled();
    expect(manager.registerTagEvent).not.toHaveBeenCalled();
    expect(manager.isEnabled).not.toHaveBeenCalled();
  });
  it('returns identical canonical evidence to Android, preserving leading zero bytes and ignoring NDEF', async () => {
    const ios = await adapter().scan();
    expect(ios).toEqual(normalizeTag(tag, capturedAt));
    expect(ios).toEqual({ status: 'captured', payload: 'nfc:uid:v1:0400A1B2C3D4E5', capturedAt });
    expect(manager.requestTechnology).toHaveBeenCalledWith(['IsoDep', 'mifare'], { alertMessage: 'Halte dein iPhone an die Karte.' });
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
    expect(listeners.get('closed')).toBeNull();
  });
  it.each([undefined, '', '04:00', '004'])('rejects malformed UID %s without another identity', async (id) => {
    manager.getTag.mockResolvedValue({ ...tag, id });
    await expect(adapter().scan()).resolves.toEqual({ status: 'unreadable' });
  });
  it('does not request a session on unsupported devices', async () => {
    manager.isSupported.mockResolvedValue(false);
    const nfc = adapter();
    await expect(nfc.checkCapability()).resolves.toBe('not_supported');
    await expect(nfc.scan()).resolves.toEqual({ status: 'unavailable' });
    expect(manager.requestTechnology).not.toHaveBeenCalled();
  });
  it.each([['cancelled', () => new errors.UserCancel()], ['timed_out', () => new errors.Timeout()]] as const)
    ('maps native %s and accepts a later session', async (status, makeError) => {
      manager.requestTechnology.mockImplementationOnce(async () => { const error = makeError(); close(status === 'cancelled' ? null : error); throw error; });
      const nfc = adapter();
      await expect(nfc.scan()).resolves.toEqual({ status });
      await expect(nfc.scan()).resolves.toMatchObject({ status: 'captured' });
    });
  it('cancels before a pending start finishes without opening a late session', async () => {
    const start = deferred<void>(); manager.start.mockReturnValue(start.promise);
    const nfc = adapter(); const result = nfc.scan();
    await vi.waitFor(() => expect(manager.start).toHaveBeenCalled());
    const cancellation = nfc.cancelCapture(); start.resolve(); await cancellation;
    await expect(result).resolves.toEqual({ status: 'cancelled' });
    expect(manager.requestTechnology).not.toHaveBeenCalled();
  });
  it.each([['cancelled', () => new errors.UserCancel()], ['timed_out', () => new errors.Timeout()]] as const)
    ('preserves %s when the native request rejects before SessionClosed and cleanup finds no session', async (status, makeError) => {
      manager.requestTechnology.mockRejectedValueOnce(makeError());
      manager.cancelTechnologyRequest.mockRejectedValueOnce(new Error('Not even registered'));
      const nfc = adapter(); const result = nfc.scan();
      let done = false; void result.then(() => { done = true; });
      await vi.waitFor(() => expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce());
      expect(done).toBe(false);
      await expect(nfc.scan()).resolves.toEqual({ status: 'unavailable' });
      close(status === 'cancelled' ? null : makeError());
      await expect(result).resolves.toEqual({ status });
      await expect(nfc.scan()).resolves.toMatchObject({ status: 'captured' });
    });
  it('withholds a captured result if its native cleanup fails', async () => {
    manager.cancelTechnologyRequest.mockRejectedValueOnce(new Error('bridge failure'));
    const nfc = adapter(); const result = nfc.scan();
    await vi.waitFor(() => expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce());
    close();
    await expect(result).resolves.toEqual({ status: 'unavailable' });
  });
  it('times out an open reader and drains the request before allowing reuse', async () => {
    vi.useFakeTimers(); const request = deferred<string>();
    manager.requestTechnology.mockReturnValueOnce(request.promise);
    manager.cancelTechnologyRequest.mockImplementationOnce(async () => { request.reject(new errors.UserCancel()); queueMicrotask(() => close()); });
    const nfc = adapter(100); const result = nfc.scan();
    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toEqual({ status: 'timed_out' });
    await expect(nfc.scan()).resolves.toMatchObject({ status: 'captured' });
  });
  it('delivers the capture before a SessionClosed delayed by three seconds, holding native ownership', async () => {
    vi.useFakeTimers();
    manager.cancelTechnologyRequest.mockImplementationOnce(async () => { setTimeout(() => close(), 3_000); });
    const nfc = adapter(); const arbiter = new ExclusiveNfcCaptureArbiter(nfc);
    const first = arbiter.scope('lifecycle').scan();
    let outcome: unknown; void first.then((value) => { outcome = value; });
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toEqual(normalizeTag(tag, capturedAt));
    await expect(arbiter.scope('administration').scan()).resolves.toEqual({ status: 'cancelled' });
    expect(alert).toHaveBeenCalledWith('Scan wird noch abgeschlossen', expect.stringContaining('Bitte warte'));
    expect(manager.requestTechnology).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(nfc.scan()).resolves.toMatchObject({ status: 'captured' });
  });
  it('waits for cancel acknowledgement even if SessionClosed arrives first', async () => {
    vi.useFakeTimers(); const cancellation = deferred<void>();
    manager.cancelTechnologyRequest.mockImplementationOnce(() => { close(); return cancellation.promise; });
    const nfc = adapter(); let outcome: unknown;
    void nfc.scan().then((value) => { outcome = value; });
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toBeUndefined();
    await expect(nfc.scan()).resolves.toEqual({ status: 'unavailable' });
    cancellation.resolve(); await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toEqual(normalizeTag(tag, capturedAt));
    await expect(nfc.scan()).resolves.toMatchObject({ status: 'captured' });
  });
  it('holds the administration owner throughout the connected tag action', async () => {
    const action = deferred<void>(); const nfc = adapter(); const arbiter = new ExclusiveNfcCaptureArbiter(nfc);
    const administration = arbiter.scope('administration'); const lifecycle = arbiter.scope('lifecycle');
    const write = vi.fn(() => action.promise);
    expect(administration.scanWithTagAction).toBeTypeOf('function');
    const result = administration.scanWithTagAction!(write);
    await vi.waitFor(() => expect(write).toHaveBeenCalled());
    expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
    await expect(lifecycle.scan()).resolves.toEqual({ status: 'unavailable' });
    action.resolve(); await expect(result).resolves.toMatchObject({ status: 'captured' });
    expect(manager.requestTechnology).toHaveBeenCalledOnce();
  });
  it('withholds a capture after cancellation during the connected action', async () => {
    const action = deferred<void>(); const nfc = adapter();
    expect(nfc.scanWithTagAction).toBeTypeOf('function');
    const result = nfc.scanWithTagAction!(async () => action.promise);
    await vi.waitFor(() => expect(manager.getTag).toHaveBeenCalled());
    const cancellation = nfc.cancelCapture(); action.resolve(); await cancellation;
    await expect(result).resolves.toEqual({ status: 'cancelled' });
  });
  it('keeps the captured result when SessionClosed never arrives and never lends a late reset to a new session', async () => {
    vi.useFakeTimers(); manager.cancelTechnologyRequest.mockResolvedValue(undefined);
    const nfc = adapter(); let outcome: unknown;
    void nfc.scan().then((value) => { outcome = value; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(outcome).toEqual(normalizeTag(tag, capturedAt));
    // A timeout is not proof of native reset. Even after a very long delay there must
    // be no new request whose handle the old delegate could erase.
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(nfc.scan()).resolves.toEqual({ status: 'cancelled' });
    expect(manager.requestTechnology).toHaveBeenCalledOnce();
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
    close();
    manager.cancelTechnologyRequest.mockImplementation(async () => { queueMicrotask(() => close()); });
    await expect(nfc.scan()).resolves.toMatchObject({ status: 'captured' });
    expect(manager.requestTechnology).toHaveBeenCalledTimes(2);
  });
  it('delivers scanWithTagAction only after writing and cancel succeed, without waiting for SessionClosed', async () => {
    vi.useFakeTimers(); const writing = deferred<void>();
    manager.cancelTechnologyRequest.mockResolvedValue(undefined);
    const nfc = adapter(); const action = vi.fn(() => writing.promise); let outcome: unknown;
    void nfc.scanWithTagAction!(action).then((value) => { outcome = value; });
    await vi.advanceTimersByTimeAsync(0);
    expect(action).toHaveBeenCalledOnce(); expect(outcome).toBeUndefined();
    expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
    writing.resolve(); await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toEqual(normalizeTag(tag, capturedAt));
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
    close();
  });
  it('logs only lifecycle labels, relative milliseconds and mapped codes, including lost closure and failed cancel', async () => {
    vi.useFakeTimers();
    manager.cancelTechnologyRequest.mockResolvedValueOnce(undefined);
    await adapter().scanWithTagAction!(async () => undefined);
    await vi.advanceTimersByTimeAsync(2_000);
    close();
    expect(diagnostic.mock.calls.map(([phase]) => phase)).toEqual([
      'requested', 'connected', 'read', 'action_finished', 'cancel_ok', 'deadline_expired', 'session_closed',
    ]);
    expect(diagnostic).toHaveBeenLastCalledWith('session_closed', 2_000, 200);
    diagnostic.mockClear();
    manager.cancelTechnologyRequest.mockRejectedValueOnce(new Error('private-token-and-uid'));
    const pending = adapter().scan();
    await vi.advanceTimersByTimeAsync(0);
    close(new errors.Timeout()); await pending;
    expect(diagnostic).toHaveBeenCalledWith('cancel_failed', 0, -1);
    expect(diagnostic).toHaveBeenLastCalledWith('session_closed', 0, 201);
    const next = adapter().scan(); await vi.advanceTimersByTimeAsync(0); await next;
    expect(JSON.stringify(diagnostic.mock.calls)).not.toMatch(/private-token|0400A1|nfc:uid/);
    expect(diagnostic.mock.calls.every((args) => args.length === 3 && Number.isFinite(args[1]) && Number.isInteger(args[2]))).toBe(true);
  });

  it.each(['success', 'write_failed', 'cancel_failed', 'server_failed'] as const)
    ('runs real iOS capture through tag assignment with truthful outcome: %s', async (scenario) => {
      vi.useFakeTimers();
      manager.cancelTechnologyRequest.mockImplementationOnce(async () => {
        if (scenario === 'cancel_failed') throw new Error('native failure');
      });
      const snapshot: AdminSessionSnapshot = { generation: 1, session: {
        userId: '10000000-0000-4000-8000-000000000001',
        membershipId: '20000000-0000-4000-8000-000000000001',
        organizationId: '30000000-0000-4000-8000-000000000001',
        role: 'administrator', nfcSetupAvailable: true,
      } };
      const customerId = '40000000-0000-4000-8000-000000000001';
      const projection = { status: 'succeeded' as const,
        organization: { id: snapshot.session.organizationId, name: 'Testbetrieb' },
        customers: [{ id: customerId, displayName: 'Werkstatt', active: true }], nfcTags: [], nextCursor: null };
      const session = { capture: () => snapshot, isCurrent: (value: AdminSessionSnapshot) => value === snapshot,
        subscribe: () => () => undefined };
      const submitted = deferred<Awaited<ReturnType<AdminSetupApiPort['provisionTag']>>>();
      const api: AdminSetupApiPort = { readProjection: vi.fn(async () => projection), provisionTag: vi.fn(() => submitted.promise) };
      const writer = { write: vi.fn(async () => scenario === 'write_failed'
        ? { status: 'failed' as const, reason: 'write_failed' as const } : { status: 'written' as const }), cancel: vi.fn(async () => undefined) };
      const coordinator = new AdminSetupCoordinator(session,
        new ExclusiveNfcCaptureArbiter(adapter()).scope('administration'), api,
        () => '50000000-0000-4000-8000-000000000001', writer);
      await coordinator.start(); const pending = coordinator.provision(customerId, 'Eingang');
      await vi.advanceTimersByTimeAsync(2_500);
      expect(writer.write).toHaveBeenCalledOnce();
      if (scenario !== 'write_failed') {
        // The window stays open while the registration runs. A later cleanup failure
        // cannot erase a server-confirmed assignment.
        expect(api.provisionTag).toHaveBeenCalledWith(expect.objectContaining({ canonicalPayload: 'nfc:uid:v1:0400A1B2C3D4E5' }));
        expect(coordinator.getState()).toMatchObject({ status: 'submitting' });
        submitted.resolve(scenario !== 'server_failed'
          ? { status: 'succeeded', validationFingerprint: 'A1B2C3D4E5F6' }
          : { status: 'unavailable' });
      } else {
        expect(api.provisionTag).not.toHaveBeenCalled();
      }
      await vi.advanceTimersByTimeAsync(2_001);
      await pending;
      const status = { success: 'tag_provisioned', write_failed: 'tag_write_failed', cancel_failed: 'tag_provisioned', server_failed: 'request_failed' }[scenario];
      expect(coordinator.getState()).toMatchObject({ status: 'ready', outcome: { status } });
      close(); await coordinator.stop();
    });

});

it('T112 closes setup once with an error, never a checkmark',async()=>{
 const nfc=adapter();await nfc.scanWithTagAction!(async()=>({status:'failed',message:'Karte ist schreibgeschützt.'}));
 expect(manager.invalidateSessionWithErrorIOS).toHaveBeenCalledExactlyOnceWith('Karte ist schreibgeschützt.');
 expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
});
it.each(['cancel','deadline','native_close'] as const)('T112 a sent registration survives %s and the cleanup deadline',async interruption=>{
 vi.useFakeTimers();const nfc=adapter(),server=deferred<void>();let closed=false;
 const result=nfc.scanWithTagAction!(async(_capture,session)=>{
   session!.registrationStarted();session!.afterClosed(()=>{closed=true;});await server.promise;return {status:'succeeded'};
 });
 await vi.advanceTimersByTimeAsync(0);
 expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
 if(interruption==='cancel')void nfc.cancelCapture();
 else if(interruption==='native_close')close();
 else await vi.advanceTimersByTimeAsync(25_000);
 await vi.advanceTimersByTimeAsync(2_001);
 let done=false;void result.then(()=>{done=true;});await vi.advanceTimersByTimeAsync(0);expect(done).toBe(false);
 server.resolve();await vi.advanceTimersByTimeAsync(0);
 await expect(result).resolves.toMatchObject({status:'captured'});
 expect(closed).toBe(true);
 expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
 expect(manager.invalidateSessionWithErrorIOS.mock.calls.length).toBe(interruption==='native_close'?0:1);
});
it('T112 has a fresh 25 second budget after discovery, then succeeds with the server text',async()=>{
 vi.useFakeTimers();const request=deferred<string>();manager.requestTechnology.mockReturnValueOnce(request.promise);
 const server=deferred<void>(),nfc=adapter();let control:any;
 const result=nfc.scanWithTagAction!(async(_capture,session)=>{control=session;session!.registrationStarted();await server.promise;return {status:'succeeded'};});
 await vi.advanceTimersByTimeAsync(19_000);request.resolve('mifare');await vi.advanceTimersByTimeAsync(2_000);
 expect(control.isOpen()).toBe(true);expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
 server.resolve();await vi.advanceTimersByTimeAsync(0);await result;
 expect(manager.setAlertMessageIOS).toHaveBeenLastCalledWith('Karte eingerichtet');
 expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();expect(manager.invalidateSessionWithErrorIOS).not.toHaveBeenCalled();
});
it('T112 reconnects only to the original card, with at most three rediscoveries',async()=>{
 const nfc=adapter();await nfc.scanWithTagAction!(async(capture,session)=>{
   manager.getTag.mockResolvedValueOnce({...tag,id:'ABCD'}).mockResolvedValue(tag);
   expect(await session!.reconnect(new errors.TagConnectionLost(),capture.payload)).toBe(true);
   expect(manager.restartTechnologyRequestIOS).toHaveBeenCalledTimes(2);
   expect(await session!.reconnect(new errors.TagUpdateFailure(),capture.payload)).toBe(true);
   expect(await session!.reconnect(new errors.TagConnectionLost(),capture.payload)).toBe(false);
   return {status:'failed',message:'Verbindung verloren'};
 });
 expect(manager.restartTechnologyRequestIOS).toHaveBeenCalledTimes(3);
 expect(manager.setAlertMessageIOS).toHaveBeenCalledWith('Halte das iPhone wieder an dieselbe Karte.');
});

it.each(['TagConnectionLost','RetryExceeded','TagResponseError','TagNotConnected','TagUpdateFailure'] as const)('T112 recovers the native %s error class only',async name=>{
 await adapter().scanWithTagAction!(async(capture,session)=>{
   expect(await session!.reconnect(new errors[name](),capture.payload)).toBe(true);
   expect(await session!.reconnect(new errors.TagNotWritable(),capture.payload)).toBe(false);
   return {status:'succeeded'};
 });
 expect(manager.restartTechnologyRequestIOS).toHaveBeenCalledOnce();
});
it('T112 waits for a dispatched result even when native cleanup itself hangs past two seconds',async()=>{
 vi.useFakeTimers();const server=deferred<void>();manager.invalidateSessionWithErrorIOS.mockReturnValue(new Promise(()=>{}));
 const nfc=adapter();const result=nfc.scanWithTagAction!(async(_capture,session)=>{session!.registrationStarted();await server.promise;return {status:'succeeded'};});
 await vi.advanceTimersByTimeAsync(28_000);
 server.resolve();await vi.advanceTimersByTimeAsync(0);
 await expect(result).resolves.toMatchObject({status:'captured'});
 // A missing native reset still prevents a new session; the business answer is separate.
 await expect(nfc.scan()).resolves.toMatchObject({status:'cancelled'});close();
});
it('T112 does not signal assignment until the actual native SessionClosed, and never on refresh',async()=>{
 vi.useFakeTimers();manager.cancelTechnologyRequest.mockResolvedValue(undefined);
 const snapshot:AdminSessionSnapshot={generation:1,session:{userId:'user',membershipId:'member',organizationId:'org',role:'administrator',nfcSetupAvailable:true}};
 const projection={status:'succeeded' as const,organization:{id:'org',name:'Betrieb'},customers:[],nfcTags:[],nextCursor:null};
 const api={readProjection:vi.fn(async()=>projection),provisionTag:vi.fn(),provisionBreakTag:vi.fn(async()=>({status:'succeeded' as const,validationFingerprint:'A1B2'}))};
 const feedback={perform:vi.fn(async()=>{})};
 const coordinator=new AdminSetupCoordinator({capture:()=>snapshot,isCurrent:()=>true,subscribe:()=>()=>{}},new ExclusiveNfcCaptureArbiter(adapter()).scope('administration'),api,()=> 'cmd',{write:vi.fn(async()=>({status:'written' as const})),cancel:vi.fn(async()=>{})},async()=>true,feedback);
 await coordinator.start();await coordinator.provisionBreak('Pause');
 expect(feedback.perform).not.toHaveBeenCalled();expect(api.provisionBreakTag).toHaveBeenCalledOnce();
 expect(manager.setAlertMessageIOS).toHaveBeenLastCalledWith('Karte ohne Echtheitsnachweis.');
 close();expect(feedback.perform).toHaveBeenCalledExactlyOnceWith('tag_assigned');
 await coordinator.refresh();expect(feedback.perform).toHaveBeenCalledOnce();
 await coordinator.stop();
});

it.each([true,false])('waits for new iOS discovery and only resumes on the original card (same: %s)', async same => {
  manager.getTag.mockResolvedValueOnce({...tag,tech:'IsoDep'}).mockResolvedValue({...tag,tech:'IsoDep',id:same?tag.id:'04AABBCCDDEEFF'});
  const next = deferred<string>();
  manager.restartTechnologyRequestIOS.mockReturnValueOnce(next.promise);
  const action = vi.fn<import('../../src/nfc/IosNfcSession').CapturedTagAction>()
    .mockResolvedValueOnce({status:'failed',message:'Noch einmal anhalten',waitForCard:true})
    .mockResolvedValue({status:'succeeded'});
  const pending = adapter().scanWithTagAction!(action);
  await vi.waitFor(() => expect(manager.restartTechnologyRequestIOS).toHaveBeenCalledOnce());
  expect(action).toHaveBeenCalledOnce();
  expect(action.mock.calls[0]![2]).toBeDefined();
  next.resolve('IsoDep');
  await pending;
  expect(action).toHaveBeenCalledTimes(same ? 2 : 1);
  expect(manager.requestTechnology).toHaveBeenCalledOnce();
  expect(manager.cancelTechnologyRequest).toHaveBeenCalledTimes(same ? 1 : 0);
});

it('waits for fresh iOS contact on every interruption within the same reader window',async()=>{
  manager.getTag.mockResolvedValue({...tag,tech:'IsoDep'});
  const next = deferred<string>();
  manager.restartTechnologyRequestIOS.mockResolvedValueOnce('IsoDep').mockReturnValueOnce(next.promise);
  const lost = {status:'failed' as const,message:'Noch einmal anhalten',waitForCard:true};
  const action = vi.fn<import('../../src/nfc/IosNfcSession').CapturedTagAction>()
    .mockResolvedValueOnce(lost).mockResolvedValueOnce(lost).mockResolvedValue({status:'succeeded'});
  const pending = adapter().scanWithTagAction!(action);
  await vi.waitFor(() => expect(manager.restartTechnologyRequestIOS).toHaveBeenCalledTimes(2));
  expect(action).toHaveBeenCalledTimes(2);
  next.resolve('IsoDep');
  await pending;
  expect(action).toHaveBeenCalledTimes(3);
  expect(manager.requestTechnology).toHaveBeenCalledOnce();
});

it('closes the native sheet successfully for an already configured card', async () => {
  await adapter().scanWithTagAction!(async () => ({status:'succeeded',message:'Karte ist bereits eingerichtet.'}));
  expect(manager.setAlertMessageIOS).toHaveBeenLastCalledWith('Karte ist bereits eingerichtet.');
  expect(manager.invalidateSessionWithErrorIOS).not.toHaveBeenCalled();
});

it.each([
  ['2026-03-29T00:59:59.999Z','2026-03-29T01:00:00.001Z'],
  ['2026-10-25T00:59:59.999Z','2026-10-25T01:00:00.001Z'],
  ['2026-07-31T21:59:59.999Z','2026-07-31T22:00:00.001Z'],
  ['2026-12-31T22:59:59.999Z','2026-12-31T23:00:00.001Z'],
  ['2026-07-18T10:04:00.000Z','2026-07-18T10:00:00.000Z'],
  ['2026-07-18T09:56:00.000Z','2026-07-18T10:00:00.000Z'],
])('RV179 iOS retains connection time across %s',async (a,b) => {
  let now = capturedAt;
  const reader = new RnNfcScanAdapter({platform:'ios',captureTimestamp:()=>now});
  manager.requestTechnology.mockImplementationOnce(async () => { now = createTimestamp(a); return 'mifare'; });
  manager.getTag.mockImplementationOnce(async () => { now = createTimestamp(b); return tag; });
  expect(await reader.scan()).toMatchObject({status:'captured',capturedAt:a});
});

it.each([true,false])('only asks about overwriting after the native reader closes (closed: %s)',async closed=>{
  vi.useFakeTimers();
  manager.invalidateSessionWithErrorIOS.mockResolvedValue(undefined);
  const snapshot:AdminSessionSnapshot={generation:1,session:{userId:'user',membershipId:'member',organizationId:'org',role:'administrator',nfcSetupAvailable:true}};
  const projection={status:'succeeded' as const,organization:{id:'org',name:'Betrieb'},customers:[],nfcTags:[],nextCursor:null};
  const api={readProjection:vi.fn(async()=>projection),provisionTag:vi.fn(),provisionBreakTag:vi.fn(async()=>({status:'succeeded' as const,validationFingerprint:'ABCD'}))};
  const writer={write:vi.fn<import('../../src/administration/NfcTagWriter').NfcTagWriter['write']>()
    .mockResolvedValueOnce({status:'confirmation_required',fingerprint:'private'}).mockResolvedValue({status:'written'}),cancel:vi.fn()};
  const approve=vi.fn(async()=>true);
  const coordinator=new AdminSetupCoordinator({capture:()=>snapshot,isCurrent:()=>true,subscribe:()=>()=>{}},
    new ExclusiveNfcCaptureArbiter(adapter()).scope('administration'),api,()=> 'cmd',writer,async()=>true,undefined,undefined,approve);
  await coordinator.start();
  const setup=coordinator.provisionBreak('Pause');
  await vi.advanceTimersByTimeAsync(500);
  expect(manager.invalidateSessionWithErrorIOS).toHaveBeenCalledOnce();
  expect(approve).not.toHaveBeenCalled();
  if(closed) close();
  await vi.advanceTimersByTimeAsync(2000);
  await setup;
  expect(approve).toHaveBeenCalledTimes(closed?1:0);
  expect(manager.requestTechnology).toHaveBeenCalledTimes(closed?2:1);
  expect(api.provisionBreakTag).toHaveBeenCalledTimes(closed?1:0);
  if(!closed) close();
  await coordinator.stop();
});
