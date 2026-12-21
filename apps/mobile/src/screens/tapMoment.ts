import { captureClock, captureDuration, type MobileOwnTimeQueryResponse } from '@taptime/mobile-work-contract';
import type { ProductScanOutcome } from '../scan/contracts';
import { presentOutcome, type ScanScreenPresentation } from '../scan/presentOutcome';
import type { OwnTimeDisplay } from '../work/ProvisionalOwnTime';

export const DECISION_WAIT_MS = 1_500;
const DISPLAY_MS = 2_000;
const QUEUE_GRACE_MS = 10_000;
const ARCHIVE_GRACE_MS = 15 * 60_000;
type Outcome = ProductScanOutcome['status'];
export interface TapMoment extends ScanScreenPresentation {
  readonly outcome: Outcome | null;
}
export interface CaptureSnapshot {
  readonly moment: TapMoment | null;
  readonly recognized: boolean;
  readonly waiting: number | null;
  readonly queueLate: boolean;
  readonly archiveLate: boolean;
  readonly changed: boolean;
  readonly review: boolean;
  readonly online: boolean | null;
  readonly canSend: boolean;
}
export interface CaptureView {
  getState(): CaptureSnapshot;
  markRead(): void;
  subscribe(listener: () => void): () => void;
}

const initial: CaptureSnapshot = Object.freeze({
  moment: null, recognized: false, waiting: null, queueLate: false, archiveLate: false,
  changed: false, review: false, online: null, canSend: false,
});

function confirmation(outcome: Outcome | null, target: string, interval: string): TapMoment {
  if (!outcome) return { outcome, title: 'Erfasst', message: '', tone: 'success' };
  const copy = presentOutcome(outcome);
  const message = outcome === 'time_entry_stopped' ? interval
    : outcome === 'time_entry_started' || outcome === 'break_stopped' ? target : copy.message;
  return { ...copy, outcome, message };
}

interface PendingMoment {
  id: string;
  target: string;
  interval: string;
  prediction: Outcome | null;
  stopAfterBreak: boolean;
  decision?: Outcome;
  timeEntryId?: string;
}

/** One runtime, one account. Only the read-only snapshot crosses the React boundary. */
export class TapMomentPresenter {
  private state = initial;
  private listeners = new Set<() => void>();
  private pending: PendingMoment | null = null;
  private predictions = new Map<string, Outcome | null>();
  private queuedSince: number | null = null;
  private archives = new Map<string, number>();
  private thresholdTimer?: ReturnType<typeof setTimeout>;
  private decisionTimer?: ReturnType<typeof setTimeout>;
  private displayTimer?: ReturnType<typeof setTimeout>;
  readonly view: CaptureView = Object.freeze({
    getState: () => this.state,
    markRead: () => this.reviewed(),
    subscribe: (listener: () => void) => {
      this.listeners.add(listener);
      return () => { this.listeners.delete(listener); };
    },
  });

  private publish(change: Partial<CaptureSnapshot>) {
    if (!(Object.keys(change) as (keyof CaptureSnapshot)[]).some(key => this.state[key] !== change[key])) return;
    this.state = Object.freeze({...this.state, ...change});
    for (const listener of this.listeners) listener();
  }

  network(online: boolean) {
    this.publish({ online });
    if (!online) this.finish();
  }
  availability(canSend: boolean) { this.publish({canSend}); }
  divergence() { this.publish({changed:true}); }
  reviewed() { this.publish({changed:false}); }
  review(review: boolean) { this.publish({review}); }

  queue(count: number) {
    this.queuedSince = count > 0 ? this.queuedSince ?? Date.now() : null;
    this.thresholds(count);
  }

  foreground() {
    if (this.queuedSince !== null) this.queuedSince = Date.now();
    this.thresholds();
  }

  observeArchives(ids: readonly string[]) {
    const now = Date.now();
    this.archives = new Map(ids.map(id => [id, this.archives.get(id) ?? now]));
    this.thresholds();
  }

  private thresholds(waiting = this.state.waiting) {
    clearTimeout(this.thresholdTimer);
    const now = Date.now();
    const queueAt = this.queuedSince === null ? Infinity : this.queuedSince + QUEUE_GRACE_MS;
    let archiveAt = Infinity;
    for (const firstSeen of this.archives.values()) archiveAt = Math.min(archiveAt, firstSeen + ARCHIVE_GRACE_MS);
    const next = Math.min(queueAt > now ? queueAt : Infinity, archiveAt > now ? archiveAt : Infinity);
    if (Number.isFinite(next)) this.thresholdTimer = setTimeout(() => this.thresholds(), next - now);
    this.publish({ waiting, queueLate: now >= queueAt, archiveLate: now >= archiveAt });
  }

  beginScan() {
    this.finish();
    clearTimeout(this.displayTimer);
    this.publish({moment:null});
  }

  /** Start the only deadline at the durable append, including any time spent reading the projection. */
  appended(id: string, name: string, stopAfterBreak = false, continuedFrom?: string, prediction: Outcome | null = null) {
    if (continuedFrom) {
      // Ending a paused shift can require two events. Keep the first deadline and never
      // reopen a moment that already expired while waiting for the break acknowledgement.
      if (this.pending?.id !== continuedFrom) {
        this.predictions.set(id, 'time_entry_stopped');
        return;
      }
    } else {
      this.finish();
      clearTimeout(this.displayTimer);
      this.decisionTimer = setTimeout(() => this.finish(), DECISION_WAIT_MS);
    }
    this.pending = {id, prediction, target:name, interval:'', stopAfterBreak};
    this.publish({recognized:true,moment:null});
  }

  projected(id: string, display: OwnTimeDisplay, offline: boolean, prediction = display.decisions.get(id)) {
    const current = this.pending;
    if (current?.id !== id) return;
    current.prediction = prediction ?? current.prediction;
    current.target ||= display.activeRecord?.targetDisplayName ?? '';
    if (current.prediction === 'time_entry_stopped') {
      const stopped = display.records.at(-1);
      if (stopped?.stoppedAt) current.interval = captureClock(stopped.startedAt) + ' – ' + captureClock(stopped.stoppedAt);
    }
    if (!current.stopAfterBreak && (offline || this.state.online === false)) this.finish();
  }

  decide(id: string, outcome: Outcome, timeEntryId?: string) {
    if (this.predictions.has(id)) {
      const expected = this.predictions.get(id);
      this.predictions.delete(id);
      if (expected ? expected !== outcome : presentOutcome(outcome).tone !== 'success') this.divergence();
    }
    const current = this.pending;
    if (!current || current.id !== id || current.decision) return;
    if (current.stopAfterBreak && outcome === 'break_stopped') return;
    current.decision = outcome;
    // The lifecycle response contains an ID only. Use the matching calendar within the same budget.
    if (timeEntryId && (outcome === 'time_entry_stopped' || outcome === 'break_stopped' && !current.target)) {
      current.timeEntryId = timeEntryId;
      return;
    }
    this.finish();
  }

  notTransferred(id: string) {
    this.predictions.delete(id);
    if (this.pending?.id !== id) return;
    this.pending = null;
    clearTimeout(this.decisionTimer);
    clearTimeout(this.displayTimer);
    this.publish({recognized:false,moment:{outcome:null,title:'Erfassung nicht übertragen',
      message:'Dein Beleg bleibt auf dem Handy.',tone:'warning'}});
    this.displayTimer = setTimeout(() => this.publish({moment:null}), DISPLAY_MS);
  }

  calendar(value: MobileOwnTimeQueryResponse) {
    const current = this.pending;
    if (!current?.timeEntryId) return;
    const record = [value.activeRecord, ...value.records].find(r => r?.timeRecordId === current.timeEntryId);
    if (!record) return;
    current.target = record.targetDisplayName;
    if (record.stoppedAt) current.interval = record.calendar ? captureDuration(record.calendar.workDurationSeconds)
      : captureClock(record.startedAt) + ' – ' + captureClock(record.stoppedAt);
    this.finish();
  }

  finish() {
    const current = this.pending;
    if (!current) return;
    this.pending = null;
    clearTimeout(this.decisionTimer);
    clearTimeout(this.displayTimer);
    const prediction = current.stopAfterBreak ? null : current.prediction;
    if (!current.decision) this.predictions.set(current.id, prediction);
    const moment = confirmation(current.decision ?? prediction, current.target, current.interval);
    this.publish({recognized:false, moment});
    this.displayTimer = setTimeout(() => this.publish({moment:null}), DISPLAY_MS);
  }

  reset() {
    clearTimeout(this.decisionTimer);
    clearTimeout(this.displayTimer);
    clearTimeout(this.thresholdTimer);
    this.pending = null;
    this.predictions.clear();
    this.queuedSince = null;
    this.archives.clear();
    this.publish({...initial, online:this.state.online});
  }
}
