import { ExclusiveNfcCaptureArbiter } from '../../src/nfc/ExclusiveNfcCaptureArbiter';
import { proof, records, file } from './sunFixture';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTimestamp } from '@taptime/core';
import type { TagEvent } from 'react-native-nfc-manager';
import type { RnNfcScanAdapterOptions } from '../../src/nfc/RnNfcScanAdapter';

const { nfcManagerMock, alert, app } = vi.hoisted(() => ({
  app: { currentState: 'active', addEventListener: vi.fn() },
  alert: vi.fn(),
  nfcManagerMock: {
    isoDepHandler: { transceive: vi.fn() },
    start: vi.fn(), connect: vi.fn(), getTag:vi.fn(), cancelTechnologyRequest:vi.fn(),
    isSupported: vi.fn(),
    isEnabled: vi.fn(),
    registerTagEvent: vi.fn(),
    unregisterTagEvent: vi.fn(),
    setEventListener: vi.fn(),
  },
}));

vi.mock('react-native', () => ({ Platform: { OS: 'android' }, AppState: app, Alert: {alert} }));
vi.mock('react-native-nfc-manager', () => ({
  default: nfcManagerMock,
  NfcEvents: { DiscoverTag: 'NfcManagerDiscoverTag' },
  NfcTech: {IsoDep:'IsoDep'},
  NfcAdapter: {FLAG_READER_NFC_A:1, FLAG_READER_NO_PLATFORM_SOUNDS:256},
}));

const { RnNfcScanAdapter, MAX_PENDING_DISCOVERIES } = await import('../../src/nfc/RnNfcScanAdapter');
const capturedAt = createTimestamp('2026-07-14T08:30:00.000Z');

function createAdapter(options: RnNfcScanAdapterOptions = {}) {
  return new RnNfcScanAdapter({
    captureTimestamp: () => capturedAt,
    ...options,
  });
}

type DiscoverListener = (tag: { id?: string; techTypes?:string[]; ndefMessage?: TagEvent['ndefMessage'] }) => void;

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function discoverListener(index = 0): DiscoverListener {
  const registrations = nfcManagerMock.setEventListener.mock.calls.filter(
    ([, listener]) => typeof listener === 'function',
  );
  return registrations[index]![1] as DiscoverListener;
}

async function beginCapture(adapter = createAdapter({ platform: 'android' })) {
  const result = adapter.scan();
  await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalled());
  return { adapter, result, listener: discoverListener() };
}

describe('RnNfcScanAdapter (Block D)', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    app.currentState = 'active';
    nfcManagerMock.start.mockResolvedValue(undefined);
    nfcManagerMock.isSupported.mockResolvedValue(true);
    nfcManagerMock.isEnabled.mockResolvedValue(true);
    nfcManagerMock.registerTagEvent.mockResolvedValue(undefined);
    nfcManagerMock.unregisterTagEvent.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not point an interrupted administration check to the time capture view', async () => {
    const reader = new ExclusiveNfcCaptureArbiter(createAdapter()).scope('administration');
    const connected = deferred<void>();
    nfcManagerMock.connect.mockReturnValueOnce(connected.promise);
    nfcManagerMock.getTag.mockResolvedValueOnce(null);
    const result = reader.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalled());
    discoverListener()({id:'04A1B2C3D4E5F6',techTypes:['android.nfc.tech.IsoDep']});
    await vi.waitFor(() => expect(nfcManagerMock.connect).toHaveBeenCalledOnce());
    const closing = reader.cancelCapture(); connected.resolve(); await closing;
    expect(await result).toEqual({status:'cancelled'});
    expect(alert).not.toHaveBeenCalled();
  });

  it('F2 saves both the unfinished write and the already read second card after closing', async () => {
    const adapter = createAdapter();
    const first = deferred<void>();
    const deliver = vi.fn(async () => { await first.promise; return true; });
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    discoverListener()({id:'04AAAAAA'});
    discoverListener()({id:'04BBBBBB'});
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver).toHaveBeenCalledOnce();
    const cancelled = adapter.cancelCapture();
    first.resolve();
    await Promise.all([cancelled,listening]);
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(alert).toHaveBeenCalledExactlyOnceWith('2 Karten wurden noch erfasst.', 'Den Stand siehst du unter „Erfassen“.');
  });

  it.each([
    ['2026-03-29T00:59:59.999Z','2026-03-29T01:00:00.001Z'],
    ['2026-10-25T00:59:59.999Z','2026-10-25T01:00:00.001Z'],
    ['2026-07-31T21:59:59.999Z','2026-07-31T22:00:00.001Z'],
    ['2026-12-31T22:59:59.999Z','2026-12-31T23:00:00.001Z'],
    ['2026-07-18T10:04:00.000Z','2026-07-18T10:00:00.000Z'],
    ['2026-07-18T09:56:00.000Z','2026-07-18T10:00:00.000Z'],
  ])('RV179 Android orders two cards across %s', async (a,b) => {
    let now = createTimestamp(a);
    const adapter = createAdapter({captureTimestamp:()=>now});
    const deliver = vi.fn(async () => {});
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    discoverListener()({id:'04AAAAAA'});
    now = createTimestamp(b);
    discoverListener()({id:'04BBBBBB'});
    await new Promise(resolve => setImmediate(resolve));
    await adapter.stop();
    await listening;
    expect(deliver.mock.calls).toMatchObject([[{capturedAt:a}],[{capturedAt:b}]]);
  });
  it('T179 delivers simultaneous discoveries in order with their own time, proof and debounce', async () => {
    let now = capturedAt;
    const adapter = createAdapter({captureTimestamp: () => now});
    const first = deferred<void>();
    const deliver = vi.fn(async () => first.promise);
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    const discover = discoverListener();
    discover({id:'04A1B2C3'});
    discover({id:'04a1b2c3'});
    const next = now = createTimestamp('2026-07-14T08:30:01.000Z');
    discover({id:'04A1B2C3D4E5F6',ndefMessage:records});
    discover({id:'04A1B2C3D4E5F6',ndefMessage:records});
    now = createTimestamp('2026-07-14T08:30:25.000Z');
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver).toHaveBeenCalledOnce();
    first.resolve();
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver.mock.calls).toEqual([
      [{status:'captured',payload:'nfc:uid:v1:04A1B2C3',capturedAt}],
      [{status:'captured',payload:'nfc:uid:v1:04A1B2C3D4E5F6',capturedAt:next,sunProof:proof}],
    ]);
    await adapter.stop();
    await listening;
  });

  it('T179 warns on overflow only, drains after a failed delivery and accepts a fresh tap', async () => {
    const adapter = createAdapter();
    const first = deferred<void>();
    const deliver = vi.fn(async () => {}).mockReturnValueOnce(first.promise);
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    const discover = discoverListener();
    for (let i = 0; i < MAX_PENDING_DISCOVERIES; i++) discover({id:'04'+String(i).padStart(6,'0')});
    discover({id:'04000000'});
    expect(alert).not.toHaveBeenCalled();
    discover({id:'04FFFFFF'});
    expect(alert).toHaveBeenCalledExactlyOnceWith('Karte nicht erfasst',expect.stringContaining('noch einmal'));
    first.reject(new Error('synthetic'));
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver).toHaveBeenCalledTimes(MAX_PENDING_DISCOVERIES);
    discover({id:'04000000'});
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver).toHaveBeenCalledTimes(MAX_PENDING_DISCOVERIES + 1);
    await adapter.stop();
    await listening;
  });

  it('T179 never connects a queued IsoDep read after the listener closes', async () => {
    const adapter = createAdapter();
    const first = deferred<void>();
    nfcManagerMock.connect.mockReturnValueOnce(first.promise);
    nfcManagerMock.getTag.mockResolvedValueOnce(null);
    nfcManagerMock.cancelTechnologyRequest.mockResolvedValue(undefined);
    const listening = adapter.listen(vi.fn());
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    const techTypes = ['android.nfc.tech.IsoDep'];
    discoverListener()({id:'04A1B2C3D4E5F6',techTypes});
    discoverListener()({id:'04A1B2C3D4E5F7',techTypes});
    await new Promise(resolve => setImmediate(resolve));
    expect(nfcManagerMock.connect).toHaveBeenCalledOnce();
    const stopping = adapter.cancelCapture();
    first.resolve();
    await Promise.all([stopping,listening]);
    expect(nfcManagerMock.connect).toHaveBeenCalledOnce();
  });

  it.each([[], ['04BBBBBB'], ['04BBBBBB','04CCCCCC']].map(ids=>({ids})))(
    'T179 drains waiting cards and reports the final count once ($ids)', async ({ids}) => {
      const adapter = createAdapter();
      const first = deferred<void>();
      const deliver = vi.fn(async () => { await first.promise; return true; });
      const listening = adapter.listen(deliver);
      try {
        await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
        const discover = discoverListener();
        for (const id of ['04AAAAAA','04AAAAAA',...ids]) discover({id});
        await new Promise(resolve => setImmediate(resolve));
        expect(deliver).toHaveBeenCalledOnce();
        await adapter.cancelCapture();
        await adapter.stop();
        expect(alert).not.toHaveBeenCalled();
      } finally {first.resolve(); await adapter.stop(); await listening;}
      await new Promise(resolve => setImmediate(resolve));
      expect(deliver).toHaveBeenCalledTimes(1+ids.length);
      expect(alert).toHaveBeenCalledExactlyOnceWith(ids.length ? `${ids.length+1} Karten wurden noch erfasst.`
        : '1 Karte wurde noch erfasst.', 'Den Stand siehst du unter „Erfassen“.');
    },
  );

  it('T179 does not deliver queued cards to a later listener after cancellation', async () => {
    const adapter = createAdapter();
    const first = deferred<void>();
    const deliver = vi.fn(async () => { await first.promise; return true; });
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    const old = discoverListener();
    old({id:'04AAAAAA'});
    old({id:'04BBBBBB'});
    await new Promise(resolve => setImmediate(resolve));
    await adapter.cancelCapture();
    await listening;
    const next = vi.fn(async () => true);
    const reopened = adapter.listen(next);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(2));
    old({id:'04CCCCCC'});
    first.resolve();
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(next).not.toHaveBeenCalled();
    await adapter.stop();
    await reopened;
  });

  it('keeps complete UID and NDEF discoveries even if closed in the same turn; reports upon return', async () => {
    let now = capturedAt;
    const adapter = createAdapter({captureTimestamp: () => now});
    const deliver = vi.fn(async () => true);
    const remove = vi.fn();
    app.addEventListener.mockReturnValueOnce({ remove });
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    const discover = discoverListener();
    discover({id:'04AAAAAA'});
    const second = now = createTimestamp('2026-07-14T08:30:01.000Z');
    discover({id:'04A1B2C3D4E5F6',ndefMessage:records,techTypes:['android.nfc.tech.IsoDep']});
    now = createTimestamp('2026-07-14T10:00:00.000Z');
    app.currentState = 'background';
    await adapter.cancelCapture();
    await listening;
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver.mock.calls).toEqual([
      [{status:'captured',payload:'nfc:uid:v1:04AAAAAA',capturedAt}],
      [{status:'captured',payload:'nfc:uid:v1:04A1B2C3D4E5F6',capturedAt:second,sunProof:proof}],
    ]);
    expect(alert).not.toHaveBeenCalled();
    const resume = app.addEventListener.mock.calls[0]![1];
    resume('inactive');
    expect(alert).not.toHaveBeenCalled();
    resume('active');
    expect(remove).toHaveBeenCalledOnce();
    expect(alert).toHaveBeenCalledExactlyOnceWith('2 Karten wurden noch erfasst.', 'Den Stand siehst du unter „Erfassen“.');
  });

  it.each(['continuous','single'])('retains the finished proof during delayed Android cleanup (%s)', async mode => {
    const adapter = createAdapter();
    const cleanup = deferred<void>();
    const id = '04A1B2C3D4E5F6';
    nfcManagerMock.getTag.mockResolvedValueOnce({id});
    nfcManagerMock.isoDepHandler.transceive.mockImplementation(async (apdu:number[]) => apdu[1]===0xa4
      ? [0x90,0] : [...file.slice(apdu[6],apdu[6]+apdu[9]),0x91,0]);
    nfcManagerMock.cancelTechnologyRequest.mockReturnValueOnce(cleanup.promise);
    const deliver = vi.fn(async () => true);
    const reading = mode==='single' ? adapter.scan() : adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    discoverListener()({id,techTypes:['android.nfc.tech.IsoDep']});
    await vi.waitFor(() => expect(nfcManagerMock.cancelTechnologyRequest).toHaveBeenCalledOnce());
    const closing = adapter.cancelCapture();
    cleanup.resolve();
    await closing;
    const result = await reading;
    await new Promise(resolve=>setImmediate(resolve));
    const expected = {status:'captured',payload:'nfc:uid:v1:'+id,capturedAt,sunProof:proof};
    if (mode==='single') expect(result).toEqual(expected);
    else expect(deliver).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it.each([true,false])('reports an interrupted single read only after discovery (%s)', async discovered => {
    const {adapter,result,listener} = await beginCapture();
    const connected = deferred<void>();
    if (discovered) {
      nfcManagerMock.connect.mockReturnValueOnce(connected.promise);
      nfcManagerMock.getTag.mockResolvedValueOnce(null);
      listener({id:'04A1B2C3D4E5F6',techTypes:['android.nfc.tech.IsoDep']});
      await vi.waitFor(() => expect(nfcManagerMock.connect).toHaveBeenCalledOnce());
    }
    const closing = adapter.cancelCapture();
    connected.resolve();
    await closing;
    expect(await result).toEqual({status:'cancelled'});
    if (discovered) expect(alert).toHaveBeenCalledExactlyOnceWith('Karte nicht erfasst',
      'Bitte öffne „Erfassen“ und halte die letzte Karte noch einmal ans Handy.');
    else expect(alert).not.toHaveBeenCalled();
  });

  it('only forwards Android single scan results to the time capture owner', () => {
    const arbiter = new ExclusiveNfcCaptureArbiter(createAdapter());
    expect(arbiter.scope('administration').reportClosedCard).toBeUndefined();
    arbiter.scope('lifecycle').reportClosedCard?.(true);
    expect(alert).toHaveBeenCalledExactlyOnceWith('1 Karte wurde noch erfasst.', 'Den Stand siehst du unter „Erfassen“.');
  });

  it('counts cancelled proof reads without discarding a complete card behind them', async () => {
    const adapter = createAdapter();
    const connected = deferred<void>();
    nfcManagerMock.connect.mockReturnValueOnce(connected.promise);
    nfcManagerMock.getTag.mockResolvedValueOnce(null);
    const deliver = vi.fn(async () => true);
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    const discover = discoverListener();
    for (const id of ['04A1B2C3D4E5F6','04A1B2C3D4E5F7']) discover({id,techTypes:['android.nfc.tech.IsoDep']});
    discover({id:'04BBBBBB'});
    await vi.waitFor(() => expect(nfcManagerMock.connect).toHaveBeenCalledOnce());
    const closing = adapter.cancelCapture();
    connected.resolve();
    await Promise.all([closing,listening]);
    await new Promise(resolve => setImmediate(resolve));
    expect(deliver).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({payload:'nfc:uid:v1:04BBBBBB'}));
    expect(alert).toHaveBeenCalledExactlyOnceWith('1 Karte wurde noch erfasst.',expect.stringContaining('2 Karten wurden nicht erfasst.'));
  });

  it('reports both failed writes once, including a rejected promise, without private data', async () => {
    const adapter = createAdapter();
    const deliver = vi.fn(async () => false).mockRejectedValueOnce(new Error('private'));
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    discoverListener()({id:'04AAAAAA'});
    discoverListener()({id:'04BBBBBB'});
    await adapter.cancelCapture();
    await listening;
    await new Promise(resolve => setImmediate(resolve));
    expect(alert).toHaveBeenCalledExactlyOnceWith('Karte nicht erfasst',
      'Bitte öffne „Erfassen“ und halte die letzten 2 Karten noch einmal einzeln ans Handy.');
  });

  it('does not repeat feedback for a completed foreground write', async () => {
    const adapter = createAdapter();
    const listening = adapter.listen(async () => true);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    discoverListener()({id:'04AAAAAA'});
    await new Promise(resolve => setImmediate(resolve));
    await adapter.cancelCapture();
    await listening;
    expect(alert).not.toHaveBeenCalled();
  });

  it('listens across separate discoveries without a timer or repeated registration', async () => {
    const timer = vi.fn();
    const adapter = createAdapter({ platform:'android', scheduleTimeout:timer });
    const deliver = vi.fn(async () => {});
    const listening = adapter.listen(deliver);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
    const discover = discoverListener();
    discover({id:'04A1B2C3D4E5F6',ndefMessage:records});
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledWith(expect.objectContaining({sunProof:proof})));
    // A second Android discovery is a new native event, after delivery has drained.
    await new Promise(resolve => setImmediate(resolve));
    discover({id:'04A1B2C3'});
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(2));
    expect(timer).not.toHaveBeenCalled();
    await adapter.cancelCapture();
    await listening;
    discover({id:'04A1B2C3'});
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce();
    expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledOnce();
  });

  it('captures the second NDEF record together with the reader-mode UID', async () => {
    const { result, listener } = await beginCapture();
    listener({id:'04A1B2C3D4E5F6',ndefMessage:records});
    expect(await result).toEqual({status:'captured',payload:'nfc:uid:v1:04A1B2C3D4E5F6',capturedAt,sunProof:proof});
  });

  it('captures identical UID evidence with absent, own or foreign NDEF URI', async () => {
    const evidence = [];
    for (const uri of [null, 'https://taptura.de/tag', 'https://tb-infra.de/tag', 'https://foreign.example/tag']) {
      const { result, listener } = await beginCapture();
      listener({ id: '04A1B2C3', ...(uri === null ? {} : {
        ndefMessage: [{ tnf: 1, type: [0x55], payload: [0, ...new TextEncoder().encode(uri)], id: [] }],
      }) });
      evidence.push(await result);
      nfcManagerMock.setEventListener.mockClear();
      nfcManagerMock.registerTagEvent.mockClear();
    }
    for (const capture of evidence) expect(capture).toEqual({
      status: 'captured', payload: 'nfc:uid:v1:04A1B2C3', capturedAt,
    });
  });

  it('scan() waits for native discovery and resolves only after listener cleanup', async () => {
    const unregister = deferred<void>();
    nfcManagerMock.unregisterTagEvent.mockReturnValue(unregister.promise);
    let nativeTime = capturedAt;
    const adapter = createAdapter({ captureTimestamp: () => nativeTime });
    const { result, listener } = await beginCapture(adapter);
    let settled = false;
    void result.then(() => { settled = true; });

    listener({ id: '04A1B2C3' });
    nativeTime = createTimestamp('2026-07-14T08:31:00.000Z');
    await vi.waitFor(() => expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledTimes(1));
    expect(settled).toBe(false);
    expect(nfcManagerMock.setEventListener).toHaveBeenLastCalledWith(
      'NfcManagerDiscoverTag',
      null,
    );

    unregister.resolve();
    await expect(result).resolves.toEqual({
      status: 'captured',
      payload: 'nfc:uid:v1:04A1B2C3',
      capturedAt,
    });
  });

  it('coalesces concurrent scan callers onto one listener and one result', async () => {
    const adapter = createAdapter({ platform: 'android' });
    const first = adapter.scan();
    const second = adapter.scan();
    expect(first).toBe(second);
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1));
    discoverListener()({ id: 'A1B2' });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt },
      { status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt },
    ]);
    expect(nfcManagerMock.start).toHaveBeenCalledTimes(1);
    expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledTimes(1);
  });

  it('serializes concurrent manager start calls across capability and capture', async () => {
    const start = deferred<void>();
    nfcManagerMock.start.mockReturnValue(start.promise);
    const adapter = createAdapter({ platform: 'android' });
    const capability = adapter.checkCapability();
    const capture = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.start).toHaveBeenCalledTimes(1));
    start.resolve();
    await expect(capability).resolves.toBe('ready');
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1));
    discoverListener()({ id: 'A1B2' });
    await expect(capture).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt });
  });

  it.each(['web'])('reports not_supported without native capture on %s', async (platform) => {
    const adapter = createAdapter({ platform });
    await expect(adapter.checkCapability()).resolves.toBe('not_supported');
    expect(nfcManagerMock.isSupported).not.toHaveBeenCalled();
    expect(nfcManagerMock.start).not.toHaveBeenCalled();
    expect(nfcManagerMock.registerTagEvent).not.toHaveBeenCalled();
  });

  it('reports not_supported when Android has no NFC hardware without starting the manager', async () => {
    nfcManagerMock.isSupported.mockResolvedValue(false);
    const adapter = createAdapter({ platform: 'android' });
    await expect(adapter.checkCapability()).resolves.toBe('not_supported');
    expect(nfcManagerMock.start).not.toHaveBeenCalled();
  });

  it('reports disabled separately from supported and ready', async () => {
    nfcManagerMock.isEnabled.mockResolvedValue(false);
    const adapter = createAdapter({ platform: 'android' });
    await expect(adapter.checkCapability()).resolves.toBe('disabled');
  });

  it('reports ready when Android NFC is supported and enabled', async () => {
    const adapter = createAdapter({ platform: 'android' });
    await expect(adapter.checkCapability()).resolves.toBe('ready');
  });

  it('maps registration failure to unavailable and performs cleanup exactly once', async () => {
    nfcManagerMock.registerTagEvent.mockRejectedValue(new Error('synthetic platform failure'));
    const adapter = createAdapter({ platform: 'android' });
    await expect(adapter.scan()).resolves.toEqual({ status: 'unavailable' });
    expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledTimes(1);
  });

  it('times out through an injected timeout and cleans up exactly once', async () => {
    vi.useFakeTimers();
    const adapter = createAdapter({ platform: 'android', timeoutMilliseconds: 25 });
    const result = adapter.scan();
    await vi.advanceTimersByTimeAsync(25);
    await expect(result).resolves.toEqual({ status: 'timed_out' });
    expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledTimes(1);
  });

  it('explicit cancellation settles all callers and cleans up once', async () => {
    const adapter = createAdapter({ platform: 'android' });
    const first = adapter.scan();
    const second = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1));
    await adapter.cancelCapture();
    await expect(Promise.all([first, second])).resolves.toEqual([
      { status: 'cancelled' },
      { status: 'cancelled' },
    ]);
    expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledTimes(1);
  });

  it('runtime stop cancels an active capture', async () => {
    const { adapter, result } = await beginCapture();
    await adapter.stop();
    await expect(result).resolves.toEqual({ status: 'cancelled' });
  });

  it('cancels while manager start is still pending without installing a late listener', async () => {
    const start = deferred<void>();
    nfcManagerMock.start.mockReturnValue(start.promise);
    const adapter = createAdapter({ platform: 'android' });
    const result = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.start).toHaveBeenCalledTimes(1));
    const cancellation = adapter.cancelCapture();
    start.resolve();
    await cancellation;
    await expect(result).resolves.toEqual({ status: 'cancelled' });
    expect(nfcManagerMock.registerTagEvent).not.toHaveBeenCalled();
    expect(nfcManagerMock.setEventListener).not.toHaveBeenCalled();
  });

  it('settles during a stuck registration and blocks reuse until late cleanup completes', async () => {
    const registration = deferred<void>();
    nfcManagerMock.registerTagEvent
      .mockReturnValueOnce(registration.promise)
      .mockResolvedValue(undefined);
    const { adapter, result } = await beginCapture();
    await adapter.cancelCapture();
    await expect(result).resolves.toEqual({ status: 'cancelled' });
    expect(nfcManagerMock.unregisterTagEvent).not.toHaveBeenCalled();

    await expect(adapter.scan()).resolves.toEqual({ status: 'unavailable' });
    expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1);

    registration.resolve();
    await vi.waitFor(() => expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledTimes(1));

    const later = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(2));
    discoverListener(1)({ id: 'A1B2' });
    await expect(later).resolves.toEqual({
      status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt,
    });
  });

  it('ignores late callbacks after settlement without a second cleanup', async () => {
    const { result, listener } = await beginCapture();
    listener({ id: 'A1B2' });
    await result;
    listener({ id: 'C3D4' });
    await Promise.resolve();
    expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledTimes(1);
  });

  it('still settles when best-effort native unregistration rejects', async () => {
    nfcManagerMock.unregisterTagEvent.mockRejectedValue(new Error('synthetic cleanup failure'));
    const { result, listener } = await beginCapture();
    listener({ id: 'A1B2' });
    await expect(result).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt });
  });

  it('allows a clean later scan after success and ignores the stale first listener', async () => {
    const adapter = createAdapter({ platform: 'android' });
    const first = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1));
    const stale = discoverListener(0);
    stale({ id: 'A1B2' });
    await first;

    const second = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(2));
    let secondSettled = false;
    void second.then(() => { secondSettled = true; });
    stale({ id: 'C3D4' });
    await Promise.resolve();
    expect(secondSettled).toBe(false);
    discoverListener(1)({ id: 'E5F6' });
    await expect(second).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:E5F6', capturedAt });
  });

  it('allows a later scan after registration failure', async () => {
    nfcManagerMock.registerTagEvent.mockRejectedValueOnce(new Error('synthetic failure'));
    const adapter = createAdapter({ platform: 'android' });
    await expect(adapter.scan()).resolves.toEqual({ status: 'unavailable' });
    const later = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(2));
    discoverListener(1)({ id: 'A1B2' });
    await expect(later).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt });
  });

  it('allows a later scan after timeout', async () => {
    vi.useFakeTimers();
    const adapter = createAdapter({ platform: 'android', timeoutMilliseconds: 10 });
    const timedOut = adapter.scan();
    await vi.advanceTimersByTimeAsync(10);
    await expect(timedOut).resolves.toEqual({ status: 'timed_out' });
    const later = adapter.scan();
    await vi.advanceTimersByTimeAsync(1);
    discoverListener(1)({ id: 'A1B2' });
    await expect(later).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt });
  });

  it('allows a later scan after cancellation', async () => {
    const adapter = createAdapter({ platform: 'android' });
    const cancelled = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1));
    await adapter.cancelCapture();
    await expect(cancelled).resolves.toEqual({ status: 'cancelled' });
    const later = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(2));
    discoverListener(1)({ id: 'A1B2' });
    await expect(later).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt });
  });

  it('maps an invalid UID to unreadable and allows a later valid scan', async () => {
    const adapter = createAdapter({ platform: 'android' });
    const invalid = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1));
    discoverListener(0)({ id: 'raw-invalid-uid' });
    await expect(invalid).resolves.toEqual({ status: 'unreadable' });
    const later = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(2));
    discoverListener(1)({ id: 'A1B2' });
    await expect(later).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt });
  });

  it('recovers from start failure without installing a listener', async () => {
    nfcManagerMock.start.mockRejectedValueOnce(new Error('synthetic start failure'));
    const adapter = createAdapter({ platform: 'android' });
    await expect(adapter.scan()).resolves.toEqual({ status: 'unavailable' });
    expect(nfcManagerMock.registerTagEvent).not.toHaveBeenCalled();
    const later = adapter.scan();
    await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledTimes(1));
    discoverListener()({ id: 'A1B2' });
    await expect(later).resolves.toEqual({ status: 'captured', payload: 'nfc:uid:v1:A1B2', capturedAt });
    expect(nfcManagerMock.start).toHaveBeenCalledTimes(2);
  });
});

it('T112 holds quiet Android reader mode until setup I/O drains',async()=>{
 vi.clearAllMocks();
 nfcManagerMock.start.mockResolvedValue(undefined);nfcManagerMock.registerTagEvent.mockResolvedValue(undefined);nfcManagerMock.unregisterTagEvent.mockResolvedValue(undefined);
 const nfc=createAdapter({platform:'android'}),written=deferred<void>();
 const action=vi.fn(async()=>{await written.promise;});
 const pending=nfc.scanWithTagAction!(action);
 await vi.waitFor(()=>expect(nfcManagerMock.registerTagEvent).toHaveBeenCalled());
 expect(nfcManagerMock.registerTagEvent).toHaveBeenLastCalledWith({isReaderModeEnabled:true,readerModeFlags:257});
 discoverListener()({id:'04A1B2C3'});
 await vi.waitFor(()=>expect(action).toHaveBeenCalled());
 expect(nfcManagerMock.unregisterTagEvent).not.toHaveBeenCalled();
 written.resolve();await pending;expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledOnce();
});

it('waits for the next Android discovery without polling, re-registering or replaying a command', async () => {
  vi.clearAllMocks();
  const adapter = createAdapter({platform:'android'});
  const action = vi.fn<import('../../src/nfc/IosNfcSession').CapturedTagAction>()
    .mockResolvedValueOnce({status:'failed',message:'Noch einmal anhalten',waitForCard:true})
    .mockResolvedValue({status:'succeeded'});
  const pending = adapter.scanWithTagAction!(action);
  await vi.waitFor(() => expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
  const tag = {id:'04AABBCCDDEEFF', techTypes:['android.nfc.tech.IsoDep']};
  discoverListener()(tag);
  await vi.waitFor(() => expect(action).toHaveBeenCalledOnce());
  expect(action.mock.calls[0]![2]).toBeDefined();
  expect(nfcManagerMock.unregisterTagEvent).not.toHaveBeenCalled();
  discoverListener()(tag);
  await pending;
  expect(action).toHaveBeenCalledTimes(2);
  expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce();
  expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledOnce();
});

it('propagates Android registration failure to continuous reading',async()=>{
  nfcManagerMock.start.mockResolvedValue(undefined);
  nfcManagerMock.registerTagEvent.mockRejectedValueOnce(Error('reader'));
  await expect(createAdapter().listen(vi.fn())).rejects.toThrow();
});

it.each([true,false])('only announces a settled registration while active (cancelled=%s)', async cancelled=>{
  nfcManagerMock.isEnabled.mockClear().mockResolvedValue(true);
  const adapter=createAdapter();
  const started=vi.fn();
  const pending=deferred<void>();
  nfcManagerMock.registerTagEvent.mockImplementationOnce(()=>pending.promise);
  nfcManagerMock.registerTagEvent.mockClear();
  const reading=adapter.listen(vi.fn(),started);
  await vi.waitFor(()=>expect(nfcManagerMock.registerTagEvent).toHaveBeenCalledOnce());
  expect(started).not.toHaveBeenCalled();
  if(cancelled) await adapter.cancelCapture();
  pending.resolve();
  await pending.promise;
  if(!cancelled) {
    await vi.waitFor(()=>expect(started).toHaveBeenCalledOnce());
    await adapter.cancelCapture();
  }
  await reading;
  expect(started).toHaveBeenCalledTimes(cancelled?0:1);
  expect(nfcManagerMock.isEnabled).toHaveBeenCalledTimes(cancelled?0:1);
});

it('ignores a late NFC status after cancellation and unregisters only once', async () => {
  const enabled = deferred<boolean>();
  nfcManagerMock.isEnabled.mockClear().mockReturnValueOnce(enabled.promise);
  nfcManagerMock.registerTagEvent.mockResolvedValue(undefined);
  nfcManagerMock.unregisterTagEvent.mockClear().mockResolvedValue(undefined);
  const adapter = createAdapter();
  const started = vi.fn();
  const reading = adapter.listen(vi.fn(), started);
  await vi.waitFor(() => expect(nfcManagerMock.isEnabled).toHaveBeenCalledOnce());
  await adapter.stop();
  enabled.resolve(true);
  await reading;
  expect(started).not.toHaveBeenCalled();
  expect(nfcManagerMock.unregisterTagEvent).toHaveBeenCalledOnce();
});

// VORPRUEFUNG T-181 F2
it('T181 F2 does not report a started reader if NFC went off after the initial check', async () => {
  vi.clearAllMocks();
  nfcManagerMock.start.mockResolvedValue(undefined);
  nfcManagerMock.isSupported.mockResolvedValue(true);
  nfcManagerMock.isEnabled.mockResolvedValue(true);
  nfcManagerMock.registerTagEvent.mockResolvedValue(undefined);
  nfcManagerMock.unregisterTagEvent.mockResolvedValue(undefined);
  const adapter = createAdapter({platform:'android'});
  expect(await adapter.checkCapability()).toBe('ready');
  // Android manager 3.17.2 acknowledges registerTagEvent without checking isEnabled().
  nfcManagerMock.isEnabled.mockResolvedValue(false);
  const started = vi.fn();
  const result = adapter.listen(vi.fn(),started).then(()=>'closed',()=> 'unavailable');
  await new Promise(resolve => setImmediate(resolve));
  await adapter.stop();
  expect(started).not.toHaveBeenCalled();
  expect(await result).toBe('unavailable');
});
