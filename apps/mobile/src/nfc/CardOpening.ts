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
  listenForCards(visible: () => boolean): Promise<void>;
  stopListening(): Promise<void>;
}
export interface CardOpeningState {
  readonly enabled: boolean | null;
  readonly preferenceError?: boolean;
  readonly notice: LinkNotice | null;
  readonly opening: number;
  readonly processing: boolean;
}
export interface CardOpeningCapability {
  getState(): CardOpeningState;
  subscribe(listener: () => void): () => void;
  setVisible(visible: boolean): void;
  setEnabled(enabled: boolean): Promise<void>;
}
interface Links {
  getInitialURL(): Promise<string | null>;
  addEventListener(type: 'url', receive: (event: {url: string}) => void): {remove(): void};
}

const initial: CardOpeningState = { enabled: null, notice: null, opening: 0, processing: false };
const preference = (owner: Owner) => 'nfc.scan.v1.' + owner.organizationId + '.' + owner.userId;

// Own the initial URL, subsequent deliveries and auto-start in one place. React receives
// only the preference, fixed notice codes and a signal to return to the capture tab.
export class CardOpening {
  private state = initial;
  private listeners = new Set<() => void>();
  private subscriptions: (() => void)[] = [];
  private lifetime = 0;
  private active = false;
  private ready = false;
  private initialRead = false;
  private visible = false;
  private opened = false;
  private processing = 0;
  private pending: { url: string | null; session?: LinkSession | null }[] = [];
  private requestedRead: { session: LinkSession; grantReady: boolean } | null = null;
  private preferenceKey: string | null = null;
  private listening = false;
  private startTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly platform: string,
    private readonly app: AppStatePort,
    private readonly links: Links,
    private readonly store: CardStore,
    private readonly receiver: SunLinkReceiver,
    private readonly capture: Capture,
  ) {}

  readonly capability: CardOpeningCapability = Object.freeze({
    getState: () => this.state,
    subscribe: (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); },
    setVisible: (visible: boolean) => {
      if (this.visible && !visible) {
        this.requestedRead = null;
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
        this.requestedRead = null;
        this.opened = this.pending.length > 0 || this.processing > 0;
        this.active = false;
      } else this.active = state === 'active';
      this.update();
    });
    this.subscriptions.push(() => app.remove(), this.capture.subscribe(() => this.update()));
    if (this.platform !== 'ios') { this.initialRead = true; return; }
    const receive = (url: string | null) => {
      if (this.lifetime !== lifetime || !url || !/^https:\/\/taptura\.de\/tag(?:[?#]|$)/.test(url)) return;
      this.opened = true;
      clearTimeout(this.startTimer);
      this.startTimer = undefined;
      // Plain UID links and damaged proofs can only request a physical read.
      const address = proofFromLink(url) ? url : null;
      if (!this.pending.some(item => item.url === address)) {
        // Cold starts bind after account restoration. Never reassign a warm tap
        // to an account that signs in while the app is resuming.
        this.pending.push({ url: address, session: this.ready ? this.capture.linkSession() : undefined });
      }
      this.update();
    };
    const subscription = this.links.addEventListener('url', event => receive(event.url));
    this.subscriptions.push(() => subscription.remove());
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
    this.pending = [];
    this.requestedRead = null;
    this.processing = 0;
    this.preferenceKey = null;
    this.state = initial;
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

  private update() {
    if (!this.ready || !this.initialRead) return;
    const owner = this.capture.cardOwner();
    const key = owner && preference(owner);
    if (this.preferenceKey !== key) {
      this.preferenceKey = key;
      this.publish({enabled:null,notice:null,preferenceError:false});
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
      for (const {url, session: original} of this.pending.splice(0)) {
        const session = original === undefined ? this.capture.linkSession() : original;
        if (session && !session.current()) continue;
        this.requestedRead = null;
        if (url === null) {
          if (!session) { this.notice('sign_in'); continue; }
          const request = {session, grantReady:false};
          this.requestedRead = request;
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
      if (!this.requestedRead.session.current() || this.capture.getState().status === 'scanning') {
        this.requestedRead = null;
      } else if (this.requestedRead.grantReady && this.active && this.visible && this.capture.canReadCard()) {
        this.requestedRead = null;
        void this.capture.scan().catch(() => this.notice('unavailable'));
      }
    }
    const eligible = () => this.lifetime === lifetime && this.active && this.visible
      && key !== null && this.preferenceKey === key && this.state.enabled === true;
    if (!eligible()) {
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
      void this.capture.listenForCards(eligible).catch(() => undefined).finally(() => {
        this.listening = false;
        if (this.lifetime === lifetime) {
          this.startTimer = setTimeout(() => { this.startTimer = undefined; this.update(); }, 300);
        }
      });
    }
  }
}
