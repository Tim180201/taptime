import { expect, it, vi } from 'vitest';
import { MobileBranding } from '../../src/branding/MobileBranding';
import { OfflineCaptureDatabase } from '../../src/offline/OfflineCaptureDatabase';
import { NodeSqliteOfflineConnection } from '../support/NodeSqliteOfflineConnection';
import { brandOwner as owner, brandResponse, sampleBrand } from '../support/brandingFixture';
const current = () => true;
const first = {organizationName:brandResponse.organizationName, branding:sampleBrand, etag:'"one"'};
const response = (value: unknown = brandResponse, etag = first.etag) =>
  new Response(JSON.stringify(value), {headers:{'Content-Type':'application/json', ETag:etag}});

async function setup() {
  const connection = new NodeSqliteOfflineConnection();
  const db = new OfflineCaptureDatabase(async () => connection,new Uint8Array(32));
  expect(await db.initialize()).toEqual({status:'ready'});
  const send = vi.fn<typeof fetch>().mockResolvedValue(response());
  const mobile = new MobileBranding('https://api.example.invalid/',send,async () => {});
  await mobile.openStorage(db,owner);
  return {connection,db,send,mobile};
}
it('T149b reads its own cached row and sends the persisted ETag only on the next resolution', async () => {
  const {mobile,db,send,connection} = await setup();
  try {
    await mobile.refresh(owner,'session-token',current);
    expect(send.mock.calls[0]?.[0]).toBe('https://api.example.invalid/v1/branding');
    const init = send.mock.calls[0]?.[1];
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer session-token');
    expect(new Headers(init?.headers).has('if-none-match')).toBe(false);
    expect.soft(new Headers(init?.headers).get('cache-control'),'initial request cache policy').toBe('no-store');
    expect(mobile.forOwner(owner)).toEqual(first);
    const cold = new MobileBranding('https://api.example.invalid/',send,async () => {});
    const query = vi.spyOn(connection,'getFirstAsync');
    await cold.openStorage(db,owner);
    expect(query.mock.calls.map(call=>call[0])).toHaveLength(1);
    expect(query.mock.calls[0]?.[0]).toMatch(/FROM offline_branding/i);
    expect(cold.forOwner(owner)).toEqual(first);
    expect(send).toHaveBeenCalledOnce();
    send.mockResolvedValueOnce(new Response(null,{status:304}));
    await cold.refresh(owner,'session-token',current);
    expect(new Headers(send.mock.calls[1]?.[1]?.headers).get('if-none-match')).toBe(first.etag);
    expect.soft(new Headers(send.mock.calls[1]?.[1]?.headers).get('cache-control'),'conditional request cache policy').toBe('no-store');
    expect(cold.forOwner(owner)).toEqual(first);
    send.mockResolvedValueOnce(response({...brandResponse,version:2,organizationName:'Werk Zwei'},'"two"'));
    await cold.refresh(owner,'session-token',current);
    expect(await db.readBranding(owner)).toEqual({...first,organizationName:'Werk Zwei',etag:'"two"'});
    send.mockResolvedValueOnce(response({...brandResponse,version:3,branding:null}));
    await cold.refresh(owner,'session-token',current);
    expect(cold.forOwner(owner)).toBeNull();
    expect(await db.readBranding(owner)).toBeNull();
  } finally { await db.close(); }
});
it.each(['organizationId','userId','membershipId'] as const)('T149b isolates and purges a changed %s before the new response', async field => {
  const {mobile,db,send} = await setup();
  const foreign = {...owner,[field]:'other'};
  try {
    await mobile.refresh(owner,'token',current);
    expect(mobile.forOwner(foreign)).toBeNull();
    expect(await db.readBranding(foreign)).toBeNull();
    send.mockRejectedValue(new Error('offline'));
    const transition = mobile.refresh(foreign,'other-token',current);
    expect(mobile.forOwner(owner)).toBeNull();
    await transition;
    expect(new Headers(send.mock.calls[1]?.[1]?.headers).has('if-none-match')).toBe(false);
    expect(await db.readBranding(owner)).toBeNull();
  } finally { await db.close(); }
});
it.each(['404','503','network','invalid PNG','foreign brand','foreign removal'])('T149b keeps cache and ETag on %s', async kind => {
  const {mobile,db,send} = await setup();
  try {
    await mobile.refresh(owner,'token',current);
    if (kind === 'network') send.mockRejectedValueOnce(new Error('offline'));
    else if (kind === '404' || kind === '503') send.mockResolvedValueOnce(new Response(null,{status:Number(kind)}));
    else if (kind === 'invalid PNG') send.mockResolvedValueOnce(response({...brandResponse,branding:{...sampleBrand,light:{...sampleBrand.light,logo:'broken'}}},'"bad"'));
    else send.mockResolvedValueOnce(response({...brandResponse,organizationId:'foreign',branding:kind==='foreign removal'?null:sampleBrand},'"bad"'));
    await mobile.refresh(owner,'token',current);
    expect(send).toHaveBeenCalledTimes(2);
    expect(mobile.forOwner(owner)).toEqual(first);
    expect(await db.readBranding(owner)).toEqual(first);
  } finally { await db.close(); }
});
it.each(['signed out','superseded resolution','session expired'] as const)('T149b discards a late response after %s', async reason => {
  const {mobile,db,send} = await setup();
  try {
    await mobile.refresh(owner,'token',current);
    let finish!: (value:Response) => void;
    send.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    let valid = true;
    const slow = mobile.refresh(owner,'token',()=>valid);
    await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
    if (reason === 'signed out') await mobile.signOut();
    else if (reason === 'session expired') valid = false;
    else {
      send.mockResolvedValueOnce(response({...brandResponse,branding:null}));
      await mobile.refresh(owner,'token',current);
    }
    finish(response({...brandResponse,organizationName:'Too late'},'"late"'));
    await slow;
    expect(mobile.forOwner(owner)).toEqual(reason==='session expired'?first:null);
    expect(await db.readBranding(owner)).toEqual(reason==='session expired'?first:null);
  } finally { await db.close(); }
});

it('T149b validates PNGs after the first frame and only checks colors on a cache read', async () => {
  const {db,connection,send} = await setup();
  try {
    let painted!: () => void;
    const afterFrame = vi.fn(()=>new Promise<void>(resolve=>{painted=resolve;}));
    const mobile = new MobileBranding('https://api.example.invalid/',send,afterFrame);
    await mobile.openStorage(db,owner);
    const decode = vi.spyOn(globalThis,'atob');
    try {
      const loading = mobile.refresh(owner,'token',current);
      await vi.waitFor(()=>expect(afterFrame).toHaveBeenCalledOnce());
      expect(mobile.forOwner(owner)).toBeNull();
      expect(decode).not.toHaveBeenCalled();
      painted(); await loading;
      expect(decode).toHaveBeenCalledTimes(Object.keys(sampleBrand).length);
      decode.mockClear();
      expect(await db.readBranding(owner)).toEqual(first);
      expect(decode).not.toHaveBeenCalled();
      for (const variant of ['light','dark'] as const) {
        await db.saveBranding(owner,first);
        await connection.runAsync(`UPDATE offline_branding SET ${variant}_accent=?`,['broken']);
        expect(await db.readBranding(owner)).toBeNull();
      }
    } finally {decode.mockRestore();}
  } finally { await db.close(); }
});

it('T149b discards an old storage read after logout or rebinding', async () => {
  const {db,send} = await setup();
  try {
    for (const transition of ['logout','new database']) {
      const mobile = new MobileBranding('https://api.example.invalid/',send,async () => {});
      let finish!: (v:typeof first) => void;
      const loading = mobile.openStorage({readBranding:()=>new Promise(r=>{finish=r;}),saveBranding:vi.fn(),clearBranding:vi.fn(async()=>{})},owner);
      if (transition === 'logout') await mobile.signOut();
      else await mobile.openStorage(db,{...owner,userId:'new'});
      finish(first); await loading;
      expect(mobile.forOwner(owner)).toBeNull();
    }
  } finally { await db.close(); }
});

it('T149b keeps a new account in memory when the old database is protected and persists only into its new binding', async () => {
  const {db,send,mobile} = await setup();
  const next = {...owner,userId:'replacement'};
  try {
    await mobile.refresh(owner,'token',current);
    send.mockResolvedValueOnce(response({...brandResponse,organizationName:'New account'},'"new"'));
    await mobile.refresh(next,'other token',current);
    expect(await db.readBranding(next)).toBeNull();
    send.mockResolvedValueOnce(new Response(null,{status:304}));
    await mobile.refresh(next,'other token',current);
    expect(new Headers(send.mock.calls[2]?.[1]?.headers).get('if-none-match')).toBe('"new"');
    expect(mobile.forOwner(next)?.organizationName).toBe('New account');
    await mobile.openStorage(db,next);
    expect((await db.readBranding(next))?.organizationName).toBe('New account');
  } finally { await db.close(); }
});

it.each(['oversized','redirected','wrong status'] as const)('T149b rejects a present brand body when the response is %s',async kind => {
  const {mobile,db,send} = await setup();
  try {
    await mobile.refresh(owner,'token',current);
    const changed = {...brandResponse,organizationName:'Unaccepted'};
    const {BRANDING_MAX_BYTES} = await import('@taptime/core');
    const body = JSON.stringify(changed) + (kind === 'oversized' ? ' '.repeat(BRANDING_MAX_BYTES) : '');
    const next = new Response(body,{status:kind === 'wrong status' ? 503 : 200});
    if (kind === 'redirected') Object.defineProperty(next,'redirected',{value:true});
    send.mockResolvedValueOnce(next);
    await mobile.refresh(owner,'token',current);
    expect(mobile.forOwner(owner)).toEqual(first);
    expect(await db.readBranding(owner)).toEqual(first);
  } finally {await db.close();}
});

it('T149b drops a late body waiting for its frame after the session expires',async () => {
  const {db,send} = await setup();
  try {
    let finish!: () => void, valid = true;
    const mobile = new MobileBranding('https://api.example.invalid/',send,() => new Promise(r=>{finish=r;}));
    await mobile.openStorage(db,owner);
    const loading = mobile.refresh(owner,'token',()=>valid);
    await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
    valid = false; finish(); await loading;
    expect(mobile.forOwner(owner)).toBeNull();
    expect(await db.readBranding(owner)).toBeNull();
  } finally {await db.close();}
});

it.each(['logout','different live owner'] as const)('T149b purges a late storage binding after %s',async kind => {
  const {mobile,db,send} = await setup();
  try {
    await mobile.refresh(owner,'token',current);
    mobile.closeStorage();
    if (kind === 'logout') await mobile.signOut();
    else {
      send.mockRejectedValueOnce(new Error('offline'));
      await mobile.refresh({...owner,userId:'different'},'new token',current);
    }
    await mobile.openStorage(db,owner);
    expect(await db.readBranding(owner)).toBeNull();
    expect(mobile.forOwner(owner)).toBeNull();
  } finally {await db.close();}
});

it('T149b orders persistence before a subscriber signing out on delivery of a brand',async () => {
  const {mobile,db} = await setup();
  try {
    const unsubscribe = mobile.subscribe(() => {
      if (mobile.forOwner(owner)) void mobile.signOut();
    });
    try {
      await mobile.refresh(owner,'token',current);
      expect(mobile.forOwner(owner)).toBeNull();
      expect(await db.readBranding(owner)).toBeNull();
    } finally {unsubscribe();}
  } finally {await db.close();}
});
it('T149b cancels a pending conditional request when the session ends before opening its cache',async () => {
  const {db,send} = await setup();
  try {
    const mobile = new MobileBranding('https://api.example.invalid/',send,async()=>{});
    let read!: () => void;
    const storage = mobile.openStorage({saveBranding:vi.fn(),clearBranding:vi.fn(async()=>{}),
      readBranding:()=>new Promise(r=>{read=()=>r(first);})},owner);
    const load = mobile.refresh(owner,'token',current);
    await mobile.signOut();
    read(); await Promise.all([storage,load]);
    expect(send).not.toHaveBeenCalled();
    expect(mobile.forOwner(owner)).toBeNull();
  } finally {await db.close();}
});

it('T147a saves, reads and removes branding after upgrading each supported V8–V10 schema',async () => {
  const {OFFLINE_SCHEMA_V8,OFFLINE_SCHEMA_V9,OFFLINE_SCHEMA_V10} = await import('../../src/offline/OfflineCaptureDatabase');
  for (const [version,schema] of [[8,OFFLINE_SCHEMA_V8],[9,OFFLINE_SCHEMA_V9],[10,OFFLINE_SCHEMA_V10]] as const) {
    const connection = new NodeSqliteOfflineConnection();
    const db = new OfflineCaptureDatabase(async () => connection,new Uint8Array(32));
    try {
      await connection.execAsync(schema + `PRAGMA user_version=${version};`);
      expect(await db.initialize()).toEqual({status:'ready'});
      await db.saveBranding(owner,first);
      expect(await db.readBranding(owner)).toEqual(first);
      await db.clearBranding();
      expect(await db.readBranding(owner)).toBeNull();
    } finally { await db.close(); }
  }
});
