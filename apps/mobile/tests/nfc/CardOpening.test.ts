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
    waitForCaptureGrant: async () => {}, canReadCard: () => !!owner,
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
  return {start,cards,capture,session,post,stop:() => service.stop(),
    change:(userId:string | null) => { owner = userId ? {...person,userId} : null; changed?.(); },
    app:(state:AppStateStatus) => appState(state),link:() => url({url:link})};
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

it('suppresses automatic starts for malformed card addresses too',async () => {
  const h = fixture('ios',link.slice(0,-1));
  await h.start();
  expect(h.post).not.toHaveBeenCalled();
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
