import type { NfcPayload, NfcScanCaptureResult, NfcScanPort } from '@taptime/core';
import type { Discovery, NfcCaptureLifecyclePort } from './RnNfcScanAdapter';
import type { CapturedTagAction } from './IosNfcSession';

export type NfcCaptureOwner = 'lifecycle' | 'administration';
export interface AdministrationCardOperation {
  claim(payload: NfcPayload): void;
  finish(): void;
}
type CardReader = NfcScanPort & Pick<NfcCaptureLifecyclePort, 'scanWithTagAction'>;
export type ScopedNfcCapturePort = NfcScanPort & NfcCaptureLifecyclePort & {
  beginCardOperation?(): CardReader & { finish(): void };
};
export interface NativeNfcIngressCapturePort {
  readonly waitingForAdministrationCard?: boolean;
  beginCardOperation?(): AdministrationCardOperation;
  consume(): NfcScanCaptureResult | null;
}

/** Ensures one native capture can belong to exactly one product flow. */
export class ExclusiveNfcCaptureArbiter {
  private activeReader: { owner: NfcCaptureOwner; listening?: boolean; card?: AdministrationCardOperation } | null = null;

  constructor(
    private readonly native: NfcCaptureLifecyclePort & { scan(owner: NfcCaptureOwner): Promise<NfcScanCaptureResult> },
    private readonly ingress: NativeNfcIngressCapturePort | null = null,
  ) {}

  scope(owner: NfcCaptureOwner): ScopedNfcCapturePort {
    const reader = (operation?: AdministrationCardOperation): CardReader => ({
      scan: () => this.scan(owner, undefined, operation),
      ...(owner === 'administration' && this.native.scanWithTagAction !== undefined
        ? { scanWithTagAction: (action: CapturedTagAction) => this.scan(owner, action, operation) } : {}),
    });
    const begin = this.ingress?.beginCardOperation?.bind(this.ingress);
    const open = new Set<AdministrationCardOperation>();
    const finish = (card: AdministrationCardOperation) => {
      if (open.delete(card)) card.finish();
    };
    const cancel = () => {
      // An abandoned network check or inspection response no longer owns the card.
      // An active reader releases it once its native work drains.
      for (const card of open) {
        if (card !== this.activeReader?.card) finish(card);
      }
      return this.cancel(owner);
    };
    return Object.freeze({
      ...reader(),
      ...(owner === 'lifecycle' && this.native.readAgain ? {
        readAgain: () => this.scan(owner, undefined, undefined, true),
      } : {}),
      ...(owner === 'lifecycle' && this.native.listen ? {
        listen: async (deliver: Discovery, started?: () => void) => {
          if (this.activeReader || this.ingress?.waitingForAdministrationCard) return;
          const active = { owner, listening: true };
          this.activeReader = active;
          try { await this.native.listen!(deliver, started); }
          finally { if (this.activeReader === active) this.activeReader = null; }
        },
      } : {}),
      ...(owner === 'lifecycle' && this.native.reportClosedCard
        ? { reportClosedCard: this.native.reportClosedCard } : {}),
      checkCapability: () => this.native.checkCapability(),
      cancelCapture: cancel,
      stop: cancel,
      ...(owner === 'administration' && begin ? {
        beginCardOperation: () => {
          const operation = begin();
          open.add(operation);
          return { ...reader(operation), finish: () => finish(operation) };
        },
      } : {}),
    });
  }

  async stop(): Promise<void> {
    this.activeReader = null;
    await this.native.stop();
  }

  private async scan(
    owner: NfcCaptureOwner,
    action?: CapturedTagAction,
    operation?: AdministrationCardOperation,
    secondTap = false,
  ): Promise<NfcScanCaptureResult> {
    if (owner === 'lifecycle' && (this.activeReader?.owner !== 'lifecycle' || this.activeReader.listening)) {
      if (this.ingress?.waitingForAdministrationCard) return { status: 'unavailable' };
      // A different card's Intent needs no reader, even while administration is writing.
      const capture = this.ingress?.consume();
      if (capture) return capture;
    }
    if (this.activeReader !== null) return { status: 'unavailable' };
    const card = operation ?? (owner === 'administration' ? this.ingress?.beginCardOperation?.() : undefined);
    const active = { owner, card };
    this.activeReader = active;
    try {
      if (action !== undefined && this.native.scanWithTagAction !== undefined) {
        return await this.native.scanWithTagAction((capture, session, channel) => {
          card?.claim(capture.payload);
          return action(capture, session, channel);
        });
      }
      const capture = secondTap && this.native.readAgain
        ? await this.native.readAgain() : await this.native.scan(owner);
      if (capture.status === 'captured') card?.claim(capture.payload);
      return capture;
    } finally {
      if (card !== operation) card?.finish();
      if (this.activeReader === active) this.activeReader = null;
    }
  }

  private async cancel(owner: NfcCaptureOwner): Promise<void> {
    if (this.activeReader?.owner !== owner) {
      return;
    }
    await this.native.cancelCapture();
  }
}
