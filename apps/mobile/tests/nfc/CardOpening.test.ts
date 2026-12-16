import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppStateStatus } from 'react-native';
import type { ProductMembershipRole } from '../../src/auth/contracts';
import { CardOpening } from '../../src/nfc/CardOpening';
import { SunLinkReceiver } from '../../src/nfc/SunLink';
import { link, proof } from './sunFixture';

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
  const session = {organizationId:person.organizationId,offline:false,current:() => true,
    readAgain:vi.fn(async () => {}),capture:vi.fn(async () => {})};
  let end = () => {};
  const capture = {
    cardOwner: () => owner, linkSession: () => owner && session,
    waitForCaptureGrant: async () => {}, canReadCard: () => !!owner, getState: () => ({status:'ready'}),
    subscribe(listener: () => void) { changed = listener; return () => {}; },
    scan:vi.fn(async () => {}), listenForCards:vi.fn((_visible:() => boolean) => new Promise<void>(resolve => { end = resolve; })),
    stopListening:vi.fn(async () => end()),
  };
  const service = new CardOpening(platform, {
    currentState:'active',addEventListener(_,listener) { appState = listener; return {remove() {}}; },
  }, {
    getInitialURL:async () => initial,
    addEventListener(_,listener) { url = listener; return {remove() {}}; },
  },store,new SunLinkReceiver(new URL('https://api.example.test'),{post},store),capture);
  const cards = service.capability;
  const start = async (visible = true) => {
    service.start();
    cards.setVisible(visible);
    await service.restored();
    await vi.advanceTimersByTimeAsync(500);
  };
  return {start,cards,capture,session,post,stored,stop:() => service.stop(),
    change:(userId:string | null) => { owner = userId ? {...person,userId} : null; changed?.(); },
    app:(state:AppStateStatus) => appState(state),link:(address = link) => url({url:address})};
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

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
