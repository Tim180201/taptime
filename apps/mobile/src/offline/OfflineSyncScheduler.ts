import {
  OFFLINE_RETRY_BASE_MILLISECONDS,
  OFFLINE_RETRY_CAP_MILLISECONDS,
  type OfflineCanonicalDecision,
  type OfflineReconciliationRecordV2,
  OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS,
  type OfflineDurableResultIdentity,
} from '@taptime/offline-sync-contract';
import type { RestoreDelivery } from './OfflineRestoreEvidence';
import type {
  LifecycleEventApiPort,
  LifecycleEventResult,
  LifecycleEventSubmission,
} from '../transport/contracts';
import {
  OfflineCaptureDatabase,
  type LegacyOfflineQueueHead,
  type OfflineQueueHead,
} from './OfflineCaptureDatabase';
import type {
  OfflineLifecycleApiPort,
  OfflineLifecycleTransportResult,
} from './OfflineLifecycleClient';

export type OfflineSyncTrigger =
  | 'restore_check'
  | 'runtime_start'
  | 'session_restored'
  | 'foreground'
  | 'event_append'
  | 'network_hint'
  | 'manual'
  | 'background';

export type OfflineSyncSchedulerState =
  | { readonly status: 'idle'; readonly queueCount: number }
  | { readonly status: 'synchronizing'; readonly queueCount: number }
  | { readonly status: 'retry_wait'; readonly queueCount: number }
  | {
      readonly status: 'review_pending';
      readonly queueCount: number;
      readonly workEventId?: string;
    }
  | {
      readonly status: 'server_decision';
      readonly queueCount: number;
      readonly decision: OfflineCanonicalDecision;
      readonly workEventId: string;
    }
  | { readonly status: 'protected'; readonly queueCount: number }
  | { readonly status: 'quarantined'; readonly queueCount: number; readonly workEventId: string }
  | { readonly status: 'update_required'; readonly queueCount: number }
  | { readonly status: 'transmission_paused'; readonly queueCount: number; readonly reason: 'system_failure' | 'quarantine' }
  | { readonly status: 'authority_rejected'; readonly queueCount: number };

export interface OfflineAuthorityRejectionPort {
  rejectOfflineCapture(): Promise<void>;
}

export interface OfflineSchedulerTimerPort {
  schedule(callback: () => void, delayMilliseconds: number): unknown;
  cancel(handle: unknown): void;
}

export const OFFLINE_ARCHIVE_POLL_MILLISECONDS = 60_000;

const defaultTimer: OfflineSchedulerTimerPort = {
  schedule: (callback, delay) => setTimeout(callback, delay),
  cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type SyncCompletion = 'transmission' | 'archive' | 'archive_receipt_pending' | 'archive_receipt_removed';

export class OfflineSyncScheduler {
  private state: OfflineSyncSchedulerState = Object.freeze({ status: 'idle', queueCount: 0 });
  private readonly listeners = new Set<() => void>();
  private readonly completedListeners = new Set<(completion: SyncCompletion) => void>();
  // Only an immediate first send is online. Restarted queues and retries use the
  // offline endpoint with the identical evidence and idempotency key.
  private freshSunEvent: string | null = null;
  markOnlineCapture(workEventId: string): void { this.freshSunEvent = workEventId; }

  private readonly restoreListeners = new Set<(newOperation: boolean) => void>();
  private flight: Promise<OfflineSyncSchedulerState> | null = null;
  private timerHandle: unknown | null = null;
  private stopped = false;
  private transmissionGeneration = 0;
  private archiveTimerHandle: unknown | null = null;
  private archiveFlight: Promise<void> | null = null;
  private archiveAfterSequence = 0;
  private restoreArchiveAfterSequence = 0;
  private discoverBeforeSending = true;
  private readonly discoveryWaiters = new Set<(ready: boolean) => void>();
  private recoveryRetryAt = 0;
  private recoveryAttempts = 0;
  private archiveNextAttemptAt = 0;
  private archiveGeneration = 0;
  private lastAutomaticReset = -Infinity;
  private serverRetryAt = 0;
  // A sequence gap can itself carry Retry-After. Remember which successor proved the gap,
  // then re-read the report from storage after the deadline and a fresh reconciliation.
  private deferredGapFor: string | null = null;
  private wakeAfterFlight = false;
  private readonly activityListeners = new Set<() => void>();
  private retryClock: number | null = null;
  private updateRequired = false;
  private transmissionPause: 'system_failure' | 'quarantine' | null = null;

  constructor(
    private readonly database: OfflineCaptureDatabase,
    private readonly offlineLifecycle: OfflineLifecycleApiPort,
    private readonly legacyLifecycle: LifecycleEventApiPort,
    private readonly authorityRejection: OfflineAuthorityRejectionPort,
    private readonly now: () => number = Date.now,
    private readonly random: () => number = Math.random,
    private readonly timer: OfflineSchedulerTimerPort = defaultTimer,
  ) {}

  getState(): OfflineSyncSchedulerState {
    return this.state;
  }

  subscribe(listener: () => void, restoreListener?: (newOperation: boolean) => void, completedListener?: (completion: SyncCompletion) => void): () => void {
    this.listeners.add(listener);
    if (restoreListener) this.restoreListeners.add(restoreListener);
    if (completedListener) this.completedListeners.add(completedListener);
    return () => {
      this.listeners.delete(listener);
      if (restoreListener) this.restoreListeners.delete(restoreListener);
      if (completedListener) this.completedListeners.delete(completedListener);
    };
  }

  subscribeActivity(listener: () => void): () => void {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }

  private activityChanged(): void {
    for (const listener of this.activityListeners) listener();
  }

  waitingForServer(): boolean { return this.now() < this.serverRetryAt; }

  canSendNow(): boolean {
    return !this.stopped && !this.updateRequired && !this.isBusy()
      && this.now() >= this.serverRetryAt
      && (this.transmissionPause !== 'quarantine' || !!this.offlineLifecycle.skip);
  }

  private respectServerDelay(seconds?: number): void {
    if (seconds !== undefined) this.serverRetryAt = Math.max(this.serverRetryAt, this.now() + seconds * 1000);
  }

  trigger(trigger: OfflineSyncTrigger): Promise<OfflineSyncSchedulerState> {
    if (trigger !== 'event_append') this.freshSunEvent = null;
    if (this.stopped) return Promise.resolve(this.state);
    if (this.updateRequired) return Promise.resolve(this.state);
    if (['runtime_start','session_restored','restore_check','network_hint'].includes(trigger)) this.discoverBeforeSending = true;
    const wake = trigger === 'network_hint' || trigger === 'foreground';
    if (this.flight !== null) {
      if (wake && this.now() - this.lastAutomaticReset >= 10_000) this.wakeAfterFlight = true;
      return this.flight;
    }
    if (this.now() < this.serverRetryAt) {
      this.scheduleRetry(this.serverRetryAt - this.now());
      return Promise.resolve(this.state);
    }
    const resuming = this.transmissionPause !== null;
    if (resuming) {
      if (this.transmissionPause !== 'system_failure' && !this.offlineLifecycle.skip
        || !['runtime_start','foreground','manual','session_restored','restore_check'].includes(trigger)) return Promise.resolve(this.state);
      this.transmissionPause = null;
    }
    this.cancelTimer();
    const generation = this.transmissionGeneration;
    const reset = wake && this.now() - this.lastAutomaticReset >= 10_000;
    if (reset) this.lastAutomaticReset = this.now();
    const operation = this.prepareDrain(trigger, generation, reset);
    let flight!: Promise<OfflineSyncSchedulerState>;
    flight = operation.finally(() => {
      if (this.flight === flight) this.flight = null;
      this.activityChanged();
      if (this.isTransmissionCurrent(generation)) {
        for (const listener of this.completedListeners) listener('transmission');
        if (this.wakeAfterFlight) {
          this.wakeAfterFlight = false;
          void this.trigger('network_hint');
        }
      }
    });
    this.flight = flight;
    this.activityChanged();
    if (resuming || reset && this.archiveNextAttemptAt > 0) void this.reconcileArchives(true);
    return flight;
  }

  private async prepareDrain(trigger: OfflineSyncTrigger, generation: number, reset: boolean): Promise<OfflineSyncSchedulerState> {
    const now = this.now();
    if (reset || this.retryClock === null || trigger === 'manual' || trigger === 'runtime_start' || now < this.retryClock) {
      this.recoveryRetryAt = 0;
      this.recoveryAttempts = 0;
      try { await this.database.resetRetryDeadlines(now); }
      catch { return this.publish(generation, {status:'protected',queueCount:await this.safeQueueCount() ?? 0}); }
    }
    this.retryClock = now;
    return this.drain(generation);
  }

  recoverBeforeLease(): Promise<boolean> {
    if (!this.offlineLifecycle.discoverRecovery) return Promise.resolve(true);
    return new Promise(resolve => {
      const finish = (ready: boolean) => {
        this.discoveryWaiters.delete(finish);
        resolve(ready);
      };
      this.discoveryWaiters.add(finish);
      // The drain serializes snapshotting with normal submissions. Only discovery
      // gates lease activation; a slow upload must never gate local capture.
      void this.trigger('session_restored').then(() => finish(!this.discoverBeforeSending), () => finish(false));
    });
  }

  isBusy(): boolean { return this.flight !== null || this.archiveFlight !== null; }

  async whenIdle(): Promise<void> {
    await Promise.all([this.flight, this.archiveFlight]);
  }

  stop(): void {
    this.freshSunEvent = null;
    this.stopped = true;
    this.deferredGapFor = null;
    this.wakeAfterFlight = false;
    this.activityChanged();
    this.transmissionGeneration += 1;
    for (const finish of this.discoveryWaiters) finish(false);
    this.discoverBeforeSending = true;
    this.recoveryRetryAt = 0;
    this.recoveryAttempts = 0;
    this.cancelTimer();
    this.archiveGeneration += 1;
    if (this.archiveTimerHandle !== null) this.timer.cancel(this.archiveTimerHandle);
    this.archiveTimerHandle = null;
  }

  start(): void {
    this.stopped = false;
    this.activityChanged();
    const generation = this.transmissionGeneration;
    if (this.flight !== null) void this.flight.then(() => {
      if (this.isTransmissionCurrent(generation)) void this.trigger('session_restored');
    }).catch(() => undefined);
    this.scheduleArchiveReconciliation();
  }

  // This flight never joins the transmission flight or publishes scan feedback.
  // Background execution uses the same deadline as the independent foreground timer.
  reconcileArchives(force = false): Promise<void> {
    if (this.stopped || this.updateRequired) return Promise.resolve();
    if (this.archiveFlight !== null) return this.archiveFlight;
    if (this.now() < this.serverRetryAt || !force && this.now() < this.archiveNextAttemptAt) {
      this.archiveNextAttemptAt = Math.max(this.archiveNextAttemptAt, this.serverRetryAt);
      this.scheduleArchiveReconciliation();
      return Promise.resolve();
    }
    if (this.archiveTimerHandle !== null) this.timer.cancel(this.archiveTimerHandle);
    this.archiveTimerHandle = null;
    let completion: SyncCompletion = 'archive';
    const generation = this.archiveGeneration;
    const current = () => !this.stopped && generation === this.archiveGeneration;
    const operation = async () => {
      try {
        if (this.offlineLifecycle.offerEvidence) {
          // Discovery can change the destination of every retained receipt.
          if (this.discoverBeforeSending) await this.trigger('restore_check');
          if (!current() || this.discoverBeforeSending || this.now() < this.serverRetryAt) return;
          let retained = await this.database.readRestoreDelivery(true, this.restoreArchiveAfterSequence);
          if (!retained && this.restoreArchiveAfterSequence) retained = await this.database.readRestoreDelivery(true);
          if (retained && current()) {
            const result = await this.sendRestore(retained, current);
            if (result?.status === 'recovery_pending' && result.archiveStatus === 'offsite_archived') completion = 'archive_receipt_removed';
            this.restoreArchiveAfterSequence = retained.command.evidence.deviceSequence;
          }
        }
        let rows = await this.database.readAwaitingArchive(
          this.archiveAfterSequence, OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS,
        );
        if (rows.length === 0 && this.archiveAfterSequence !== 0) {
          this.archiveAfterSequence = 0;
          rows = await this.database.readAwaitingArchive(0, OFFLINE_RECONCILIATION_MAXIMUM_EVENT_IDS);
        }
        if (!current() || rows.length === 0 || this.now() < this.serverRetryAt) return;
        const result = await this.offlineLifecycle.reconcile(rows.map((row) => row.workEventId));
        if (!current()) return;
        if(result.status==='update_required') {
          this.updateRequired=true;
          this.publish(this.transmissionGeneration,{status:'update_required',queueCount:await this.safeQueueCount()??0});
          return;
        }
        if (result.status === 'system_failure') {
          this.transmissionPause = this.transmissionPause === 'quarantine' ? 'quarantine' : 'system_failure';
          this.cancelTimer();
          const queueCount = await this.safeQueueCount();
          if (current()) this.publish(this.transmissionGeneration, {
            status:'transmission_paused', queueCount:queueCount ?? 0, reason:this.transmissionPause,
          });
          return;
        }
        if (result.status !== 'ready') {
          if ('retryAfterSeconds' in result && result.retryAfterSeconds !== undefined) {
            this.respectServerDelay(result.retryAfterSeconds);
            this.archiveNextAttemptAt = this.serverRetryAt;
          }
          return;
        }
        // Validate the entire reply before deleting anything, including duplicate/unrequested IDs.
        const seen = new Set<string>();
        for (const record of result.records) {
          const expected = rows.find((row) => row.workEventId === record.workEventId);
          if (expected === undefined || !sameDurableIdentity(expected, record)
            || seen.has(record.workEventId)) return;
          seen.add(record.workEventId);
        }
        if (seen.size < rows.length && this.offlineLifecycle.discoverRecovery) {
          await this.trigger('restore_check');
          if (!current() || this.discoverBeforeSending) return;
        }
        for (const record of result.records) {
          if (!current()) return;
          if (record.archiveStatus === 'offsite_archived') {
            await this.database.acknowledgeArchived(record);
          }
        }
        this.archiveAfterSequence = rows[rows.length - 1]!.deviceSequence;
      } catch {
        // Preserve all evidence on transport/storage failure; retry without disturbing capture.
      }
    };
    let flight!: Promise<void>;
    flight = operation().finally(async () => {
      if (current() && completion === 'archive') {
        try {
          if (await this.database.hasRestoreReview()) completion = 'archive_receipt_pending';
        } catch { /* The last server page can still require a refresh. */ }
      }
      if (this.archiveFlight === flight) this.archiveFlight = null;
      this.activityChanged();
      if (current()) for (const listener of this.completedListeners) listener(completion);
      if (!this.stopped) {
        this.archiveNextAttemptAt = Math.max(this.archiveNextAttemptAt,
          this.now() + OFFLINE_ARCHIVE_POLL_MILLISECONDS);
        this.scheduleArchiveReconciliation();
      }
    });
    this.archiveFlight = flight;
    this.activityChanged();
    return flight;
  }

  private scheduleArchiveReconciliation(): void {
    if (this.stopped || this.updateRequired || this.archiveTimerHandle !== null || this.archiveFlight !== null) return;
    if (this.archiveNextAttemptAt <= this.now()) {
      this.archiveNextAttemptAt = this.now() + OFFLINE_ARCHIVE_POLL_MILLISECONDS;
    }
    this.archiveTimerHandle = this.timer.schedule(() => {
      this.archiveTimerHandle = null;
      void this.reconcileArchives();
    }, Math.max(1, this.archiveNextAttemptAt - this.now()));
  }

  private isTransmissionCurrent(generation: number): boolean {
    return !this.stopped && generation === this.transmissionGeneration;
  }

  private async sendRestore(delivery: RestoreDelivery, current: () => boolean) {
    if (!current() || this.now() < this.serverRetryAt) return null;
    const result = await this.offlineLifecycle.offerEvidence!(delivery.command);
    if (!current()) return null;
    if (result.status === 'synchronized' || result.status === 'review_pending' || result.status === 'recovery_pending') {
      await this.database.acceptRestore(delivery, result);
      if (current()) for (const listener of this.restoreListeners) listener(false);
      if (result.archiveStatus === 'archive_pending') this.scheduleArchiveReconciliation();
      return result;
    }
    const evidenceConflict = result.status === 'conflict' && result.reason === 'event_content_conflict';
    if (evidenceConflict || (result.status === 'recovery_rejected' && result.reason === 'capture_after_activation')) {
      if (delivery.evidenceId !== null || (delivery.answered && !evidenceConflict)) return null;
      await this.database.releaseRestoreWithoutIntake(delivery);
      return result;
    }
    if ('retryAfterSeconds' in result && result.retryAfterSeconds !== undefined) {
      this.respectServerDelay(result.retryAfterSeconds);
      const deadline = this.serverRetryAt;
      if (delivery.answered) this.archiveNextAttemptAt = Math.max(this.archiveNextAttemptAt,deadline);
      else this.recoveryRetryAt = Math.max(this.recoveryRetryAt,deadline);
    }
    if (result.status === 'recovery_rejected') this.discoverBeforeSending = true;
    if (result.status === 'update_required') this.updateRequired = true;
    return null;
  }

  private waitForRecovery(generation: number, queueCount: number) {
    if (this.updateRequired) return this.publish(generation,{status:'update_required',queueCount});
    const delay = Math.max(OFFLINE_RETRY_BASE_MILLISECONDS,retryDelay(this.recoveryAttempts++,undefined,this.random));
    this.recoveryRetryAt = Math.max(this.recoveryRetryAt,this.now() + delay);
    this.scheduleRetry(this.recoveryRetryAt - this.now());
    return this.publish(generation,{status:'retry_wait',queueCount});
  }

  private async drain(generation: number): Promise<OfflineSyncSchedulerState> {
    let lastDurable:
      | { readonly status: 'review_pending'; readonly workEventId: string }
      | {
          readonly status: 'server_decision';
          readonly decision: OfflineCanonicalDecision;
          readonly workEventId: string;
        }
      | null = null;
    while (this.isTransmissionCurrent(generation)) {
      const queueCount = await this.safeQueueCount();
      if (!this.isTransmissionCurrent(generation)) return this.state;
      if (queueCount === null) return this.publish(generation, { status: 'protected', queueCount: 0 });
      if (this.now() < this.serverRetryAt) {
        this.scheduleRetry(this.serverRetryAt - this.now());
        return this.publish(generation, {status:'retry_wait', queueCount});
      }
      if (this.offlineLifecycle.discoverRecovery && this.offlineLifecycle.offerEvidence) {
        const current = () => this.isTransmissionCurrent(generation);
        if (this.now() < this.recoveryRetryAt) {
          this.scheduleRetry(this.recoveryRetryAt - this.now());
          return this.publish(generation,{status:'retry_wait',queueCount});
        }
        try {
          if (this.discoverBeforeSending) {
            const owner = await this.database.readOwner();
            if (!owner || !current()) return this.state;
            if (this.waitingForServer()) return this.waitForRecovery(generation,queueCount);
            const state = await this.offlineLifecycle.discoverRecovery();
            if (!current()) return this.state;
            if ('status' in state) {
              this.respectServerDelay(state.retryAfterSeconds);
              this.recoveryRetryAt = this.serverRetryAt;
              this.updateRequired = state.status === 'update_required';
              return this.waitForRecovery(generation,queueCount);
            }
            const changed = state.operation && await this.database.observeRestore(owner,state.operation.id);
            if (!current()) return this.state;
            if (changed) for (const listener of this.restoreListeners) listener(true);
            this.discoverBeforeSending = false;
            for (const finish of this.discoveryWaiters) finish(true);
          }
          const delivery = await this.database.readRestoreDelivery();
          if (!current()) return this.state;
          if (delivery) {
            const result = await this.sendRestore(delivery,current);
            if (!current()) return this.state;
            if (!result) return this.waitForRecovery(generation,queueCount);
            this.recoveryAttempts = 0;
            const workEventId = delivery.command.evidence.workEvent.id;
            if (result.status === 'synchronized') lastDurable = {status:'server_decision',workEventId,decision:result.decision};
            if (result.status === 'review_pending' || result.status === 'recovery_pending')
              lastDurable = {status:'review_pending',workEventId};
            if (lastDurable) this.publish(generation,{...lastDurable,queueCount});
            continue;
          }
          this.recoveryAttempts = 0;
        } catch {
          if (!current()) return this.state;
          return this.waitForRecovery(generation,queueCount);
        }
      }
      if (this.transmissionPause !== null) return this.publish(generation, {
        status:'transmission_paused', queueCount, reason:this.transmissionPause,
      });
      if (queueCount === 0) {
        let reviewPendingSequence = await this.safeReviewPendingSequence();
        if (reviewPendingSequence === undefined) {
          return this.publish(generation, { status: 'protected', queueCount: 0 });
        }
        if (reviewPendingSequence !== null && lastDurable?.status !== 'review_pending') {
          reviewPendingSequence = await this.reconcileReviewPendingSequence(
            reviewPendingSequence, generation,
          );
        }
        if (
          lastDurable?.status === 'review_pending'
          || reviewPendingSequence !== null
        ) {
          return this.publish(generation, {
            status: 'review_pending',
            queueCount: 0,
            ...(lastDurable?.status === 'review_pending'
              ? { workEventId: lastDurable.workEventId }
              : {}),
          });
        }
        if (lastDurable?.status === 'server_decision') {
          return this.publish(generation, {
            status: 'server_decision',
            queueCount: 0,
            decision: lastDurable.decision,
            workEventId: lastDurable.workEventId,
          });
        }
        return this.publish(generation, { status: 'idle', queueCount: 0 });
      }
      this.publish(generation, { status: 'synchronizing', queueCount });

      let legacy: LegacyOfflineQueueHead | null;
      try {
        legacy = await this.database.claimLegacyHead(this.now());
      } catch {
        return this.publish(generation, { status: 'protected', queueCount });
      }
      if (legacy !== null) {
        if (!this.isTransmissionCurrent(generation)) return this.state;
        const outcome = await this.submitLegacy(legacy, queueCount, generation);
        if (outcome === null) continue;
        return outcome;
      }

      let head: OfflineQueueHead | null;
      try {
        head = await this.database.claimHead(this.now());
      } catch {
        return this.publish(generation, { status: 'protected', queueCount });
      }
      if (head === null) {
        let nextRetryAt: number | null;
        try {
          nextRetryAt = await this.database.readNextRetryAt();
        } catch {
          return this.publish(generation, { status: 'protected', queueCount });
        }
        if (nextRetryAt !== null) {
          this.scheduleRetry(nextRetryAt - this.now());
        }
        return this.publish(generation, { status: 'retry_wait', queueCount });
      }
      if (!this.isTransmissionCurrent(generation)) { await this.releaseOffline(commandIdentity(head)); return this.state; }
      if (this.transmissionPause !== null) return (await this.pauseTransmission(
        commandIdentity(head), this.transmissionPause, queueCount, generation,
      )).state;
      const outcome = await this.submitOffline(head, queueCount, generation);
      if (outcome.status === 'continue') {
        if (outcome.durable !== null) {
          lastDurable = outcome.durable;
          this.publish(generation, { ...lastDurable, queueCount: Math.max(0, queueCount - 1) });
        }
        continue;
      }
      return outcome.state;
    }
    return this.state;
  }

  private async submitLegacy(
    head: LegacyOfflineQueueHead,
    queueCount: number,
    generation: number,
  ): Promise<OfflineSyncSchedulerState | null> {
    let result: LifecycleEventResult;
    try {
      result = await this.legacyLifecycle.ingest(head.submission);
    } catch {
      result = { status: 'transient_failure' };
    }
    if (!this.isTransmissionCurrent(generation)) return this.state;
    if (isExactLegacyAcknowledgement(head.submission, result)) {
      try {
        await this.database.acknowledgeLegacyHead({
          workEventId: head.submission.command.workEvent.id,
          receiptId: head.submission.command.receipt.id,
        });
      } catch {
        return this.publish(generation, { status: 'protected', queueCount });
      }
      return null;
    }
    const identity = {
      workEventId: head.submission.command.workEvent.id,
      receiptId: head.submission.command.receipt.id,
    };
    if (result.status === 'authority_rejected') {
      await this.protectLegacy(identity);
      await this.rejectAuthority(generation);
      return this.publish(generation, { status: 'authority_rejected', queueCount });
    }
    if (
      result.status === 'conflict'
      || result.status === 'deferred'
    ) {
      await this.protectLegacy(identity);
      return this.publish(generation, { status: 'protected', queueCount });
    }
    return this.retryLegacy(head, identity, queueCount, generation);
  }

  private async finishOfflineHead(
    identity: OfflineDurableResultIdentity,
    result: OfflineReconciliationRecordV2['result'],
    archive: OfflineReconciliationRecordV2['archiveStatus'],
  ) {
    const decision = result.status === 'synchronized' ? result.decision : undefined;
    if (archive === 'archive_pending') {
      await this.database.confirmHead(identity, result.status, decision);
      this.scheduleArchiveReconciliation();
    } else {
      await this.database.acknowledgeHead(identity, result.status, decision);
    }
  }

  private async submitOffline(
    head: OfflineQueueHead,
    queueCount: number,
    generation: number,
  ): Promise<
    | {
        readonly status: 'continue';
        readonly durable:
          | null
          | { readonly status: 'review_pending'; readonly workEventId: string }
          | {
              readonly status: 'server_decision';
              readonly decision: OfflineCanonicalDecision;
              readonly workEventId: string;
            };
      }
    | { readonly status: 'stop'; readonly state: OfflineSyncSchedulerState }
  > {
    const identity = commandIdentity(head);
    // A concurrent archive response can impose a deadline while claiming or reconciling this head.
    const defer = async () => {
      await this.releaseOffline(identity);
      this.scheduleRetry(this.serverRetryAt - this.now());
      return {status:'stop' as const,state:this.publish(generation,{status:'retry_wait',queueCount})};
    };
    if (this.now() < this.serverRetryAt) return defer();
    let reconciliation;
    try {
      reconciliation = await this.offlineLifecycle.reconcile([head.command.workEvent.id]);
    } catch {
      reconciliation = { status: 'unavailable' } as const;
    }
    if (!this.isTransmissionCurrent(generation)) {
      await this.releaseOffline(identity);
      return { status: 'stop', state: this.state };
    }
    if (reconciliation.status === 'authority_rejected') {
      await this.releaseOffline(identity);
      await this.rejectAuthority(generation);
      return {
        status: 'stop',
        state: this.publish(generation, { status: 'authority_rejected', queueCount }),
      };
    }
    if(reconciliation.status==='update_required') {
      await this.releaseOffline(identity);this.updateRequired=true;
      return {status:'stop',state:this.publish(generation,{status:'update_required',queueCount})};
    }
    if(reconciliation.status==='permanent_failure') {
      return this.quarantineOrPause(identity, reconciliation.reason, queueCount, generation);
    }
    if (reconciliation.status === 'system_failure') {
      return this.pauseTransmission(identity, 'system_failure', queueCount, generation);
    }
    if (reconciliation.status === 'unavailable') {
      return {
        status: 'stop',
        state: await this.retryOffline(
          head,
          identity,
          queueCount,
          generation,
          'retryAfterSeconds' in reconciliation
            ? reconciliation.retryAfterSeconds
            : undefined,
        ),
      };
    }
    const recovered = reconciliation.records[0];
    if (recovered !== undefined) {
      if (
        recovered.workEventId !== identity.workEventId
        || recovered.receiptId !== identity.receiptId
        || recovered.deviceSequence !== identity.deviceSequence
      ) {
        await this.protectOffline(identity);
        return {
          status: 'stop',
          state: this.publish(generation, { status: 'protected', queueCount }),
        };
      }
      try {
        await this.finishOfflineHead(identity, recovered.result, recovered.archiveStatus);
      } catch {
        return {
          status: 'stop',
          state: this.publish(generation, { status: 'protected', queueCount }),
        };
      }
      return recovered.result.status === 'review_pending'
        ? {
            status: 'continue',
            durable: { status: 'review_pending', workEventId: identity.workEventId },
          }
        : {
            status: 'continue',
            durable: {
              status: 'server_decision',
              decision: recovered.result.decision,
              workEventId: identity.workEventId,
            },
          };
    }

    if (this.now() < this.serverRetryAt) return defer();
    if (this.deferredGapFor === identity.workEventId) {
      this.deferredGapFor = null;
      const outcome = await this.reportGap(head,queueCount,generation);
      if (outcome) return outcome;
      if (this.waitingForServer()) return defer();
    }
    let result: OfflineLifecycleTransportResult;
    try {
      const online = this.freshSunEvent === head.command.workEvent.id && head.attemptCount === 0;
      if (this.freshSunEvent === head.command.workEvent.id) this.freshSunEvent = null;
      result = online ? await this.offlineLifecycle.ingest(head.command, true)
        : await this.offlineLifecycle.ingest(head.command);
    } catch {
      result = { status: 'unavailable' };
    }
    if (!this.isTransmissionCurrent(generation)) {
      await this.releaseOffline(identity);
      return { status: 'stop', state: this.state };
    }
    if (result.status === 'synchronized' || result.status === 'review_pending') {
      if (!sameDurableIdentity(identity, result)) {
        await this.protectOffline(identity);
        return {
          status: 'stop',
          state: this.publish(generation, { status: 'protected', queueCount }),
        };
      }
      try {
        await this.finishOfflineHead(identity, result, result.archiveStatus);
      } catch {
        return {
          status: 'stop',
          state: this.publish(generation, { status: 'protected', queueCount }),
        };
      }
      return result.status === 'review_pending'
        ? {
            status: 'continue',
            durable: { status: 'review_pending', workEventId: identity.workEventId },
          }
        : {
            status: 'continue',
            durable: {
              status: 'server_decision',
              decision: result.decision,
              workEventId: identity.workEventId,
            },
          };
    }
    if (result.status === 'authority_rejected') {
      await this.releaseOffline(identity);
      await this.rejectAuthority(generation);
      return {
        status: 'stop',
        state: this.publish(generation, { status: 'authority_rejected', queueCount }),
      };
    }
    if (result.status === 'update_required') {
      await this.releaseOffline(identity);
      this.updateRequired = true;
      return {
        status: 'stop',
        state: this.publish(generation, { status: 'update_required', queueCount }),
      };
    }
    // A previous server cannot resolve an opaque customer reference. Keep
    // this exact receipt at the head for retry instead of reporting a gap.
    const event = head.command.workEvent;
    if (result.status === 'conflict' && result.reason === 'lease_binding_conflict'
      && 'trigger' in event && event.trigger.type === 'nfc'
      && 'target' in event && event.target.targetId === event.trigger.assignmentId) {
      return this.pauseTransmission(identity, 'system_failure', queueCount, generation);
    }
    if (result.status === 'conflict' || result.status === 'permanent_failure') {
      return this.quarantineOrPause(identity, result.reason, queueCount, generation);
    }
    if (result.status === 'system_failure') {
      return this.pauseTransmission(identity, 'system_failure', queueCount, generation);
    }
    if (result.status === 'pending' && result.reason === 'sequence_gap') {
      this.respectServerDelay(result.retryAfterSeconds);
      const outcome = await this.reportGap(head,queueCount,generation);
      if (outcome) return outcome;
    }
    return {
      status: 'stop',
      state: await this.retryOffline(
        head,
        identity,
        queueCount,
        generation,
        'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      ),
    };
  }

  private async reportGap(head: OfflineQueueHead, queueCount: number, generation: number): Promise<
    {status:'stop';state:OfflineSyncSchedulerState} | {status:'continue';durable:null} | null
  > {
    const identity = commandIdentity(head);
    const stale = async () => {
      await this.releaseOffline(identity);
      return {status:'stop' as const,state:this.state};
    };
    const defer = async () => {
      this.deferredGapFor = identity.workEventId;
      await this.database.releaseHead(identity);
      if (!this.isTransmissionCurrent(generation)) return {status:'stop' as const,state:this.state};
      this.scheduleRetry(this.serverRetryAt - this.now());
      return {status:'stop' as const,state:this.publish(generation,{status:'retry_wait',queueCount})};
    };
    try {
      const issues = await this.database.readUntransferredCaptures();
      if (!this.isTransmissionCurrent(generation)) return stale();
      if (!issues.some(issue => !issue.reported)) return null;
      const report = await this.database.readQuarantineReport();
      if (!this.isTransmissionCurrent(generation)) return stale();
      if (report && report.deviceSequence < head.command.deviceSequence && this.offlineLifecycle.skip) {
        if (this.waitingForServer()) return await defer();
        const result = await this.offlineLifecycle.skip(report).catch(() => ({status:'unavailable' as const}));
        if (!this.isTransmissionCurrent(generation)) return stale();
        if ('retryAfterSeconds' in result) {
          this.respectServerDelay(result.retryAfterSeconds);
          if (this.waitingForServer()) return await defer();
        }
        if (result.status === 'reported' && sameDurableIdentity(report,result) && result.evidenceSha256 === report.evidenceSha256) {
          await this.database.confirmQuarantineReport(report);
          await this.database.releaseHead(identity);
          this.publish(generation,{status:'quarantined',queueCount,workEventId:report.workEventId});
          return {status:'continue',durable:null};
        }
      }
      return this.pauseTransmission(identity,'quarantine',queueCount,generation);
    } catch {
      return {status:'stop',state:this.publish(generation,{status:'protected',queueCount})};
    }
  }

  private async quarantineOrPause(
    identity: OfflineDurableResultIdentity, reason: string, queueCount: number, generation: number,
  ): Promise<{readonly status:'continue'; readonly durable:null} | {readonly status:'stop'; readonly state:OfflineSyncSchedulerState}> {
    try {
      const quarantined = await this.database.quarantineHead(identity, reason);
      if (!quarantined) return this.pauseTransmission(identity, 'quarantine', queueCount, generation);
    } catch {
      return {status:'stop',state:this.publish(generation,{status:'protected',queueCount})};
    }
    this.publish(generation, {status:'quarantined',queueCount:Math.max(0,queueCount-1),workEventId:identity.workEventId});
    return {status:'continue',durable:null};
  }

  private async pauseTransmission(
    identity: OfflineDurableResultIdentity, reason: 'system_failure' | 'quarantine', queueCount: number, generation: number,
  ): Promise<{readonly status:'stop'; readonly state:OfflineSyncSchedulerState}> {
    try { await this.database.releaseHead(identity); }
    catch { return {status:'stop',state:this.publish(generation,{status:'protected',queueCount})}; }
    if (!this.isTransmissionCurrent(generation)) return {status:'stop',state:this.state};
    this.transmissionPause = reason;
    return {status:'stop',state:this.publish(generation,{status:'transmission_paused',queueCount,reason})};
  }

  private async retryOffline(
    head: OfflineQueueHead,
    identity: OfflineDurableResultIdentity,
    queueCount: number,
    generation: number,
    retryAfterSeconds?: number,
  ): Promise<OfflineSyncSchedulerState> {
    this.respectServerDelay(retryAfterSeconds);
    const attemptCount = head.attemptCount + 1;
    const delay = retryDelay(
      head.attemptCount,
      retryAfterSeconds,
      this.random,
    );
    try {
      await this.database.retainHeadForRetry(
        identity,
        attemptCount,
        this.now() + delay,
      );
    } catch {
      return this.publish(generation, { status: 'protected', queueCount });
    }
    if (!this.isTransmissionCurrent(generation)) return this.state;
    this.scheduleRetry(delay);
    return this.publish(generation, { status: 'retry_wait', queueCount });
  }

  private async retryLegacy(
    head: LegacyOfflineQueueHead,
    identity: { readonly workEventId: string; readonly receiptId: string },
    queueCount: number,
    generation: number,
  ): Promise<OfflineSyncSchedulerState> {
    const delay = retryDelay(head.attemptCount, undefined, this.random);
    try {
      await this.database.retainLegacyHeadForRetry(
        identity,
        head.attemptCount + 1,
        this.now() + delay,
      );
    } catch {
      return this.publish(generation, { status: 'protected', queueCount });
    }
    if (!this.isTransmissionCurrent(generation)) return this.state;
    this.scheduleRetry(delay);
    return this.publish(generation, { status: 'retry_wait', queueCount });
  }

  private scheduleRetry(delay: number): void {
    this.cancelTimer();
    this.timerHandle = this.timer.schedule(() => {
      this.timerHandle = null;
      void this.trigger('event_append');
    }, Math.max(1, delay));
  }

  private cancelTimer(): void {
    if (this.timerHandle !== null) {
      this.timer.cancel(this.timerHandle);
      this.timerHandle = null;
    }
  }

  private async safeQueueCount(): Promise<number | null> {
    try {
      return await this.database.queueCount();
    } catch {
      return null;
    }
  }

  private async safeReviewPendingSequence(): Promise<number | null | undefined> {
    try {
      return await this.database.readReviewPendingSequence();
    } catch {
      return undefined;
    }
  }

  private async reconcileReviewPendingSequence(
    expectedSequence: number,
    generation: number,
  ): Promise<number | null> {
    try {
      const context = await this.database.readActiveCaptureContext();
      if (context === null || !this.isTransmissionCurrent(generation) || this.waitingForServer()) return expectedSequence;
      const state = await this.offlineLifecycle.readReviewState({
        expectedMembershipId: context.membershipId,
        installationId: context.installationId,
      });
      if (!this.isTransmissionCurrent(generation)) return expectedSequence;
      if ('retryAfterSeconds' in state) {
        this.respectServerDelay(state.retryAfterSeconds);
        this.scheduleRetry(this.serverRetryAt - this.now());
      }
      if (
        state.status !== 'clear'
        || state.expectedMembershipId !== context.membershipId
        || state.installationId !== context.installationId
        || state.confirmedThroughSequence < expectedSequence
      ) return expectedSequence;
      return await this.database.clearReviewPendingSequence(
        expectedSequence,
        state.confirmedThroughSequence,
      ) ? null : expectedSequence;
    } catch {
      return expectedSequence;
    }
  }

  private async rejectAuthority(generation: number): Promise<void> {
    if (!this.isTransmissionCurrent(generation)) return;
    try {
      await this.authorityRejection.rejectOfflineCapture();
    } catch {
      // The scheduler already retained exact evidence and reports a closed state.
    }
  }

  private async releaseOffline(identity: OfflineDurableResultIdentity): Promise<void> {
    try {
      await this.database.releaseHead(identity);
    } catch {
      // A failed exact release is reported as protected by the caller's state transition.
    }
  }

  private async protectOffline(identity: OfflineDurableResultIdentity): Promise<void> {
    try {
      await this.database.protectHeadForReview(identity);
    } catch {
      // The immutable row remains durable even if the state transition failed.
    }
  }

  private async protectLegacy(
    identity: { readonly workEventId: string; readonly receiptId: string },
  ): Promise<void> {
    try {
      await this.database.protectLegacyHead(identity);
    } catch {
      // The imported immutable predecessor remains durable.
    }
  }

  private publish(generation: number, state: OfflineSyncSchedulerState): OfflineSyncSchedulerState {
    if (!this.isTransmissionCurrent(generation)) return this.state;
    this.state = Object.freeze(state);
    for (const listener of this.listeners) listener();
    return this.state;
  }
}

function commandIdentity(head: OfflineQueueHead): OfflineDurableResultIdentity {
  return {
    workEventId: head.command.workEvent.id,
    receiptId: head.command.receipt.id,
    deviceSequence: head.command.deviceSequence,
  };
}

function sameDurableIdentity(
  expected: OfflineDurableResultIdentity,
  actual: OfflineDurableResultIdentity,
): boolean {
  return actual.workEventId === expected.workEventId
    && actual.receiptId === expected.receiptId
    && actual.deviceSequence === expected.deviceSequence;
}

function isExactLegacyAcknowledgement(
  submission: LifecycleEventSubmission,
  result: LifecycleEventResult,
): boolean {
  if (result.status === 'synchronized') {
    return submission.mode === 'canonical'
      && result.workEventId === submission.command.workEvent.id
      && result.receiptId === submission.command.receipt.id;
  }
  return result.status === 'deferred'
    && result.evidenceStored
    && result.workEventId === submission.command.workEvent.id
    && result.receiptId === submission.command.receipt.id;
}

export function retryDelay(
  priorAttemptCount: number,
  retryAfterSeconds: number | undefined,
  random: () => number,
): number {
  if (retryAfterSeconds !== undefined) return retryAfterSeconds * 1_000;
  if (
    !Number.isSafeInteger(priorAttemptCount)
    || priorAttemptCount < 0
  ) throw new TypeError('Invalid offline retry attempt');
  const randomValue = random();
  if (!Number.isFinite(randomValue) || randomValue < 0 || randomValue >= 1) {
    throw new TypeError('Invalid offline jitter source');
  }
  const exponent = Math.min(priorAttemptCount, 30);
  const maximum = Math.min(
    OFFLINE_RETRY_CAP_MILLISECONDS,
    OFFLINE_RETRY_BASE_MILLISECONDS * (2 ** exponent),
  );
  return Math.floor(randomValue * (maximum + 1));
}
