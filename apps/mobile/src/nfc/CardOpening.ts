import type { ProductSessionContext } from '../auth/contracts';
import type { AppStatePort } from '../runtime/AppStateAutoRefreshLifecycle';
import { proofFromLink } from './SunCardRead';
import type { CardStore, LinkNotice, LinkSession, SunLinkReceiver } from './SunLink';

type Owner = Pick<ProductSessionContext, 'organizationId' | 'userId' | 'role'>;
interface Capture {
  cardOwner(): Owner | null;
  linkSession(): LinkSession | null;
  waitForCaptureGrant(): Promise<void>;
  canReadCard(): boolean;
  getState(): { readonly status: string };
  subscribe(listener: () => void): () => void;
  scan(): Promise<void>;
  listenForCards(visible: () => boolean, started: () => void): Promise<void>;
  stopListening(): Promise<void>;
}
export interface StampControl {
  matches(url: string): boolean;
  setupActive(): boolean;
  subscribe(receive: (url: string) => void): () => void;
}
type StampTap = { readonly at: number };
type StampResult = 'waiting' | 'started' | 'setup' | 'busy' | 'sign_in' | 'discarded' | 'unavailable';
export interface CardOpeningState {
  readonly enabled: boolean | null;
  readonly readerUnavailable?: boolean;
  readonly preferenceError?: boolean;
  readonly notice: LinkNotice | null;
  readonly opening: number;
  readonly processing: boolean;
  readonly lastStamp?: { readonly at: number; readonly result: StampResult };
}
export interface CardOpeningCapability {
  getState(): CardOpeningState;
  subscribe(listener: () => void): () => void;
  setVisible(visible: boolean): void;
  setSetupVisible(visible: boolean): void;
  setEnabled(enabled: boolean): Promise<void>;
}
interface Links {
  getInitialURL(): Promise<string | null>;
  addEventListener(type: 'url', receive: (event: {url: string}) => void): {remove(): void};
}

const initial: CardOpeningState = { enabled: null, notice: null, opening: 0, processing: false };
const preference = (owner: Owner) => 'nfc.scan.v1.' + owner.organizationId + '.' + owner.userId;

// Own the initial URL, subsequent deliveries and auto-start in one place. React receives
// only the preference, fixed notices, a tap diagnostic and a signal to return to capture.
export class CardOpening {
  private state = initial;
  private listeners = new Set<() => void>();
  private subscriptions: (() => void)[] = [];
  private lifetime = 0;
  private active = false;
  private ready = false;
  private initialRead = false;
  private visible = false;
  private setupVisible = false;
  private opened = false;
  private processing = 0;
  private latestTap?: StampTap;
  private pending: { url: string | null; session?: LinkSession | null; tap?: StampTap }[] = [];
  private requestedRead: { session: LinkSession; grantReady: boolean; tap?: StampTap } | null = null;
  private preferenceKey: string | null = null;
  private listening = false;
  private readerFailures = 0;
  private startTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly platform: string,
    private readonly app: AppStatePort,
    private readonly links: Links,
    private readonly store: CardStore,
    private readonly receiver: SunLinkReceiver,
    private readonly capture: Capture,
    private readonly control?: StampControl,
  ) {}

  readonly capability: CardOpeningCapability = Object.freeze({
    getState: () => this.state,
    subscribe: (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); },
    setSetupVisible: (visible: boolean) => { this.setupVisible = visible; },
    setVisible: (visible: boolean) => {
      if (this.visible && !visible) {
        if (this.platform === 'android' && !this.listening) void this.capture.stopListening();
        this.endRead('discarded');
        if (!this.processing && !this.pending.length) this.opened = false;
      }
      this.visible = visible;
      this.update();
    },
    setEnabled: async (enabled: boolean) => {
      const key = this.preferenceKey;
      if (!key) return;
      try {
        await this.store.write(key, enabled ? '1' : '0');
        if (key === this.preferenceKey) { this.publish({enabled,preferenceError:false}); this.update(); }
      } catch { if (key === this.preferenceKey) this.publish({preferenceError:true}); }
    },
  });

  start() {
    const lifetime = ++this.lifetime;
    this.active = this.app.currentState === 'active';
    const app = this.app.addEventListener('change', state => {
      if (state === 'background') {
        if (this.platform === 'android' && this.visible && !this.listening) void this.capture.stopListening();
        this.endRead('discarded');
        this.dropPendingStamp('discarded');
        this.opened = this.pending.length > 0 || this.processing > 0;
        this.active = false;
      } else this.active = state === 'active';
      this.update();
    });
    this.subscriptions.push(() => app.remove(), this.capture.subscribe(() => this.update()));
    if (this.platform !== 'ios') { this.initialRead = true; return; }
    const receive = (url: string | null) => {
      if (this.lifetime !== lifetime || !url) return;
      const tap = this.control?.matches(url) ? {at: Date.now()} : undefined;
      if (tap) this.latestTap = tap;
      if (tap === undefined && !/^https:\/\/taptura\.de\/tag(?:[?#]|$)/.test(url)) return;
      this.opened = true;
      clearTimeout(this.startTimer);
      this.startTimer = undefined;
      // A card delivery wins over the button, regardless of startup delivery order.
      if (tap !== undefined) {
        // Keep the existing read's auto-start suppression even if setup is still visible.
        if (this.processing || this.pending.length || this.requestedRead || this.capture.getState().status === 'scanning') {
          return this.stamp(tap, 'busy');
        }
        if (this.inSetup()) return this.skipForSetup(tap);
      } else {
        this.dropPendingStamp('busy');
        if (this.requestedRead?.tap !== undefined) this.endRead('busy');
      }
      // The control, UID links and damaged proofs can only request a physical read.
      const address = tap === undefined && proofFromLink(url) ? url : null;
      if (!this.pending.some(item => item.url === address)) {
        // Cold starts bind after account restoration. Never reassign a warm tap
        // to an account that signs in while the app is resuming.
        this.pending.push({ url: address, tap, session: this.ready ? this.capture.linkSession() : undefined });
      }
      this.update();
    };
    const subscription = this.links.addEventListener('url', event => receive(event.url));
    this.subscriptions.push(() => subscription.remove());
    if (this.control) this.subscriptions.push(this.control.subscribe(receive));
    void this.links.getInitialURL().then(receive, () => undefined).then(() => {
      if (lifetime === this.lifetime) { this.initialRead = true; this.update(); }
    });
  }

  async restored() {
    const lifetime = this.lifetime;
    if (!this.capture.cardOwner()) await this.capture.waitForCaptureGrant();
    if (this.lifetime !== lifetime) return;
    this.ready = true;
    this.update();
  }

  stop() {
    this.lifetime++;
    for (const unsubscribe of this.subscriptions.splice(0)) unsubscribe();
    clearTimeout(this.startTimer);
    clearTimeout(this.noticeTimer);
    this.startTimer = undefined;
    this.ready = this.initialRead = this.active = this.opened = this.visible = false;
    this.setupVisible = false;
    this.latestTap = undefined;
    this.pending = [];
    this.requestedRead = null;
    this.processing = 0;
    this.preferenceKey = null;
    this.state = initial;
    this.readerFailures = 0;
    if (this.listening) void this.capture.stopListening();
  }

  private publish(change: Partial<CardOpeningState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  private notice(notice: LinkNotice) {
    this.publish({notice});
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.publish({notice:null}), 6000);
  }

  private inSetup() {
    return this.setupVisible || this.control?.setupActive();
  }

  private skipForSetup(tap: StampTap) {
    // The setup view stayed open. Its next regular transition to capture still owns auto-start.
    if (!this.visible) this.opened = false;
    this.stamp(tap, 'setup');
  }

  private stamp(tap: StampTap | undefined, result: StampResult) {
    // Completions can arrive after a newer tap, even within the same millisecond.
    if (tap && tap === this.latestTap) this.publish({lastStamp: {at:tap.at, result}});
  }

  private dropPendingStamp(result: StampResult) {
    const stamp = this.pending.find(item => item.tap !== undefined);
    if (!stamp) return;
    this.pending = this.pending.filter(item => item !== stamp);
    this.stamp(stamp.tap, result);
  }

  private endRead(result: StampResult) {
    const request = this.requestedRead;
    this.requestedRead = null;
    this.stamp(request?.tap, result);
  }

  private resetReaderFailures() {
    this.readerFailures = 0;
    if (this.state.readerUnavailable) this.publish({readerUnavailable:false});
  }

  private update() {
    if (!this.ready || !this.initialRead) return;
    const owner = this.capture.cardOwner();
    const key = owner && preference(owner);
    if (this.preferenceKey !== key) {
      const clearTap = this.preferenceKey !== null || this.state.lastStamp?.result === 'sign_in';
      if (clearTap) this.latestTap = undefined;
      this.preferenceKey = key;
      this.publish({enabled:null,notice:null,preferenceError:false,lastStamp:clearTap ? undefined : this.state.lastStamp});
      if (owner && key) {
        void this.store.read(key).then(value => {
          if (key !== this.preferenceKey) return;
          this.publish({enabled: value === null ? owner.role === 'employee' : value === '1'});
          this.update();
        }, () => { if (key === this.preferenceKey) this.publish({enabled:false}); });
      }
    }
    const lifetime = this.lifetime;
    if (this.active && this.pending.length) {
      for (const {url, session: original, tap} of this.pending.splice(0)) {
        const session = original === undefined ? this.capture.linkSession() : original;
        if (session && !session.current()) continue;
        if (tap && this.inSetup()) { this.skipForSetup(tap); continue; }
        this.requestedRead = null;
        if (url === null) {
          if (!session) {
            if (tap !== undefined) this.stamp(tap, 'sign_in');
            else this.notice('sign_in');
            continue;
          }
          const request = {session, tap, grantReady:false};
          this.requestedRead = request;
          this.stamp(tap, 'waiting');
          this.publish({opening:this.state.opening + 1,notice:null});
          // Other foreground listeners can start renewal in the same AppState
          // dispatch. Wait for it before opening a reader it would cancel.
          void Promise.resolve().then(() => this.capture.waitForCaptureGrant()).then(() => {
            if (this.requestedRead !== request) return;
            this.requestedRead.grantReady = true;
            this.update();
          });
          continue;
        }
        this.processing++;
        this.publish({opening:this.state.opening + 1,notice:null,processing:true});
        void this.receiver.open(url, session && {
          ...session, current: () => this.lifetime === lifetime && session.current(),
        }, notice => { if (this.lifetime === lifetime) this.notice(notice); }).finally(() => {
          if (this.lifetime !== lifetime) return;
          this.processing--;
          if (this.processing > 0) return;
          this.publish({processing:false, ...(this.state.notice === 'second_tap' ? {notice:null} : {})});
        });
      }
    }
    // Wait for navigation and the local grant. An already open reader handles
    // a late notification itself. Consume the request before scan publishes state.
    if (this.requestedRead) {
      const {session, tap} = this.requestedRead;
      if (!session.current()) {
        this.requestedRead = null;
      } else if (this.capture.getState().status === 'scanning') {
        this.endRead('busy');
      } else if (tap && this.inSetup()) {
        this.requestedRead = null;
        this.skipForSetup(tap);
      } else if (this.requestedRead.grantReady && this.active && this.visible && this.capture.canReadCard()) {
        this.endRead('started');
        const started = this.state.lastStamp;
        void this.capture.scan().catch(() => {
          if (this.lifetime !== lifetime || !session.current() || this.state.lastStamp !== started) return;
          this.stamp(tap, 'unavailable');
          this.notice('unavailable');
        });
      }
    }
    const eligible = () => this.lifetime === lifetime && this.active && this.visible
      && key !== null && this.preferenceKey === key && this.state.enabled === true;
    if (!eligible()) {
      this.resetReaderFailures();
      clearTimeout(this.startTimer);
      this.startTimer = undefined;
      if (this.listening) void this.capture.stopListening();
      return;
    }
    if (!this.capture.canReadCard()) return;
    if (this.platform === 'ios') {
      if (this.opened || this.startTimer !== undefined) return;
      // A warm Universal Link can arrive alongside the active notification.
      this.startTimer = setTimeout(() => {
        this.startTimer = undefined;
        if (!eligible() || this.opened || !this.capture.canReadCard()) return;
        this.opened = true;
        void this.capture.scan().catch(() => this.notice('unavailable'));
      }, 350);
    } else if (this.platform === 'android' && !this.listening && !this.startTimer) {
      this.listening = true;
      const registered = () => { if (eligible()) this.resetReaderFailures(); };
      void this.capture.listenForCards(eligible, registered).catch(() => {
        if (eligible() && ++this.readerFailures === 3) this.publish({ readerUnavailable: true });
      }).finally(() => {
        this.listening = false;
        if (eligible()) {
          const delay = this.state.readerUnavailable ? 5000 : 300;
          this.startTimer = setTimeout(() => { this.startTimer = undefined; this.update(); }, delay);
        } else this.update();
      });
    }
  }
}
