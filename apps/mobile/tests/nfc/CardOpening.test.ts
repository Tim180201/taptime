import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppStateStatus } from 'react-native';
import type { ProductMembershipRole } from '../../src/auth/contracts';
import { CardOpening } from '../../src/nfc/CardOpening';
import { SunLinkReceiver } from '../../src/nfc/SunLink';
import { link, proof } from './sunFixture';

const stamp = 'taptime://lock-screen/stempeln';
function fixture(platform = 'ios', initial: string | null = null, role: ProductMembershipRole = 'employee') {
  let appState!: (value:AppStateStatus) => void;
  let url!: (value:{url:string}) => void;
  let changed!: () => void;
  const person = { userId:'one', organizationId:'company',role };
  let owner: typeof person | null = person;
  const stored = new Map<string,string>();
  const store = {
    read: async (key:string) => stored.get(key) ?? null,
    write: async (key:string,value:string) => { stored.set(key,value); },
  };
  const post = vi.fn(async () => ({status:'response',statusCode:200,contentType:'application/json',
    body:JSON.stringify({assignmentId:'11111111-2222-4333-8444-555555555555',
      nfcTagId:'11111111-2222-4333-8444-555555555556',subject:{type:'break'}})} as const));
  const session = {organizationId:person.organizationId,membershipId:'member',offline:false,current:() => true,
    readAgain:vi.fn(async () => 'saved' as const),capture:vi.fn(async () => 'saved' as const)};
  let end = () => {};
  const capture = {
    cardOwner: () => owner, linkSession: () => owner && session,
    waitForCaptureGrant: async () => {}, canReadCard: () => !!owner, getState: () => ({status:'ready'}),
    subscribe(listener: () => void) { changed = listener; return () => {}; },
    scan:vi.fn(async () => {}), listenForCards:vi.fn((_visible:() => boolean, _started?:()=>void) => new Promise<void>(resolve => { end = resolve; })),
    stopListening:vi.fn(async () => end()),
  };
  const setupActive = vi.fn(() => false);
  let control!: (url:string) => void;
  const service = new CardOpening(platform, {
    currentState:'active',addEventListener(_,listener) { appState = listener; return {remove() {}}; },
  }, {
    getInitialURL:async () => initial,
    addEventListener(_,listener) { url = listener; return {remove() {}}; },
  },store,new SunLinkReceiver(new URL('https://api.example.test'),{post},store),capture,{
    matches: url => url === stamp, setupActive,
    subscribe(receive) { control = receive; return () => {}; },
  });
  const cards = service.capability;
  const start = async (visible = true) => {
    service.start();
    cards.setVisible(visible);
    await service.restored();
    await vi.advanceTimersByTimeAsync(500);
  };
  return {start,cards,capture,session,post,stored,setupActive,stamp:() => control(stamp),stop:() => service.stop(),
    change:(userId:string | null) => { owner = userId ? {...person,userId} : null; changed?.(); },
    app:(state:AppStateStatus) => appState(state),link:(address = link) => url({url:address})};
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it.each(['employee','administrator'] as const)('opens one cold Stempeln read for %s and stays closed after cancellation',async role => {
  const h = fixture('ios',stamp,role);
  h.capture.scan.mockImplementationOnce(async () => h.cards.setVisible(true));
  await h.start();
  expect(h.cards.getState()).toMatchObject({opening:1,enabled:role === 'employee',notice:null});
  expect(h.cards.getState().lastStamp).toEqual({at:expect.any(Number),result:'started'});
  h.app('inactive');
  h.app('active');
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  expect(h.post).not.toHaveBeenCalled();
  expect(h.session.capture).not.toHaveBeenCalled();
  expect(h.stored.size).toBe(0);
  h.change(null);
  expect(h.cards.getState().lastStamp).toBeUndefined();
  h.stop();
});

it('waits for foreground, navigation and grant renewal on a warm control tap with auto-start off',async () => {
  const h = fixture();
  await h.start(false);
  await h.cards.setEnabled(false);
  let grant!: () => void;
  h.capture.waitForCaptureGrant = () => new Promise(resolve => { grant = resolve; });
  h.app('background');
  h.stamp();
  expect(h.cards.getState().opening).toBe(0);
  h.app('active');
  await vi.advanceTimersByTimeAsync(500);
  expect(h.cards.getState()).toMatchObject({opening:1,lastStamp:{result:'waiting'}});
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).not.toHaveBeenCalled();
  grant();
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  expect(h.cards.getState().lastStamp?.result).toBe('started');
  h.stop();
});

it.each(['cold','warm'] as const)('discards a signed-out %s control tap even when sign-in follows',async kind => {
  const h = fixture('ios',kind === 'cold' ? stamp : null);
  h.change(null);
  await h.start(false);
  if (kind === 'warm') h.stamp();
  expect(h.cards.getState()).toMatchObject({opening:0,lastStamp:{result:'sign_in'}});
  h.change('one');
  expect(h.cards.getState().lastStamp).toBeUndefined();
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.capture.scan).not.toHaveBeenCalled();
  h.stop();
});

it('ignores a foreign control URL and reports only a fixed result when the reader fails',async () => {
  const h = fixture('ios','foreign://lock-screen/stempeln','administrator');
  await h.start();
  expect(h.cards.getState().opening).toBe(0);
  expect(h.capture.scan).not.toHaveBeenCalled();
  h.capture.scan.mockRejectedValueOnce(new Error(link));
  h.stamp();
  await vi.advanceTimersByTimeAsync(500);
  expect(h.cards.getState().lastStamp).toEqual({at:expect.any(Number),result:'unavailable'});
  expect(JSON.stringify(h.cards.getState())).not.toContain(proof.e);
  h.stop();
});

it.each(['account','restart','next tap','account after UID','restart after UID'] as const)(
  'does not replace diagnostics with a late failure after %s',async phase => {
    const h = fixture('ios',null,'administrator');
    await h.start();
    let reject!: () => void;
    h.capture.scan.mockImplementationOnce(() => new Promise((_,fail) => { reject = () => fail(new Error(link)); }));
    if (phase.endsWith('UID')) h.link(link.split('?')[0]);
    else h.stamp();
    await vi.advanceTimersByTimeAsync(500);
    if (phase.startsWith('account')) { h.session.current = () => false; h.change('two'); }
    else if (phase.startsWith('restart')) { h.stop(); await h.start(); }
    else h.stamp();
    await vi.advanceTimersByTimeAsync(500);
    const last = h.cards.getState().lastStamp;
    reject();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.cards.getState().lastStamp).toEqual(last);
    expect(h.cards.getState().notice).toBeNull();
    h.stop();
  });

it.each(['before resume','during grant','same millisecond'] as const)(
  'keeps the newest Stempeln result when a second tap arrives %s',async phase => {
    const h = fixture('ios',null,'administrator');
    await h.start();
    let grant!: () => void;
    h.capture.waitForCaptureGrant = () => new Promise(resolve => { grant = resolve; });
    if (phase === 'before resume') h.app('inactive');
    h.stamp();
    await vi.advanceTimersByTimeAsync(phase === 'same millisecond' ? 0 : 20);
    h.stamp();
    const last = {at:Date.now(),result:'busy'};
    expect(h.cards.getState().lastStamp).toEqual(last);
    h.app('active');
    await vi.advanceTimersByTimeAsync(0);
    grant();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.capture.scan).toHaveBeenCalledOnce();
    expect(h.cards.getState().lastStamp).toEqual(last);
    h.stop();
  });

it('does not rearm a visible capture screen during an outstanding setup operation',async () => {
  const h = fixture();
  await h.start();
  h.setupActive.mockReturnValue(true);
  h.stamp();
  h.app('inactive');
  h.app('active');
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  expect(h.cards.getState().lastStamp?.result).toBe('setup');
  h.stop();
});

for (const enabled of [false,true]) {
  it.each(['arrival','resume','grant'] as const)(
    `protects card setup at control %s and preserves auto-start (${enabled}) on the next visit`,async phase => {
      const h = fixture('ios',null,'administrator');
      await h.start(false);
      await h.cards.setEnabled(enabled);
      h.app('inactive');
      h.setupActive.mockReturnValue(phase === 'arrival');
      h.stamp();
      h.setupActive.mockReturnValue(phase === 'resume');
      h.app('active');
      h.setupActive.mockReturnValue(phase === 'grant');
      await vi.advanceTimersByTimeAsync(500);
      expect(h.cards.getState()).toMatchObject({opening:phase === 'grant' ? 1 : 0,lastStamp:{result:'setup'}});
      expect(h.capture.scan).not.toHaveBeenCalled();
      h.setupActive.mockReturnValue(false);
      h.cards.setVisible(true);
      await vi.advanceTimersByTimeAsync(500);
      expect(h.capture.scan).toHaveBeenCalledTimes(enabled ? 1 : 0);
      expect(h.cards.getState().lastStamp?.result).toBe('setup');
      h.stop();
    });
}

it.each(['queued','resolving','physical read'] as const)(
  'keeps auto-start suppressed when Stempeln meets setup and a card is already %s',async phase => {
    const h = fixture('ios',null,'administrator');
    await h.start(false);
    await h.cards.setEnabled(true);
    h.cards.setSetupVisible(true);
    if (phase === 'queued') h.app('inactive');
    const answer = h.post.getMockImplementation()!;
    h.post.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve,750));
      return answer();
    });
    const physical = phase === 'physical read';
    h.link(physical ? link.split('?')[0] : link);
    h.stamp();
    h.app('active');
    h.cards.setSetupVisible(false);
    h.cards.setVisible(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.cards.getState()).toMatchObject({opening:1,processing:!physical});
    expect(h.capture.scan).toHaveBeenCalledTimes(physical ? 1 : 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.session.capture).toHaveBeenCalledTimes(physical ? 0 : 1);
    expect(h.capture.scan).toHaveBeenCalledTimes(physical ? 1 : 0);
    h.stop();
  });

it.each(['card queued','card processing','control queued','control waiting'] as const)(
  'gives a card link priority over Stempeln (%s)',async order => {
    const h = fixture('ios',null,'administrator');
    await h.start(false);
    if (order.endsWith('queued')) h.app('inactive');
    if (order.startsWith('card')) { h.link(); h.stamp(); }
    else { h.stamp(); h.link(); }
    h.app('active');
    h.cards.setVisible(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.session.capture).toHaveBeenCalledOnce();
    expect(h.capture.scan).not.toHaveBeenCalled();
    expect(h.cards.getState().lastStamp).toEqual({at:expect.any(Number),result:'busy'});
    h.stop();
  });

it.each(['scanning','requested'] as const)('never adds a second reader when a reader is %s',async phase => {
  const h = fixture('ios',null,'administrator');
  await h.start(false);
  if (phase === 'requested') h.link(link.split('?')[0]);
  else h.capture.getState = () => ({status:'scanning'});
  h.stamp();
  h.capture.getState = () => ({status:'ready'});
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.cards.getState().opening).toBe(phase === 'requested' ? 1 : 0);
  expect(h.capture.scan).toHaveBeenCalledTimes(phase === 'requested' ? 1 : 0);
  h.stop();
});

it.each(['account','background','leave','scan','background before resume'] as const)(
  'expires a control request on %s before the reader is ready',async reason => {
    const h = fixture('ios',null,'administrator');
    await h.start();
    h.capture.canReadCard = () => false;
    if (reason === 'background before resume') h.app('inactive');
    h.stamp();
    await vi.advanceTimersByTimeAsync(500);
    if (reason === 'account') { h.session.current = () => false; h.change('two'); }
    else if (reason === 'leave') h.cards.setVisible(false);
    else if (reason === 'scan') {
      h.capture.getState = () => ({status:'scanning'});
      h.cards.setVisible(true);
      h.capture.getState = () => ({status:'ready'});
    } else h.app('background');
    h.capture.canReadCard = () => true;
    h.app('active');
    h.cards.setVisible(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.capture.scan).not.toHaveBeenCalled();
    h.stop();
  });

it.each([['administrator',false],['standortleitung',false],['employee',true]] as const)(
  'defaults to the role of %s and persists a switch per person across restarts',async (role,enabled) => {
    const h = fixture('ios',null,role);
    await h.start(false);
    expect(h.cards.getState().enabled).toBe(enabled);
    await h.cards.setEnabled(!enabled);
    h.change('two');
    await vi.advanceTimersByTimeAsync(500);
    expect(h.cards.getState().enabled).toBe(enabled);
    h.change('one');
    await vi.advanceTimersByTimeAsync(500);
    expect(h.cards.getState().enabled).toBe(!enabled);
    h.stop();
    await h.start(false);
    expect(h.cards.getState().enabled).toBe(!enabled);
    expect(h.capture.scan).not.toHaveBeenCalled();
    h.stop();
  });

it('starts once per iPhone opening, including after cancellation and inactive transitions',async () => {
  const h = fixture();
  await h.start();
  h.app('inactive');
  h.app('active');
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(10000);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  h.app('background');
  h.app('active');
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).toHaveBeenCalledTimes(2);
  h.stop();
});

it('starts on returning to capture from settings but stays closed in other views',async () => {
  const h = fixture();
  await h.start();
  h.cards.setVisible(false);
  h.app('background');
  h.app('active');
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  h.cards.setVisible(false);
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).toHaveBeenCalledTimes(3);
  h.stop();
});

it('never starts the automatic reader for a cold or warm Universal Link',async () => {
  const h = fixture('ios',link);
  await h.start();
  expect(h.session.capture).toHaveBeenCalledOnce();
  h.app('background');
  h.app('active');
  h.link();
  await vi.advanceTimersByTimeAsync(500);
  expect(h.cards.getState()).toMatchObject({notice:'duplicate',opening:2});
  expect(h.capture.scan).not.toHaveBeenCalled();
  expect(h.post).toHaveBeenCalledOnce();
  expect(h.session.capture).toHaveBeenCalledOnce();
  expect(JSON.stringify(h.cards.getState())).not.toContain(proof.e);
  h.stop();
});

it('keeps the reader closed across a background round trip during link resolution',async () => {
  const h = fixture('ios',link);
  const answer = h.post.getMockImplementation()!;
  h.post.mockImplementationOnce(async () => {
    await new Promise(resolve => setTimeout(resolve,1500));
    return answer();
  });
  await h.start();
  h.app('background');
  h.app('active');
  await vi.advanceTimersByTimeAsync(2000);
  expect(h.capture.scan).not.toHaveBeenCalled();
  expect(h.session.capture).toHaveBeenCalledOnce();
  expect(h.post).toHaveBeenCalledOnce();
  h.app('background');
  h.app('active');
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  h.stop();
});

it('discards a signed-out opening and does not retry after sign-in',async () => {
  const h = fixture('ios',link);
  h.change(null);
  await h.start();
  expect(h.cards.getState().notice).toBe('sign_in');
  h.change('one');
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.post).not.toHaveBeenCalled();
  expect(h.capture.scan).not.toHaveBeenCalled();
  h.stop();
});

it('never lends a warm tap awaiting foreground to a new session',async () => {
  const h = fixture();
  await h.start(false);
  h.app('background');
  h.link();
  h.session.current = () => false;
  h.change('two');
  h.app('active');
  await vi.advanceTimersByTimeAsync(500);
  expect(h.post).not.toHaveBeenCalled();
  expect(h.cards.getState().opening).toBe(0);
  h.stop();
});

const withoutProof = [
  ['UID', link.split('?')[0]],
  ['damaged SUN', link.slice(0,-1)],
] as const;

it.each(withoutProof)('opens the normal reader once for a cold %s notification', async (_,address) => {
  const h = fixture('ios',address);
  await h.start();
  expect(h.capture.scan).toHaveBeenCalledOnce();
  expect(h.cards.getState()).toMatchObject({opening:1,notice:null,processing:false});
  h.app('inactive');
  h.app('active');
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  expect(h.session.readAgain).not.toHaveBeenCalled();
  expect(h.session.capture).not.toHaveBeenCalled();
  expect(h.post).not.toHaveBeenCalled();
  expect(h.stored.size).toBe(0);
  h.stop();
});

it.each(withoutProof)('returns to capture for a warm %s notification even with automatic scanning off', async (_,address) => {
  const h = fixture();
  await h.start(false);
  await h.cards.setEnabled(false);
  const before = new Map(h.stored);
  h.app('background');
  h.link(address);
  h.app('active');
  await vi.advanceTimersByTimeAsync(500);
  expect(h.cards.getState()).toMatchObject({opening:1,notice:null,enabled:false});
  expect(h.capture.scan).not.toHaveBeenCalled();
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  expect(h.session.readAgain).not.toHaveBeenCalled();
  expect(h.session.capture).not.toHaveBeenCalled();
  expect(h.post).not.toHaveBeenCalled();
  expect(h.stored).toEqual(before);
  h.stop();
});

it.each(withoutProof)('discards a signed-out %s notification with the sign-in notice', async (_,address) => {
  const h = fixture('ios',address);
  h.change(null);
  await h.start(false);
  expect(h.cards.getState().notice).toBe('sign_in');
  h.change('one');
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.capture.scan).not.toHaveBeenCalled();
  expect(h.post).not.toHaveBeenCalled();
  expect(h.stored.size).toBe(0);
  h.stop();
});

it('drops a requested UID read when the account changes before capture becomes visible', async () => {
  const h = fixture('ios',withoutProof[0][1]);
  await h.start(false);
  expect(h.cards.getState().opening).toBe(1);
  h.session.current = () => false;
  h.change('two');
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).not.toHaveBeenCalled();
  h.stop();
});

it('waits for the local grant with auto-start off and consumes the request before scanning', async () => {
  const h = fixture('ios',withoutProof[0][1],'administrator');
  let ready = false;
  h.capture.canReadCard = () => ready;
  await h.start();
  expect(h.capture.scan).not.toHaveBeenCalled();
  ready = true;
  h.capture.scan.mockImplementationOnce(async () => h.cards.setVisible(true));
  h.cards.setVisible(true);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  h.stop();
});

it('does not open a second reader when the UID notification arrives during a scan', async () => {
  const h = fixture();
  await h.start();
  h.capture.getState = () => ({status:'scanning'});
  h.capture.canReadCard = () => false;
  h.link(withoutProof[0][1]);
  h.capture.getState = () => ({status:'ready'});
  h.capture.canReadCard = () => true;
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  h.stop();
});

it('cannot release a newer read when an earlier grant check completes', async () => {
  const h = fixture('ios',null,'administrator');
  await h.start();
  const grants: (() => void)[] = [];
  h.capture.waitForCaptureGrant = () => new Promise<void>(resolve => grants.push(resolve));
  h.link(withoutProof[0][1]);
  await vi.advanceTimersByTimeAsync(0);
  h.link(withoutProof[1][1]);
  await vi.advanceTimersByTimeAsync(0);
  grants[0]();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.capture.scan).not.toHaveBeenCalled();
  grants[1]();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.capture.scan).toHaveBeenCalledOnce();
  h.stop();
});

it.each(['inactive','background','other tab'] as const)(
  'only starts a pending UID read in the current foreground capture view (%s)', async transition => {
    const h = fixture('ios',withoutProof[0][1],'administrator');
    h.capture.canReadCard = () => false;
    await h.start();
    if (transition === 'other tab') h.cards.setVisible(false);
    else h.app(transition);
    h.capture.canReadCard = () => true;
    h.change('one');
    expect(h.capture.scan).not.toHaveBeenCalled();
    h.app('active');
    h.cards.setVisible(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.capture.scan).toHaveBeenCalledTimes(transition === 'inactive' ? 1 : 0);
    h.stop();
  });

it('discards a warm UID notification received while signed out even if login finishes before resume', async () => {
  const h = fixture();
  h.change(null);
  await h.start(false);
  h.app('background');
  h.link(withoutProof[0][1]);
  h.change('one');
  h.app('active');
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.cards.getState().notice).toBe('sign_in');
  expect(h.capture.scan).not.toHaveBeenCalled();
  expect(h.post).not.toHaveBeenCalled();
  expect(h.stored.size).toBe(0);
  h.stop();
});

it.each(['SUN link','restart'])('forgets a pending physical read after a new %s', async next => {
  const h = fixture('ios',null,'administrator');
  await h.start(false);
  h.link(withoutProof[0][1]);
  expect(h.cards.getState().opening).toBe(1);
  if (next === 'restart') {
    h.stop();
    await h.start(false);
  } else h.link();
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.session.capture).toHaveBeenCalledTimes(next === 'restart' ? 0 : 1);
  expect(h.capture.scan).not.toHaveBeenCalled();
  h.stop();
});

it('closes a manual Android reader on background and navigation when automatic scans are disabled',async () => {
  const h = fixture('android',null,'administrator');
  await h.start();
  expect(h.capture.listenForCards).not.toHaveBeenCalled();
  h.app('background');
  expect(h.capture.stopListening).toHaveBeenCalledOnce();
  h.app('active');
  h.cards.setVisible(false);
  expect(h.capture.stopListening).toHaveBeenCalledTimes(2);
  h.stop();
});

it('listens on Android only in the visible capture view, stopping in setup, background and on disable',async () => {
  const h = fixture('android');
  await h.start(false);
  expect(h.capture.listenForCards).not.toHaveBeenCalled();
  h.cards.setVisible(true);
  const listening = h.capture.listenForCards.mock.calls[0][0];
  expect(listening()).toBe(true);
  h.cards.setVisible(false);
  expect(listening()).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.capture.stopListening).toHaveBeenCalledOnce();
  expect(h.capture.listenForCards).toHaveBeenCalledOnce();
  h.cards.setVisible(true);
  h.app('background');
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.capture.stopListening).toHaveBeenCalledTimes(2);
  expect(h.capture.listenForCards).toHaveBeenCalledTimes(2);
  h.app('active');
  await h.cards.setEnabled(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.capture.stopListening).toHaveBeenCalledTimes(3);
  expect(h.capture.listenForCards).toHaveBeenCalledTimes(3);
  h.stop();
});

it('warns after repeated Android registration failures, backs off and clears on registration', async()=>{
  const h=fixture('android');
  const listen=h.capture.listenForCards;
  listen.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
  await h.start();
  expect(h.cards.getState().readerUnavailable).toBeFalsy();
  await vi.advanceTimersByTimeAsync(200);
  expect(h.cards.getState().readerUnavailable).toBe(true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(listen).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(3000);
  expect(listen).toHaveBeenCalledTimes(4);
  listen.mock.calls[3][1]!();
  expect(h.cards.getState().readerUnavailable).toBeFalsy();
  h.stop();
});

it('drops the warning and delayed retry when leaving capture',async()=>{
  const h=fixture('android');
  const listen=h.capture.listenForCards;
  listen.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
  await h.start();
  await vi.advanceTimersByTimeAsync(200);
  expect(h.cards.getState().readerUnavailable).toBe(true);
  h.cards.setVisible(false);
  expect(h.cards.getState().readerUnavailable).toBeFalsy();
  await vi.advanceTimersByTimeAsync(6000);
  expect(listen).toHaveBeenCalledTimes(3);
  h.cards.setVisible(true);
  expect(listen).toHaveBeenCalledTimes(4);
  h.stop();
});

it.each(['account','screen'])('ignores a late registration failure after changing the Android %s',async change=>{
  const h=fixture('android');
  let fail!:()=>void;
  const listen=h.capture.listenForCards;
  listen.mockImplementationOnce(()=>new Promise<void>((_,reject)=>{fail=()=>reject(Error());}))
    .mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
  await h.start();
  if(change==='account') h.change('two'); else h.cards.setVisible(false);
  await vi.advanceTimersByTimeAsync(0);
  fail();
  await vi.advanceTimersByTimeAsync(0);
  h.cards.setVisible(true);
  await vi.advanceTimersByTimeAsync(400);
  expect(listen).toHaveBeenCalledTimes(3);
  expect(h.cards.getState().readerUnavailable).toBeFalsy();
  h.stop();
});

it('does not clear another account’s warning on a stale registration callback',async()=>{
  const h=fixture('android');
  await h.start();
  const listen=h.capture.listenForCards;
  const previous=listen.mock.calls[0][1]!;
  listen.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
  h.change('two');
  await vi.advanceTimersByTimeAsync(800);
  expect(h.cards.getState().readerUnavailable).toBe(true);
  previous();
  expect(h.cards.getState().readerUnavailable).toBe(true);
  h.stop();
});

it('T181 pauses failed retries in the background and starts fresh on resume',async()=>{
  const h=fixture('android');
  const listen=h.capture.listenForCards;
  listen.mockRejectedValue(Error('synthetic fault'));
  await h.start();
  await vi.advanceTimersByTimeAsync(500);
  expect(h.cards.getState().readerUnavailable).toBe(true);
  h.app('background');
  const calls=listen.mock.calls.length;
  await vi.advanceTimersByTimeAsync(15000);
  expect(listen).toHaveBeenCalledTimes(calls);
  h.app('active');
  await vi.advanceTimersByTimeAsync(10);
  expect(listen).toHaveBeenCalledTimes(calls+1);
  expect(h.cards.getState().readerUnavailable).toBeFalsy();
  h.stop();
});
