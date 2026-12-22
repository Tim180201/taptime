import type { OfflineSequenceSkipCommand, OfflineSequenceSkipResult } from '@taptime/offline-sync-contract';
import type {
  OfflineCaptureLeaseIssueCommand,
  OfflineCaptureLeasePageCommand,
  OfflineCaptureLeaseResult,
  OfflineCaptureLeaseResultV2,
  OfflineCaptureLeaseResultV3,
  OfflineLifecycleEventCommand,
  OfflineLifecycleEventCommandV2,
  OfflineLifecycleEventCommandV3, OfflineLifecycleEventCommandV4,
  OfflineLifecycleEventResultV4,
  OfflineReconciliationCommand,
  OfflineReconciliationResult,
  OfflineReconciliationResultV2,
} from '@taptime/offline-sync-contract';
import type {
  MobileReviewState,
  MobileReviewStateRequest,
  TimeReviewReadResult,
} from '@taptime/time-review-contract';

export interface AuthenticatedOfflineCaptureLeaseIssueCommand {
  readonly assignmentReview?: true;
  readonly accessToken: string;
  readonly command: OfflineCaptureLeaseIssueCommand;
}

export interface AuthenticatedOfflineCaptureLeasePageCommand {
  readonly assignmentReview?: true;
  readonly accessToken: string;
  readonly command: OfflineCaptureLeasePageCommand;
}

export interface AuthenticatedOfflineLifecycleEventCommand {
  readonly sunProof?: unknown;
  readonly onlineCapture?: boolean;
  readonly accessToken: string;
  readonly command: OfflineLifecycleEventCommand | OfflineLifecycleEventCommandV2 | OfflineLifecycleEventCommandV3 | OfflineLifecycleEventCommandV4;
}

/** Test/evidence controls only; no actor, role, database handle, or query surface is exposed. */
export interface OfflineLifecycleIngestionControls {
  readonly afterAuthorityLocked?: () => void | Promise<void>;
}

export interface AuthenticatedOfflineReconciliationCommand {
  readonly accessToken: string;
  readonly command: OfflineReconciliationCommand;
}

export interface AuthenticatedMobileReviewStateCommand {
  readonly accessToken: string;
  readonly request: MobileReviewStateRequest;
}

export type LeaseResult<T> = T | { readonly status: 'app_update_required' };

export interface OfflineCaptureLeaseIssuer {
  issue(
    command: AuthenticatedOfflineCaptureLeaseIssueCommand,
  ): Promise<LeaseResult<OfflineCaptureLeaseResult>>;
  readPage(
    command: AuthenticatedOfflineCaptureLeasePageCommand,
  ): Promise<LeaseResult<OfflineCaptureLeaseResult>>;
  readonly issueV2?: (
    command: AuthenticatedOfflineCaptureLeaseIssueCommand,
  ) => Promise<LeaseResult<OfflineCaptureLeaseResultV2>>;
  readonly readPageV2?: (
    command: AuthenticatedOfflineCaptureLeasePageCommand,
  ) => Promise<LeaseResult<OfflineCaptureLeaseResultV2>>;
  readonly issueV3?: (
    command: AuthenticatedOfflineCaptureLeaseIssueCommand,
  ) => Promise<LeaseResult<OfflineCaptureLeaseResultV3>>;
  readonly readPageV3?: (
    command: AuthenticatedOfflineCaptureLeasePageCommand,
  ) => Promise<LeaseResult<OfflineCaptureLeaseResultV3>>;
}

export interface OfflineLifecycleIngestor {
  readonly recover?: (request: { readonly accessToken: string;
    readonly command: import('@taptime/offline-sync-contract').RestoreEvidenceCommandV1 | import('@taptime/offline-sync-contract').RestoreEvidenceCommandV2;
  }) => Promise<import('@taptime/offline-sync-contract').RestoreEvidenceResultV1>;
  readonly skip?: (request: { readonly accessToken: string; readonly command: OfflineSequenceSkipCommand }) => Promise<OfflineSequenceSkipResult>;
  ingest(
    command: AuthenticatedOfflineLifecycleEventCommand,
    controls?: OfflineLifecycleIngestionControls,
  ): Promise<OfflineLifecycleEventResultV4>;
}

export interface OfflineEventReconciliationReader {
  reconcile(
    command: AuthenticatedOfflineReconciliationCommand,
  ): Promise<OfflineReconciliationResult>;
  readonly reconcileV2: (
    command: AuthenticatedOfflineReconciliationCommand,
  ) => Promise<OfflineReconciliationResultV2>;
  readReviewState(
    command: AuthenticatedMobileReviewStateCommand,
  ): Promise<TimeReviewReadResult<MobileReviewState>>;
}
