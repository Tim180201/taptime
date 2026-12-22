import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TAG_URI } from '../../src/nfc/tagAddress';

const manager = vi.hoisted(() => ({
  connect: vi.fn(), getTag: vi.fn(), cancelTechnologyRequest: vi.fn(),
  ndefHandler: { getNdefStatus: vi.fn(), writeNdefMessage: vi.fn(), getNdefMessage: vi.fn(), makeReadOnly: vi.fn() },
  ndefFormatableHandlerAndroid: { formatNdef: vi.fn() },
}));
vi.mock('react-native', () => ({NativeModules:{}}));
vi.mock('react-native-nfc-manager', () => ({
  default: manager,
  NfcError: { ZeroLengthMessage: class extends Error {} },
  NfcTech: { IsoDep: 'IsoDep', Ndef: 'Ndef', NdefFormatable: 'NdefFormatable' },
  NdefStatus: { NotSupported: 1, ReadWrite: 2, ReadOnly: 3 },
  // Use the installed library's real codec, not a parallel mock encoder.
  Ndef: createRequire(import.meta.url)('react-native-nfc-manager/ndef-lib'),
}));
import { RnNfcTagWriter } from '../../src/administration/RnNfcTagWriter';
const Ndef = createRequire(import.meta.url)('react-native-nfc-manager/ndef-lib');
const packageName = 'com.taptime.test.variant';
const payload = 'nfc:uid:v1:04A1B2C3';
const tag = { id: '04A1B2C3', ndefMessage: [], techTypes: ['android.nfc.tech.NfcA', 'android.nfc.tech.Ndef'] };

beforeEach(() => {
  vi.resetAllMocks();
  manager.connect.mockResolvedValue(undefined);
  manager.getTag.mockResolvedValue(tag);
  manager.cancelTechnologyRequest.mockResolvedValue(undefined);
  manager.ndefHandler.getNdefStatus.mockResolvedValue({ status: 2, capacity: 256 });
  manager.ndefHandler.writeNdefMessage.mockResolvedValue(undefined);
  manager.ndefHandler.getNdefMessage.mockResolvedValue({ ndefMessage: [Ndef.uriRecord(TAG_URI)] });
  manager.ndefFormatableHandlerAndroid.formatNdef.mockResolvedValue(undefined);
});

function writtenUri(bytes: number[]): string {
  const records = Ndef.decodeMessage(bytes);
  expect(records).toHaveLength(1);
  expect(Ndef.isType(records[0], Ndef.TNF_WELL_KNOWN, Ndef.RTD_URI)).toBe(true);
  return Ndef.uri.decodePayload(records[0].payload);
}

describe('RnNfcTagWriter', () => {
  it('writes one URI record inside an already connected iOS tag session', async () => {
    manager.getTag.mockResolvedValue({ id: tag.id, type: 'mifare', ndefMessage: [] });
    await expect(new RnNfcTagWriter(packageName, 'ios').write(payload, TAG_URI)).resolves.toEqual({ status: 'written' });
    expect(writtenUri(manager.ndefHandler.writeNdefMessage.mock.calls[0]![0])).toBe('https://taptura.de/tag');
    expect(manager.connect).not.toHaveBeenCalled();
    expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
    expect(manager.ndefFormatableHandlerAndroid.formatNdef).not.toHaveBeenCalled();
  });
  it.each([
    { status: 3, capacity: 256, reason: 'read_only' },
    { status: 1, capacity: 0, reason: 'ndef_not_supported' },
    { status: 2, capacity: 1, reason: 'capacity_exceeded' },
  ])('rejects iOS $reason without registering, formatting or locking', async ({ status, capacity, reason }) => {
    manager.getTag.mockResolvedValue({ id: tag.id, type: 'mifare', ndefMessage: [] });
    manager.ndefHandler.getNdefStatus.mockResolvedValue({ status, capacity });
    await expect(new RnNfcTagWriter(packageName, 'ios').write(payload, TAG_URI)).resolves.toEqual({ status: 'failed', reason });
    expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
    expect(manager.ndefFormatableHandlerAndroid.formatNdef).not.toHaveBeenCalled();
  });
  it('verifies the iOS UID before writing', async () => {
    manager.getTag.mockResolvedValue({ id: 'BAD0', type: 'mifare' });
    await expect(new RnNfcTagWriter(packageName, 'ios').write(payload, TAG_URI)).resolves.toEqual({ status: 'failed', reason: 'tag_changed' });
    expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
    expect(manager.connect).not.toHaveBeenCalled();
  });
  it('lets cancellation close the owning iOS session while a write callback is pending', async () => {
    manager.getTag.mockResolvedValue({ id: tag.id, type: 'mifare', ndefMessage: [] });
    let complete!: () => void;
    manager.ndefHandler.writeNdefMessage.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve; }));
    const writer = new RnNfcTagWriter(packageName, 'ios');
    const pending = writer.write(payload, TAG_URI);
    await vi.waitFor(() => expect(manager.ndefHandler.writeNdefMessage).toHaveBeenCalled());
    await writer.cancel();
    complete();
    await expect(pending).resolves.toEqual({ status: 'failed', reason: 'cancelled' });
  });
  it('reuses the captured tag, writes one URI idempotently and releases the native handle', async () => {
    const writer = new RnNfcTagWriter(packageName);
    await expect(writer.write(payload, TAG_URI)).resolves.toEqual({ status: 'written' });
    expect(manager.connect).toHaveBeenCalledWith(['Ndef', 'NdefFormatable']);
    expect(writtenUri(manager.ndefHandler.writeNdefMessage.mock.calls[0]![0])).toBe(TAG_URI);
    await writer.write(payload, TAG_URI);
    expect(manager.ndefHandler.writeNdefMessage.mock.calls[1]).toEqual(manager.ndefHandler.writeNdefMessage.mock.calls[0]);
    expect(manager.ndefHandler.makeReadOnly).not.toHaveBeenCalled();
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledTimes(2);
    expect(manager.cancelTechnologyRequest).toHaveBeenLastCalledWith({ delayMsAndroid: 0, throwOnError: true });
  });

  it('formats an NDEF-formatable tag without locking it', async () => {
    manager.getTag.mockResolvedValue({ ...tag, techTypes: ['android.nfc.tech.NfcA', 'android.nfc.tech.NdefFormatable'] });
    const writer = new RnNfcTagWriter(packageName);
    const review = await writer.write(payload,TAG_URI);
    if (review.status !== 'confirmation_required') throw Error('missing confirmation');
    expect(manager.ndefFormatableHandlerAndroid.formatNdef).not.toHaveBeenCalled();
    await expect(writer.write(payload,TAG_URI,undefined,review.fingerprint)).resolves.toEqual({status:'written'});
    const [bytes, options] = manager.ndefFormatableHandlerAndroid.formatNdef.mock.calls[0]!;
    expect(writtenUri(bytes)).toBe(TAG_URI);
    expect(options).toEqual({ readOnly: false });
    expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
    expect(manager.ndefHandler.makeReadOnly).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'different tag', value: { ...tag, id: 'AABB' }, reason: 'tag_changed' },
    { name: 'missing UID', value: { ...tag, id: undefined }, reason: 'tag_changed' },
    { name: 'no NDEF support', value: { ...tag, techTypes: ['android.nfc.tech.NfcA'] }, reason: 'ndef_not_supported' },
  ])('does not write $name', async ({ value, reason }) => {
    manager.getTag.mockResolvedValue(value);
    await expect(new RnNfcTagWriter(packageName).write(payload, TAG_URI)).resolves.toEqual({ status: 'failed', reason });
    expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
    expect(manager.ndefFormatableHandlerAndroid.formatNdef).not.toHaveBeenCalled();
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
  });

  it.each([
    { status: 3, capacity: 256, reason: 'read_only' },
    { status: 1, capacity: 0, reason: 'ndef_not_supported' },
    { status: 2, capacity: 1, reason: 'capacity_exceeded' },
  ])('reports $reason and closes without writing', async ({ status, capacity, reason }) => {
    manager.ndefHandler.getNdefStatus.mockResolvedValue({ status, capacity });
    await expect(new RnNfcTagWriter(packageName).write(payload, TAG_URI)).resolves.toEqual({ status: 'failed', reason });
    expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
  });

  it.each([undefined, null, '', '   '])('writes without an app package name (%s)', async (missing) => {
    await expect(new RnNfcTagWriter(missing).write(payload, TAG_URI)).resolves.toEqual({status:'written'});
    expect(writtenUri(manager.ndefHandler.writeNdefMessage.mock.calls[0]![0])).toBe(TAG_URI);
  });
  it('fits the tag when capacity is exactly one URI', async () => {
    manager.ndefHandler.getNdefStatus.mockResolvedValueOnce({status:2,capacity:Ndef.encodeMessage([Ndef.uriRecord(TAG_URI)]).length});
    await expect(new RnNfcTagWriter(packageName).write(payload,TAG_URI)).resolves.toEqual({status:'written'});
  });

  it('does not mistake a resolved connect for successful writing', async () => {
    manager.ndefHandler.writeNdefMessage.mockRejectedValue(new Error('not connected'));
    await expect(new RnNfcTagWriter(packageName).write(payload, TAG_URI)).resolves.toEqual({ status: 'failed', reason: 'write_failed' });
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
  });

  it('reports native I/O errors but keeps verified writing after a cleanup error', async () => {
    manager.connect.mockRejectedValueOnce(new Error('connect failure'));
    await expect(new RnNfcTagWriter(packageName).write(payload, TAG_URI)).resolves.toEqual({ status: 'failed', reason: 'write_failed' });
    manager.getTag.mockResolvedValueOnce({ ...tag, techTypes: ['android.nfc.tech.NdefFormatable'] }).mockResolvedValueOnce({ ...tag, techTypes: ['android.nfc.tech.NdefFormatable'] });
    manager.ndefFormatableHandlerAndroid.formatNdef.mockRejectedValueOnce(new Error('format failure'));
    const writer = new RnNfcTagWriter(packageName);
    const review = await writer.write(payload,TAG_URI);
    if (review.status !== 'confirmation_required') throw Error('missing confirmation');
    await expect(writer.write(payload,TAG_URI,undefined,review.fingerprint)).resolves.toEqual({status:'failed',reason:'write_failed'});
    manager.cancelTechnologyRequest.mockRejectedValueOnce(new Error('cleanup failure'));
    await expect(new RnNfcTagWriter(packageName).write(payload, TAG_URI)).resolves.toEqual({ status: 'written' });
  });

  it('does not write after cancellation during connect and drains before reuse', async () => {
    let connect!: () => void;
    manager.connect.mockImplementationOnce(() => new Promise<void>((resolve) => { connect = resolve; }));
    const writer = new RnNfcTagWriter(packageName);
    const pending = writer.write(payload, TAG_URI);
    const cancellation = writer.cancel();
    await expect(writer.write(payload, TAG_URI)).resolves.toMatchObject({ status: 'failed' });
    connect();
    await cancellation;
    await expect(pending).resolves.toEqual({ status: 'failed', reason: 'cancelled' });
    expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
    await expect(writer.write(payload, TAG_URI)).resolves.toEqual({ status: 'written' });
  });

  it('withholds success after cancellation during native writing', async () => {
    let finishWrite!: () => void;
    manager.ndefHandler.writeNdefMessage.mockImplementationOnce(() => new Promise<void>((resolve) => { finishWrite = resolve; }));
    const writer = new RnNfcTagWriter(packageName);
    const pending = writer.write(payload, TAG_URI);
    await vi.waitFor(() => expect(manager.ndefHandler.writeNdefMessage).toHaveBeenCalledOnce());
    const cancellation = writer.cancel();
    finishWrite();
    await cancellation;
    await expect(pending).resolves.toEqual({ status: 'failed', reason: 'cancelled' });
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledOnce();
  });
});

// The discovery message is only enough to skip writing. After a write the live
// reader must confirm the bytes; a cached getTag would certify its own old value.
it.each(['ios', 'android'])('T112 skips an already exact URI even on a read-only card (%s)', async platform => {
  manager.getTag.mockResolvedValue({ ...tag, ndefMessage: [Ndef.uriRecord(TAG_URI)] });
  manager.ndefHandler.getNdefStatus.mockResolvedValue({status: 3, capacity: 256});
  await expect(new RnNfcTagWriter(null, platform).write(payload, TAG_URI)).resolves.toEqual({status:'written'});
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});
it.each(['ios', 'android'])('T112 verifies a write with a live NDEF read (%s)', async platform => {
  await expect(new RnNfcTagWriter(null, platform).write(payload,TAG_URI)).resolves.toEqual({status:'written'});
  expect(manager.ndefHandler.getNdefMessage).toHaveBeenCalledOnce();
  expect(manager.ndefHandler.writeNdefMessage.mock.invocationCallOrder[0]).toBeLessThan(manager.ndefHandler.getNdefMessage.mock.invocationCallOrder[0]!);
  if(platform==='android')expect(manager.ndefHandler.writeNdefMessage).toHaveBeenCalledWith(expect.any(Array),{reconnectAfterWrite:true});
});
it.each(['ios', 'android'])('T112 rejects differing readback (%s)', async platform => {
  manager.ndefHandler.getNdefMessage.mockResolvedValue({ndefMessage:[Ndef.uriRecord('https://different.example/tag')]});
  await expect(new RnNfcTagWriter(null, platform).write(payload,TAG_URI)).resolves.toEqual({status:'failed',reason:'write_failed'});
});

it('T112 retries a recoverable iOS write via its owning session and rechecks the card',async()=>{
 const error=new Error('connection lost');
 manager.ndefHandler.writeNdefMessage.mockRejectedValueOnce(error);
 const session={isOpen:()=>true,reconnect:vi.fn(async()=>true),diagnose:vi.fn(),registrationStarted:vi.fn(),afterClosed:vi.fn()};
 await expect(new RnNfcTagWriter(null,'ios').write(payload,TAG_URI,session)).resolves.toEqual({status:'written'});
 expect(session.reconnect).toHaveBeenCalledExactlyOnceWith(error,payload);
 expect(manager.getTag).toHaveBeenCalledTimes(2);
 expect(manager.ndefHandler.getNdefMessage).toHaveBeenCalledOnce();
 expect(manager.cancelTechnologyRequest).not.toHaveBeenCalled();
});
it('T112 rechecks before rewriting after a lost readback',async()=>{
 manager.ndefHandler.getNdefMessage.mockRejectedValueOnce(new Error('lost'));
 const session={isOpen:()=>true,reconnect:vi.fn(async()=>{manager.getTag.mockResolvedValue({...tag,ndefMessage:[Ndef.uriRecord(TAG_URI)]});return true;}),diagnose:vi.fn(),registrationStarted:vi.fn(),afterClosed:vi.fn()};
 await expect(new RnNfcTagWriter(null,'ios').write(payload,TAG_URI,session)).resolves.toEqual({status:'written'});
 expect(manager.ndefHandler.writeNdefMessage).toHaveBeenCalledOnce();
});

it.each(['android','ios'])('requires consent before replacing a foreign or mixed message on %s',async platform=>{
  const writer=new RnNfcTagWriter(null,platform);
  for(const records of [[Ndef.textRecord('foreign')],[Ndef.uriRecord(TAG_URI),Ndef.textRecord('foreign')]]) {
    manager.getTag.mockResolvedValue({...tag,ndefMessage:records});
    const result=await writer.write(payload,TAG_URI);
    expect(result.status).toBe('confirmation_required');
    expect(JSON.stringify(result)).not.toContain('foreign');
    expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
  }
});

it.each(['android','ios'])('checks the content again before using consent on %s',async platform=>{
  const writer=new RnNfcTagWriter(null,platform);
  const original={...tag,ndefMessage:[Ndef.uriRecord('https://test.invalid')]};
  manager.getTag.mockResolvedValue(original);
  const review=await writer.write(payload,TAG_URI);
  if(review.status!=='confirmation_required') throw Error('missing confirmation');
  manager.getTag.mockResolvedValueOnce({...original,ndefMessage:[Ndef.textRecord('other')]});
  const retry=()=>writer.write(payload,TAG_URI,undefined,review.fingerprint);
  expect((await retry()).status).toBe('confirmation_required');
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
  expect(await retry()).toEqual({status:'written'});
  expect(manager.ndefHandler.writeNdefMessage).toHaveBeenCalledOnce();
});

it('treats a failed iOS read as unknown and accepts an explicit zero-length message',async()=>{
  const {NfcError}=await import('react-native-nfc-manager');
  manager.getTag.mockResolvedValue({id:tag.id});
  const writer=new RnNfcTagWriter(null,'ios');
  manager.ndefHandler.getNdefMessage.mockRejectedValueOnce(Error('unknown'))
    .mockResolvedValueOnce(null).mockRejectedValueOnce(new NfcError.ZeroLengthMessage());
  for(let i=0;i<2;i++) expect(await writer.write(payload,TAG_URI)).toEqual({status:'failed',reason:'write_failed'});
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
  expect(await writer.write(payload,TAG_URI)).toEqual({status:'written'});
});

it('checks the live Android message when the discovery provides no records',async()=>{
  const writer=new RnNfcTagWriter(null);
  manager.getTag.mockResolvedValue({...tag,ndefMessage:undefined});
  manager.ndefHandler.getNdefMessage.mockResolvedValueOnce({ndefMessage:[Ndef.textRecord('foreign')]})
    .mockRejectedValueOnce(Error('lost'));
  expect((await writer.write(payload,TAG_URI)).status).toBe('confirmation_required');
  expect(await writer.write(payload,TAG_URI)).toEqual({status:'failed',reason:'write_failed'});
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});

it.each(['android','ios'])('aborts on cancellation while reading missing records on %s',async platform=>{
  const writer=new RnNfcTagWriter(null,platform);
  manager.getTag.mockResolvedValue({...tag,ndefMessage:undefined});
  let release!:()=>void;
  manager.ndefHandler.getNdefMessage.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({ndefMessage:[]});}));
  const writing=writer.write(payload,TAG_URI);
  await vi.waitFor(()=>expect(release).toBeDefined());
  const cancel=writer.cancel();
  release();
  await cancel;
  expect(await writing).toEqual({status:'failed',reason:'cancelled'});
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});

it('recognizes the native empty message formats and protects extra record IDs',async()=>{
  const writer=new RnNfcTagWriter(null);
  manager.getTag.mockResolvedValueOnce({...tag,ndefMessage:undefined})
    .mockResolvedValueOnce({...tag,ndefMessage:[{tnf:0,type:[],payload:[]}]})
    .mockResolvedValueOnce({...tag,ndefMessage:[{...Ndef.uriRecord(TAG_URI),id:[1]}]});
  manager.ndefHandler.getNdefMessage.mockResolvedValueOnce({type:'NDEF'});
  expect(await writer.write(payload,TAG_URI)).toEqual({status:'written'});
  expect(await writer.write(payload,TAG_URI)).toEqual({status:'written'});
  expect((await writer.write(payload,TAG_URI)).status).toBe('confirmation_required');
  expect(manager.ndefHandler.writeNdefMessage).toHaveBeenCalledTimes(2);
});

it('also protects existing UID assignments on both personalisation channels',async()=>{
  const {androidChannel,iosChannel}=await import('../../src/nfc/CardChannel');
  const {NfcTech}=await import('react-native-nfc-manager');
  const {records}=await import('../nfc/sunFixture');
  for(const make of [androidChannel,iosChannel]){
    const channel=async(ndefMessage:import('react-native-nfc-manager').NdefRecord[])=>{
      const discovery={...tag,techTypes:['android.nfc.tech.IsoDep'],tech:NfcTech.IsoDep,ndefMessage};
      return make(discovery);
    };
    const card=await channel([Ndef.textRecord('foreign')]);
    const request=await card!.reviewPersonalisation(TAG_URI);
    expect(request?.status).toBe('confirmation_required');
    expect(await card!.reviewPersonalisation(TAG_URI,request!.fingerprint)).toBeUndefined();
    for(const own of [[Ndef.uriRecord(TAG_URI)],records,[]]){
      expect(await (await channel(own))!.reviewPersonalisation(TAG_URI)).toBeUndefined();
    }
  }
});

it.each(['android','ios'])('reads missing records again before resuming personalisation on %s',async platform=>{
  const {androidChannel,iosChannel}=await import('../../src/nfc/CardChannel');
  const {NfcTech}=await import('react-native-nfc-manager');
  // The bridge can omit ndefMessage even though the library declares it required.
  const discovery={...tag,techTypes:[...tag.techTypes,'android.nfc.tech.IsoDep'],tech:NfcTech.IsoDep};
  Reflect.deleteProperty(discovery,'ndefMessage');
  const channel=platform==='android'?androidChannel(discovery):await iosChannel(discovery);
  manager.ndefHandler.getNdefMessage.mockResolvedValueOnce({ndefMessage:[Ndef.textRecord('old')]})
    .mockResolvedValueOnce({ndefMessage:[Ndef.textRecord('new')]}).mockRejectedValueOnce(Error('lost'));
  const request=await channel!.reviewPersonalisation(TAG_URI);
  expect(request?.status).toBe('confirmation_required');
  const changed=await channel!.reviewPersonalisation(TAG_URI,request!.fingerprint);
  expect(changed?.status).toBe('confirmation_required');
  expect(changed?.fingerprint).not.toBe(request!.fingerprint);
  await expect(channel!.reviewPersonalisation(TAG_URI,request!.fingerprint)).rejects.toThrow();
  if(platform==='android'){
    expect(manager.cancelTechnologyRequest).toHaveBeenCalledTimes(3);
    manager.getTag.mockResolvedValue({...tag,id:'AABB'});
    await expect(channel!.reviewPersonalisation(TAG_URI)).rejects.toThrow();
  }
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});

it.each([{tnf:1},{id:[1]},{type:[85]},{payload:[1]}])('never treats a nonempty record as empty (%j)',async change=>{
  manager.getTag.mockResolvedValue({...tag,ndefMessage:[{tnf:0,id:[],type:[],payload:[],...change}]});
  expect((await new RnNfcTagWriter(null).write(payload,TAG_URI)).status).toBe('confirmation_required');
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});

it('refuses an Android read without an NDEF result',async()=>{
  manager.getTag.mockResolvedValue({...tag,ndefMessage:undefined});
  manager.ndefHandler.getNdefMessage.mockResolvedValueOnce({});
  expect(await new RnNfcTagWriter(null).write(payload,TAG_URI)).toEqual({status:'failed',reason:'write_failed'});
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});

it('keeps consent specific to both the tag ID and the operation on the same content',async()=>{
  const writer=new RnNfcTagWriter(null);
  const original={...tag,ndefMessage:[Ndef.textRecord('foreign')]};
  manager.getTag.mockResolvedValueOnce(original).mockResolvedValueOnce({...original,id:'04AABBCC'})
    .mockResolvedValueOnce({...original,techTypes:['android.nfc.tech.NdefFormatable']});
  const result=await writer.write(payload,TAG_URI);
  if(result.status!=='confirmation_required') throw Error('missing confirmation');
  for(const uid of ['nfc:uid:v1:04AABBCC',payload]){
    expect((await writer.write(uid,TAG_URI,undefined,result.fingerprint)).status).toBe('confirmation_required');
  }
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
  expect(manager.ndefFormatableHandlerAndroid.formatNdef).not.toHaveBeenCalled();
});

it('does not accept an empty indication meant for the other native reader',async()=>{
  const {NfcError}=await import('react-native-nfc-manager');
  manager.getTag.mockResolvedValue({...tag,ndefMessage:undefined});
  manager.ndefHandler.getNdefMessage.mockRejectedValueOnce(new NfcError.ZeroLengthMessage())
    .mockResolvedValueOnce({type:'NDEF'});
  for(const platform of ['android','ios']){
    expect(await new RnNfcTagWriter(null,platform).write(payload,TAG_URI)).toEqual({status:'failed',reason:'write_failed'});
  }
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});

it.each(['ios','android'])('T181 never classifies an empty record beside a note as blank on %s',async platform=>{
  manager.getTag.mockResolvedValue({...tag,ndefMessage:[{tnf:0,id:[],type:[],payload:[]},Ndef.textRecord('Beispiel')]});
  const result=await new RnNfcTagWriter(null,platform).write(payload,TAG_URI);
  expect(result.status).toBe('confirmation_required');
  expect(manager.ndefHandler.writeNdefMessage).not.toHaveBeenCalled();
});
