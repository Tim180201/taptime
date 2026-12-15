import { proofFromMessage } from './SunCardRead';
import {
  CANONICAL_NFC_UID_PREFIX,
  createCanonicalNfcUidPayload,
  createTimestamp,
  type NfcScanCaptureResult,
} from '@taptime/core';
import type { AdministrationCardOperation } from './ExclusiveNfcCaptureArbiter';
import NativeIngress, { type AdministrationReadStart } from '../../modules/taptime-nfc-ingress';

export interface NativeNfcIngressSource {
  administrationReadStart(): AdministrationReadStart;
  finishUnidentifiedRead(afterDelivery: number): void;
  setAdministrationCardHeld(uidHex: string, held: boolean, startedAt: number): void;
  hasPending(): boolean;
  readPendingEvidence(): NativeNfcIngressCaptureEvidence | null;
  consume(): {
    readonly uid: readonly number[];
    readonly ndef?: readonly number[] | null;
    readonly wallClockMilliseconds: number;
    readonly elapsedRealtimeMilliseconds: number;
  } | null;
  clear(): void;
}

export interface NativeNfcIngressCaptureEvidence {
  readonly bootMarker: string;
  readonly intentOrigin: 'process_start_intent' | 'activity_delivery_intent';
  readonly processStartElapsedRealtimeMilliseconds: number;
  readonly elapsedRealtimeMilliseconds: number;
}

export class NativeNfcIngressCapturePort {
  private unidentifiedCardOperations = 0;
  administrationRevision = 0;

  get waitingForAdministrationCard(): boolean { return this.unidentifiedCardOperations > 0; }

  beginCardOperation(): AdministrationCardOperation {
    const start = this.source.administrationReadStart();
    this.unidentifiedCardOperations++;
    this.administrationRevision++;
    const cards = new Set<string>();
    return {
      claim: payload => {
        const uidHex = payload.slice(CANONICAL_NFC_UID_PREFIX.length);
        if (cards.has(uidHex)) return;
        this.source.setAdministrationCardHeld(uidHex, true, start.elapsedMilliseconds);
        if (cards.size === 0) this.unidentifiedCardOperations--;
        cards.add(uidHex);
      },
      finish: () => {
        if (cards.size === 0) {
          this.unidentifiedCardOperations--;
          this.source.finishUnidentifiedRead(start.deliveryNumber);
        }
        for (const uidHex of cards) this.source.setAdministrationCardHeld(uidHex, false, start.elapsedMilliseconds);
      },
    };
  }

  constructor(private readonly source: NativeNfcIngressSource = NativeIngress) {}

  hasPending(): boolean {
    return this.source.hasPending();
  }

  readPendingEvidence(): NativeNfcIngressCaptureEvidence | null {
    try {
      const evidence = this.source.readPendingEvidence();
      if (
        evidence === null
        || typeof evidence.bootMarker !== 'string'
        || evidence.bootMarker.length < 1
        || new TextEncoder().encode(evidence.bootMarker).length > 256
        || (
          evidence.intentOrigin !== 'process_start_intent'
          && evidence.intentOrigin !== 'activity_delivery_intent'
        )
        || !Number.isSafeInteger(evidence.processStartElapsedRealtimeMilliseconds)
        || evidence.processStartElapsedRealtimeMilliseconds < 0
        || !Number.isSafeInteger(evidence.elapsedRealtimeMilliseconds)
        || evidence.elapsedRealtimeMilliseconds < 0
        || evidence.processStartElapsedRealtimeMilliseconds
          > evidence.elapsedRealtimeMilliseconds
      ) {
        this.source.clear();
        return null;
      }
      return Object.freeze({ ...evidence });
    } catch {
      this.source.clear();
      return null;
    }
  }

  consume(): NfcScanCaptureResult | null {
    const capture = this.source.consume();
    if (capture === null) return null;
    try {
      const sunProof = proofFromMessage(capture.ndef);
      const uid = capture.uid
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
      return {
        status: 'captured',
        payload: createCanonicalNfcUidPayload(uid),
        ...(sunProof ? { sunProof } : {}),
        capturedAt: createTimestamp(new Date(capture.wallClockMilliseconds).toISOString()),
      };
    } catch {
      return { status: 'unreadable' };
    }
  }

  clear(): void {
    this.source.clear();
  }
}

export interface NativeNfcIngressScanCapability {
  scan(): Promise<void>;
  scanNativeNfcIngress?(): Promise<void>;
  nativeNfcIngressDiscarded?(): void;
}

export interface NativeNfcIngressAuthorityReader {
  bindNativeNfcIngressRuntimeStart(): void;
  unbindNativeNfcIngressRuntimeStart(): void;
  captureNativeNfcIngressAuthority(
    evidence: NativeNfcIngressCaptureEvidence,
  ): Promise<object | null>;
  isNativeNfcIngressAuthorityCurrent(snapshot: object): boolean;
}

/**
 * Bridges Android Tag Dispatch into the same product scan coordinator as foreground capture.
 * Polling is process-local only: no service, wake lock, background capture, or persisted raw UID.
 */
export class NativeNfcIngressLifecycle {
  private interval: ReturnType<typeof setInterval> | null = null;
  private checking = false;

  constructor(
    private readonly ingress: Pick<
      NativeNfcIngressCapturePort,
      'hasPending' | 'readPendingEvidence' | 'clear'
    > & Partial<Pick<NativeNfcIngressCapturePort, 'waitingForAdministrationCard' | 'administrationRevision'>>,
    private readonly scan: NativeNfcIngressScanCapability,
    private readonly authority: NativeNfcIngressAuthorityReader,
    private readonly schedule: typeof setInterval = setInterval,
    private readonly unschedule: typeof clearInterval = clearInterval,
  ) {}

  start(): void {
    if (this.interval !== null) return;
    this.authority.bindNativeNfcIngressRuntimeStart();
    void this.tick();
    this.interval = this.schedule(() => void this.tick(), 250);
  }

  stop(): void {
    if (this.interval !== null) this.unschedule(this.interval);
    this.interval = null;
    this.checking = false;
    this.authority.unbindNativeNfcIngressRuntimeStart();
    this.ingress.clear();
  }

  private async tick(): Promise<void> {
    if (this.checking || this.ingress.waitingForAdministrationCard || !this.ingress.hasPending()) return;
    const revision = this.ingress.administrationRevision;
    this.checking = true;
    try {
      const evidence = this.ingress.readPendingEvidence();
      if (evidence === null) {
        this.discard();
        return;
      }
      const authority = await this.authority.captureNativeNfcIngressAuthority(evidence);
      // Administration may have claimed this delivery while authority was being restored.
      // Poll the remaining slot afresh without clearing a different card or requesting a retry.
      if (revision !== this.ingress.administrationRevision) return;
      const currentEvidence = this.ingress.readPendingEvidence();
      if (
        authority === null
        || !this.authority.isNativeNfcIngressAuthorityCurrent(authority)
        || currentEvidence === null
        || currentEvidence.bootMarker !== evidence.bootMarker
        || currentEvidence.intentOrigin !== evidence.intentOrigin
        || currentEvidence.processStartElapsedRealtimeMilliseconds
          !== evidence.processStartElapsedRealtimeMilliseconds
        || currentEvidence.elapsedRealtimeMilliseconds
          !== evidence.elapsedRealtimeMilliseconds
      ) {
        this.discard();
        return;
      }
      if (this.scan.scanNativeNfcIngress) await this.scan.scanNativeNfcIngress();
      else await this.scan.scan();
      if (revision === this.ingress.administrationRevision && this.ingress.hasPending()) this.discard();
    } finally {
      this.checking = false;
    }
  }

  private discard(): void {
    this.ingress.clear();
    this.scan.nativeNfcIngressDiscarded?.();
  }
}
