import { proofFromRecords, readCardProof } from './SunCardRead';
import { androidChannel } from './CardChannel';
import { Alert, Platform } from 'react-native';
import NfcManager, { NfcAdapter, NfcEvents, type TagEvent } from 'react-native-nfc-manager';
import { IosNfcSession, isIosTagReaderSupported, type CapturedTagAction } from './IosNfcSession';
import {
  createCanonicalNfcUidPayload,
  createTimestamp,
  type NfcScanCaptureResult,
  type NfcScanPort,
  type Timestamp,
} from '@taptime/core';

export type NfcCapabilityState = 'ready' | 'not_supported' | 'disabled';

export type Discovery = (result: NfcScanCaptureResult) => Promise<void>;
export interface NfcCaptureLifecyclePort {
  readonly listen?: (deliver: Discovery, started?: () => void) => Promise<void>;
  readonly readAgain?: () => Promise<NfcScanCaptureResult>;
  /** Hold the connected tag and reader ownership throughout setup. */
  readonly scanWithTagAction?: (action: CapturedTagAction) => Promise<NfcScanCaptureResult>;
  checkCapability(): Promise<NfcCapabilityState>;
  cancelCapture(): Promise<void>;
  stop(): Promise<void>;
}

export interface RnNfcScanAdapterOptions {
  readonly platform?: string;
  readonly timeoutMilliseconds?: number;
  readonly scheduleTimeout?: (callback: () => void, milliseconds: number) => ReturnType<typeof setTimeout>;
  readonly clearScheduledTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
  readonly captureTimestamp?: () => Timestamp;
}

interface ActiveCapture {
  readonly finish: (result: NfcScanCaptureResult) => Promise<void>;
}

export const MAX_PENDING_DISCOVERIES = 8;
const DEFAULT_CAPTURE_TIMEOUT_MILLISECONDS = 20_000;

export function normalizeTag(tag: TagEvent, capturedAt: Timestamp): NfcScanCaptureResult {
  if (typeof tag.id !== 'string') {
    return { status: 'unreadable' };
  }
  try {
    return {
      status: 'captured',
      payload: createCanonicalNfcUidPayload(tag.id),
      capturedAt,
    };
  } catch {
    // A raw UID is deliberately neither repaired nor logged. ADR-0009 excludes missing,
    // non-canonical, random and otherwise unsuitable identifiers from the v1 product path.
    return { status: 'unreadable' };
  }
}

async function readAndroidTag(tag: TagEvent, capture: NfcScanCaptureResult): Promise<NfcScanCaptureResult> {
  if (capture.status !== 'captured') return capture;
  const proof = proofFromRecords(tag.ndefMessage)
    ?? (tag.id?.length === 14 ? await readCardProof(androidChannel(tag)) : undefined);
  return proof ? { ...capture, sunProof: proof } : capture;
}

/**
 * Owns one native session at a time. Both Android discovery modes deliver the same
 * capture to the product coordinator. Assignment and lifecycle decisions stay upstream.
 */
export class RnNfcScanAdapter implements NfcScanPort, NfcCaptureLifecyclePort {
  readonly scanWithTagAction?: (action: CapturedTagAction) => Promise<NfcScanCaptureResult>;
  readonly readAgain?: () => Promise<NfcScanCaptureResult>;
  private readonly iosSession: IosNfcSession | null;
  private readonly platform: string;
  private readonly timeoutMilliseconds: number;
  private readonly scheduleTimeout: NonNullable<RnNfcScanAdapterOptions['scheduleTimeout']>;
  private readonly clearScheduledTimeout: NonNullable<RnNfcScanAdapterOptions['clearScheduledTimeout']>;
  private readonly captureTimestamp: NonNullable<RnNfcScanAdapterOptions['captureTimestamp']>;
  private started = false;
  private startFlight: Promise<void> | null = null;
  private captureFlight: Promise<NfcScanCaptureResult> | null = null;
  private registrationDrain: Promise<void> | null = null;
  private activeCapture: ActiveCapture | null = null;
  private cancellationVersion = 0;

  constructor(options: RnNfcScanAdapterOptions = {}) {
    this.platform = options.platform ?? Platform.OS;
    this.timeoutMilliseconds = options.timeoutMilliseconds
      ?? DEFAULT_CAPTURE_TIMEOUT_MILLISECONDS;
    this.scheduleTimeout = options.scheduleTimeout ?? setTimeout;
    this.clearScheduledTimeout = options.clearScheduledTimeout ?? clearTimeout;
    this.captureTimestamp = options.captureTimestamp
      ?? (() => createTimestamp(new Date().toISOString()));
    this.iosSession = this.platform === 'ios'
      ? new IosNfcSession(() => this.ensureStarted(), normalizeTag, this.captureTimestamp, this.timeoutMilliseconds)
      : null;
    if (this.iosSession !== null) {
      this.scanWithTagAction = (action) => this.iosSession!.scan(action);
      this.readAgain = () => this.iosSession!.scan(undefined, true);
    } else if (this.platform === 'android') this.scanWithTagAction = (action) => this.scanAndroid(action);
  }

  async checkCapability(): Promise<NfcCapabilityState> {
    if (this.platform === 'ios') {
      if (!await isIosTagReaderSupported()) return 'not_supported';
      await this.ensureStarted();
      return 'ready';
    }
    if (this.platform !== 'android') {
      return 'not_supported';
    }
    const supported = await NfcManager.isSupported();
    if (!supported) {
      return 'not_supported';
    }

    await this.ensureStarted();
    const enabled = await NfcManager.isEnabled();
    return enabled ? 'ready' : 'disabled';
  }

  scan(): Promise<NfcScanCaptureResult> {
    if (this.iosSession !== null) return this.iosSession.scan();
    return this.scanAndroid();
  }

  async listen(deliver: Discovery, started?: () => void): Promise<void> {
    const result = await this.scanAndroid(undefined, deliver, started);
    if (result.status === 'unavailable') throw new Error('NFC reader unavailable');
  }

  private scanAndroid(action?: CapturedTagAction, deliver?: Discovery, started?: () => void): Promise<NfcScanCaptureResult> {
    if (this.captureFlight !== null) {
      return this.captureFlight;
    }
    if (this.registrationDrain !== null) {
      return Promise.resolve({ status: 'unavailable' });
    }
    const cancellationVersion = this.cancellationVersion;
    const operation = this.performScan(cancellationVersion, action, deliver, started);
    const flight = operation.finally(() => {
      if (this.captureFlight === flight) {
        this.captureFlight = null;
      }
    });
    this.captureFlight = flight;
    return flight;
  }

  async cancelCapture(): Promise<void> {
    if (this.iosSession !== null) return this.iosSession.cancel();
    if (this.captureFlight !== null) {
      this.cancellationVersion += 1;
    }
    await this.activeCapture?.finish({ status: 'cancelled' });
  }

  async stop(): Promise<void> {
    await this.cancelCapture();
  }

  private async performScan(cancellationVersion: number, action?: CapturedTagAction, deliver?: Discovery, started?: () => void): Promise<NfcScanCaptureResult> {
    if (this.platform !== 'android') {
      return { status: 'unavailable' };
    }
    try {
      await this.ensureStarted();
    } catch {
      return { status: 'unavailable' };
    }
    if (cancellationVersion !== this.cancellationVersion) {
      return { status: 'cancelled' };
    }

    return new Promise<NfcScanCaptureResult>((resolve) => {
      let settled = false;
      let discovered = false;
      const pending = new Set<string>();
      let delivery = Promise.resolve();
      let delivering = false;
      let actionFlight: Promise<unknown> = Promise.resolve();
      let cleanupFlight: Promise<void> | null = null;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      let registrationSettled = false;
      let releaseRegistrationSettlement!: () => void;
      const registrationSettlement = new Promise<void>((release) => {
        releaseRegistrationSettlement = release;
      });

      const capture: ActiveCapture = {
        finish: (result) => {
          if (cleanupFlight !== null) {
            return cleanupFlight;
          }
          if (settled) {
            return Promise.resolve();
          }
          settled = true;
          // A card already handed off may still be saved. Only retry cards
          // waiting for delivery, never the one being processed.
          const waiting = pending.size - (delivering ? 1 : 0);
          if (waiting > 0) {
            Alert.alert('Karte nicht erfasst', waiting === 1
              ? 'Bitte öffne „Erfassen“ und halte die letzte Karte noch einmal ans Handy.'
              : `Bitte öffne „Erfassen“ und halte die letzten ${waiting} Karten noch einmal einzeln ans Handy.`);
          }
          if (timeoutHandle !== null) {
            this.clearScheduledTimeout(timeoutHandle);
            timeoutHandle = null;
          }
          try {
            NfcManager.setEventListener(NfcEvents.DiscoverTag, null);
          } catch {
            // Native listener removal is followed by best-effort unregistration below.
          }
          // If the native registration call itself is still pending, settle the caller but hold
          // later scans until that attempt settles and can be unregistered exactly once. This
          // avoids both a hanging UI promise and a late cleanup unregistering a newer capture.
          const nativeCleanup = registrationSettled
            ? actionFlight.then(() => this.unregisterNativeCapture())
            : (this.holdRegistrationDrain(Promise.all([registrationSettlement, actionFlight]).then(() => undefined)), actionFlight.then(() => undefined));
          cleanupFlight = nativeCleanup
            .then(() => {
              if (this.activeCapture === capture) {
                this.activeCapture = null;
              }
              resolve(result);
            });
          return cleanupFlight;
        },
      };
      this.activeCapture = capture;

      try {
        NfcManager.setEventListener(NfcEvents.DiscoverTag, (tag: TagEvent) => {
          if (settled || discovered) return;
          let result: NfcScanCaptureResult;
          try {
            result = normalizeTag(tag, this.captureTimestamp());
          } catch {
            result = { status: 'unavailable' };
          }
          if (deliver) {
            // Reserve the UID at discovery, before any asynchronous card or database I/O.
            const key = result.status === 'captured' ? result.payload : result.status;
            if (pending.has(key)) return;
            if (pending.size >= MAX_PENDING_DISCOVERIES) {
              Alert.alert('Karte nicht erfasst', 'Bitte warte einen Moment und halte die Karte noch einmal ans Handy.');
              return;
            }
            pending.add(key);
            // Only one IsoDep connection at a time. Read while the card is still present,
            // even when an earlier discovery is waiting for its local write.
            const read = actionFlight.then(() => settled ? undefined : readAndroidTag(tag, result));
            actionFlight = read.catch(() => undefined);
            delivery = delivery.then(async () => {
              const capture = await read;
              if (capture && !settled) {
                delivering = true;
                await deliver(capture);
              }
            }).catch(() => undefined).finally(() => {
              delivering = false;
              pending.delete(key);
            });
            return;
          }
          discovered = true;
          if (action !== undefined && result.status === 'captured') {
            if (timeoutHandle !== null) { this.clearScheduledTimeout(timeoutHandle); timeoutHandle = null; }
            const captured = result;
            const dispatched = Promise.resolve().then(() => action(captured, undefined, androidChannel(tag)))
              .catch(() => { result = { status: 'unavailable' }; });
            actionFlight = dispatched;
            void dispatched.then(completion => {
              if (!settled && completion?.status === 'failed' && completion.waitForCard) {
                // Keep reader mode and the arbiter claim. Only a new DiscoverTag can run the action.
                discovered = false;
                timeoutHandle = this.scheduleTimeout(() => { void capture.finish({ status: 'timed_out' }); }, this.timeoutMilliseconds);
              } else void capture.finish(result);
            });
          } else {
            const read = readAndroidTag(tag, result);
            actionFlight = read;
            void read.then(capture.finish);
          }
        });
      } catch {
        registrationSettled = true;
        releaseRegistrationSettlement();
        this.activeCapture = null;
        resolve({ status: 'unavailable' });
        return;
      }
      if (!deliver) timeoutHandle = this.scheduleTimeout(() => {
        void capture.finish({ status: 'timed_out' });
      }, this.timeoutMilliseconds);

      let registration: Promise<void>;
      try {
        registration = Promise.resolve(NfcManager.registerTagEvent({
          isReaderModeEnabled: true,
          readerModeFlags: NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS,
        }));
      } catch {
        registrationSettled = true;
        releaseRegistrationSettlement();
        void capture.finish({ status: 'unavailable' });
        return;
      }
      registration
        .then(
          async () => {
            registrationSettled = true;
            releaseRegistrationSettlement();
            // Android can confirm registration even with NFC turned off.
            if (settled) return;
            if (deliver && !(await NfcManager.isEnabled())) {
              await capture.finish({ status: 'unavailable' });
              return;
            }
            if (!settled) started?.();
          },
          () => {
            registrationSettled = true;
            releaseRegistrationSettlement();
            void capture.finish({ status: 'unavailable' });
          },
        )
        .catch(() => {
          // A failed status check must close the reader just like a failed registration.
          registrationSettled = true;
          releaseRegistrationSettlement();
          void capture.finish({ status: 'unavailable' });
        });
    });
  }

  private ensureStarted(): Promise<void> {
    if (this.started) {
      return Promise.resolve();
    }
    if (this.startFlight !== null) {
      return this.startFlight;
    }
    const operation = Promise.resolve(NfcManager.start()).then(() => {
      this.started = true;
    });
    const flight = operation.finally(() => {
      if (this.startFlight === flight) {
        this.startFlight = null;
      }
    });
    this.startFlight = flight;
    return flight;
  }

  private unregisterNativeCapture(): Promise<void> {
    return Promise.resolve()
      .then(() => NfcManager.unregisterTagEvent())
      .catch(() => undefined);
  }

  private holdRegistrationDrain(registrationSettlement: Promise<void>): void {
    if (this.registrationDrain !== null) {
      return;
    }
    const drain = registrationSettlement
      .then(() => this.unregisterNativeCapture());
    this.registrationDrain = drain;
    void drain.finally(() => {
      if (this.registrationDrain === drain) {
        this.registrationDrain = null;
      }
    });
  }
}
