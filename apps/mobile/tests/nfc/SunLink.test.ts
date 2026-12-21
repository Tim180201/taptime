import { afterEach, expect, it, vi } from 'vitest';
import { proofFromLink, proofFromMessage, proofFromRecords, readCardProof } from '../../src/nfc/SunCardRead';
import { SunLinkReceiver } from '../../src/nfc/SunLink';
import type { AuthenticatedHttpResult } from '../../src/transport/AuthenticatedHttpRequestExecutor';
import { link, proof, message, records, file } from './sunFixture';

const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const card = { assignmentId: uuid(1), nfcTagId: uuid(2), customerId: uuid(3) };
const resolved = { status: 'response', statusCode: 200, contentType: 'application/json',
  body: JSON.stringify({ assignmentId: card.assignmentId, nfcTagId: card.nfcTagId,
    subject: { type: 'work', target: { targetType: 'customer', targetId: card.customerId } } }) } as const;

function fixture() {
  const values = new Map<string,string>();
  const store = { read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => { values.set(key, value); } };
  const post = vi.fn(async (_url: URL, _body: string): Promise<AuthenticatedHttpResult> => resolved);
  const session = { organizationId: uuid(4), membershipId: uuid(5), offline: false, current: () => true,
    readAgain: vi.fn(async () => 'saved' as const), capture: vi.fn(async () => 'saved' as const) };
  const notice = vi.fn();
  const start = () => new SunLinkReceiver(new URL('https://api.example.test'), { post }, store);
  const receiver = start();
  return { values, store, post, notice, session, start, open: () => receiver.open(link,session,notice) };
}
afterEach(() => vi.useRealTimers());

it('accepts only the two prescribed records, no AAR and the exact HTTPS proof', () => {
  expect(proofFromMessage(message)).toEqual(proof);
  expect(proofFromRecords(records)).toEqual(proof);
  expect(proofFromRecords([...records,{tnf:4}])).toBeUndefined();
  expect(proofFromRecords([records[1],records[0]])).toBeUndefined();
  expect(proofFromMessage([...message,0])).toBeUndefined();
  // Change each header independently while keeping the entire URI valid.
  const second = 3 + records[0].type.length;
  for (const index of [0,1,2,3,second,second+1,second+2,second+3,second+4]) {
    const changed = [...message];
    changed[index]++;
    expect(proofFromMessage(changed)).toBeUndefined();
  }
  for (const change of [{tnf:1},{type:[0]},{payload:[0]},{id:[1]}]) {
    expect(proofFromRecords([{...records[0],...change},records[1]])).toBeUndefined();
  }
  for (const change of [{tnf:4},{type:[0]},{type:[0x55,0]},{id:[1]},{payload:[3,...records[1].payload.slice(1)]}]) {
    expect(proofFromRecords([records[0],{...records[1],...change}])).toBeUndefined();
  }
  for (const bad of [link.slice(0,-1),link+'A',link.toLowerCase(),link.replace(proof.e,proof.e.slice(1)),
    link.replace('k=1','k=x'),link.replace('k=1','k=01'),link.replace('&e=', '&E='),link.split('&c=')[0],
    link.replace('https:', 'http:'),link.replace('taptura.de', 'taptura.de.example'),link+'#',link+'\n',link+'&k=1']) {
    expect(proofFromLink(bad)).toBeUndefined();
  }
});

it('drops incomplete, oversized or failed card reads and closes the same channel',async () => {
  for (const fault of ['selection','selection-code','length','oversized','status','status-code','short','removed']) {
    const close = vi.fn(async () => {});
    const transceive = vi.fn(async (apdu:number[]) => {
      if (apdu[1] === 0xa4) return [fault === 'selection' ? 0x91 : 0x90,fault === 'selection-code' ? 1 : 0];
      if (fault === 'removed') throw new Error('card removed');
      const data = file.slice(apdu[6],apdu[6] + apdu[9]);
      if (apdu[6] === 0 && fault === 'length') data[0] = 1;
      if (apdu[6] === 0 && fault === 'oversized') data[1] = 255;
      if (fault === 'short') data.pop();
      return [...data, fault === 'status' ? 0x90 : 0x91, fault === 'status-code' ? 1 : 0];
    });
    expect(await readCardProof({connect:async () => {},transceive,close})).toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
    expect(transceive).toHaveBeenCalledTimes(fault.startsWith('selection') ? 1 : 2);
  }
});

it('serializes simultaneous openings and remembers only fingerprints across restarts for 24 hours', async () => {
  vi.useFakeTimers();
  const h = fixture();
  await Promise.all([h.open(),h.open()]);
  await h.start().open(link,h.session,h.notice);
  expect(h.post).toHaveBeenCalledOnce();
  expect(h.post.mock.calls[0][0].pathname).toBe('/v3/scan-context/resolve');
  expect(JSON.parse(h.post.mock.calls[0][1])).toEqual({organizationId:uuid(4),sunProof:proof});
  expect(h.session.capture).toHaveBeenCalledExactlyOnceWith(card,proof,new Date().toISOString());
  expect(h.session.readAgain).not.toHaveBeenCalled();
  expect(h.notice.mock.calls).toEqual([['duplicate'],['duplicate']]);
  for (const value of h.values.values()) for (const data of [link,proof.e,proof.c]) expect(value).not.toContain(data);
  vi.advanceTimersByTime(23 * 60 * 60 * 1000);
  h.notice.mockClear();
  await h.start().open(link,h.session,h.notice);
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('duplicate');
  expect(h.post).toHaveBeenCalledOnce();
  expect(h.session.capture).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(60 * 60 * 1000);
  await h.open();
  expect(h.session.capture).toHaveBeenCalledTimes(2);
});

it('purges expired fingerprints on all pages while keeping a recent duplicate on another page', async () => {
  vi.useFakeTimers();
  const h = fixture();
  const open = (key: number) => h.start().open(link.replace('k=1', 'k=' + key), h.session, h.notice);
  const write = vi.spyOn(h.store, 'write');
  for (let key = 1; key <= 81; key++) await open(key);
  expect(write).toHaveBeenCalledTimes(2 * 81);
  vi.advanceTimersByTime(23 * 60 * 60 * 1000);
  await open(82);
  vi.advanceTimersByTime(60 * 60 * 1000 + 1);
  write.mockClear();
  await open(83);
  expect([...h.values.values()].flatMap(value => JSON.parse(value))).toHaveLength(2);
  expect(write).toHaveBeenCalledTimes(h.values.size + 1);
  await open(82);
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('duplicate');
  expect(h.post).toHaveBeenCalledTimes(83);
  expect(write).toHaveBeenCalledTimes(h.values.size + 1);
});

it('keeps all live claims at capacity and bounds each secure value until expiry', async () => {
  vi.useFakeTimers();
  const h = fixture();
  for (let i=1;i<=101;i++) {
    await h.start().open(link.replace('k=1','k='+i),h.session,h.notice);
    vi.advanceTimersByTime(1);
  }
  expect(h.values.size).toBe(5);
  for (const value of h.values.values()) expect(value.length).toBeLessThan(2048);
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('full');
  expect(h.session.capture).toHaveBeenCalledTimes(100);
  h.notice.mockClear();
  await h.start().open(link.replace('k=1','k=2'),h.session,h.notice);
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('duplicate');
  await h.open();
  expect(h.notice.mock.calls).toEqual([['duplicate'],['duplicate']]);
  expect(h.post).toHaveBeenCalledTimes(101);
  expect(h.session.capture).toHaveBeenCalledTimes(100);
  const next = link.replace('k=1','k=102');
  await h.start().open(next,{...h.session,offline:true},h.notice);
  expect(h.notice).toHaveBeenLastCalledWith('full');
  expect(h.session.readAgain).not.toHaveBeenCalled();
  vi.advanceTimersByTime(24 * 60 * 60 * 1000);
  await h.start().open(next,h.session,h.notice);
  expect(h.session.capture).toHaveBeenCalledTimes(101);
  expect(h.post).toHaveBeenCalledTimes(102);
});

it('does not trust an unexpected assignment, subject or target returned by lookup',async () => {
  const valid = JSON.parse(resolved.body);
  for (const changes of [{extra:1},{assignmentId:'x'},{nfcTagId:'x'},{subject:{type:'break',target:{}}},
    {subject:{type:'project',target:valid.subject.target}},{subject:{type:'work',extra:1,target:valid.subject.target}},
    ...[{targetType:'project'},{targetId:'x'},{extra:1}].map(fields =>
      ({subject:{type:'work',target:{...valid.subject.target,...fields}}}))]) {
    const h = fixture();
    h.post.mockResolvedValueOnce({...resolved,body:JSON.stringify({...valid,...changes})});
    await h.open();
    expect(h.notice).toHaveBeenCalledWith('unavailable');
    expect(h.session.capture).not.toHaveBeenCalled();
    expect(h.session.readAgain).not.toHaveBeenCalled();
  }
});

it('discards an unauthenticated opening and never processes a changed session', async () => {
  const h = fixture();
  await h.start().open(link,null,h.notice);
  expect(h.notice).toHaveBeenCalledWith('sign_in');
  expect(h.post).not.toHaveBeenCalled();
  h.post.mockImplementationOnce(async () => { h.session.current = () => false; return resolved; });
  await h.open();
  expect(h.session.capture).not.toHaveBeenCalled();
  expect(h.session.readAgain).not.toHaveBeenCalled();
});

it.each(['offline','network','500','timeout'] as const)('starts one fresh read on %s and ignores late resolution', async reason => {
  vi.useFakeTimers();
  const h = fixture();
  h.session.offline = reason === 'offline';
  if (reason === 'network') h.post.mockRejectedValueOnce(new Error('offline'));
  if (reason === '500') h.post.mockResolvedValueOnce({...resolved,statusCode:500});
  if (reason === 'timeout') h.post.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(resolved),3100)));
  const opening = h.open();
  await vi.advanceTimersByTimeAsync(2999);
  if (reason === 'timeout') expect(h.session.readAgain).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(h.session.readAgain).toHaveBeenCalledOnce();
  await opening;
  await vi.advanceTimersByTimeAsync(100);
  expect(h.session.readAgain).toHaveBeenCalledOnce();
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('second_tap');
  expect(h.session.capture).not.toHaveBeenCalled();
  if (reason === 'offline') expect(h.post).not.toHaveBeenCalled();
});

it.each([[404,'unassigned'],[401,'sign_in'],[400,'unavailable'],[200,'unavailable']] as const)(
  'never starts the reader for a definitive or malformed response (%s)', async (statusCode,notice) => {
    const h = fixture();
    h.post.mockResolvedValueOnce(statusCode === 401 ? {status:'authority_rejected'} : {...resolved,statusCode,body:'{}'});
    await h.open();
    expect(h.notice).toHaveBeenCalledExactlyOnceWith(notice);
    expect(h.session.capture).not.toHaveBeenCalled();
    expect(h.session.readAgain).not.toHaveBeenCalled();
  });

it.each(['unassigned','unavailable','sign_in'] as const)('remembers %s instead of claiming a booking after restart',async result=>{
  const h=fixture();
  h.post.mockResolvedValueOnce(result==='sign_in'?{status:'authority_rejected'}:{...resolved,statusCode:result==='unassigned'?404:400});
  await h.open();
  await h.start().open(link,h.session,h.notice);
  expect(h.notice.mock.calls).toEqual([[result],[result]]);
  expect(h.post).toHaveBeenCalledOnce();
  expect(h.session.capture).not.toHaveBeenCalled();
});

it('does not confirm or repeat an uncertain local capture after restart',async()=>{
  const h=fixture();
  h.session.capture.mockRejectedValueOnce(Error('lost reply'));
  await h.open();
  await h.start().open(link,h.session,h.notice);
  expect(h.notice).toHaveBeenLastCalledWith('unknown');
  expect(h.session.capture).toHaveBeenCalledOnce();
});

it('retains the claim if the app stops between append and receipt, including legacy entries',async()=>{
  const h=fixture();
  const write=h.store.write;
  h.store.write=vi.fn(write).mockImplementationOnce(write).mockRejectedValueOnce(Error('interrupted'));
  await h.open();
  expect(h.session.capture).toHaveBeenCalledOnce();
  expect(h.notice).not.toHaveBeenCalled();
  await h.start().open(link,h.session,h.notice);
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('unknown');
  expect(h.session.capture).toHaveBeenCalledOnce();
});

it('does not capture if the initial claim cannot be stored',async()=>{
  const h=fixture();
  h.store.write=vi.fn().mockRejectedValue(Error('storage'));
  await h.open();
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('unknown');
  expect(h.session.capture).not.toHaveBeenCalled();
});

it.each(['unassigned','not_saved','unknown'] as const)('remembers the local result %s for physical fallback too',async result=>{
  const h=fixture();
  const session={...h.session,offline:true,readAgain:vi.fn(async()=>result)};
  await h.start().open(link,session,h.notice);
  await h.start().open(link,session,h.notice);
  expect(h.notice.mock.calls).toEqual([['second_tap'],[result]]);
  expect(session.readAgain).toHaveBeenCalledOnce();
});

it.each(['membershipId','organizationId'] as const)('does not replay another account’s result or capture again on a different %s',async field=>{
  const h=fixture();
  await h.open();
  await h.start().open(link,{...h.session,[field]:uuid(19)},h.notice);
  expect(h.notice).toHaveBeenLastCalledWith('unknown');
  await h.start().open(link,h.session,h.notice);
  expect(h.notice).toHaveBeenLastCalledWith('duplicate');
  expect(h.session.capture).toHaveBeenCalledOnce();
  for(const value of h.values.values()) for(const raw of [uuid(4),uuid(5),'duplicate']) expect(value).not.toContain(raw);
});

it('serializes an old runtime finishing while a new receiver starts',async()=>{
  const h=fixture();
  await Promise.all([h.open(),h.start().open(link,h.session,h.notice)]);
  expect(h.session.capture).toHaveBeenCalledOnce();
  expect(h.notice).toHaveBeenCalledExactlyOnceWith('duplicate');
});

it.each(['receipt','error'])('keeps a late %s private if the account changes during storage access',async mode=>{
  const h=fixture();
  await h.open();
  const read=h.store.read;
  h.store.read=async key=>{
    h.session.current=()=>false;
    if(mode==='error') throw Error('storage');
    return read(key);
  };
  await h.start().open(link,h.session,h.notice);
  expect(h.notice).not.toHaveBeenCalled();
  expect(h.session.capture).toHaveBeenCalledOnce();
});

it('T181 restores a cancelled offline read after reconnecting and receiving the same link twice',async()=>{
  const h=fixture();
  const readAgain=vi.fn(async()=> 'not_saved' as const);
  await h.start().open(link,{...h.session,offline:true,readAgain},h.notice);
  await Promise.all([h.open(),h.start().open(link,h.session,h.notice)]);
  expect(h.notice.mock.calls).toEqual([['second_tap'],['not_saved'],['not_saved']]);
  expect(readAgain).toHaveBeenCalledOnce();
  expect(h.post).not.toHaveBeenCalled();
  expect(h.session.capture).not.toHaveBeenCalled();
});
