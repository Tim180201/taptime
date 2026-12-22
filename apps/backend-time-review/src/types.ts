import type { BackfillTargetQueryRequest, MobileWorkTargetQueryResponse } from '@taptime/mobile-work-contract';
import type {
  ReviewAdjudicationRequest,
  ReviewAdjudicationReceipt,
  ReviewItemQueryPage,
  ReviewItemQueryRequest,
  TimeRecordCorrectionRequestV2,
  TimeRecordCorrectionRequestV3,
  TimeRecordQueryPage,
  TimeRecordQueryPageV2,
  TimeRecordQueryRequest,
  TimeReviewReadResult,
  TimeReviewWriteResult,
  CorrectedTimeRecord,
  ReviewItemQueryPageV2,
  ReviewItemQueryPageV4,
} from '@taptime/time-review-contract';

export interface AuthenticatedTimeReviewCommand<T> {
  readonly includeTarget?: boolean;
  readonly includeWorkMode?: boolean;
  readonly includeTimeDetails?: boolean;
  readonly accessToken: string;
  readonly request: T;
}

export interface TimeReviewCoordinatorControls {
  readonly deadlineEpochMilliseconds?: number;
  readonly afterAuthorityLocked?: () => void | Promise<void>;
  readonly beforeCommit?: () => void | Promise<void>;
}

export interface TimeReviewPort {
  readonly monthClose?: (command: AuthenticatedTimeReviewCommand<import('@taptime/time-review-contract').MonthCloseRequest>,
    close: boolean, controls?: TimeReviewCoordinatorControls) =>
    Promise<TimeReviewReadResult<import('@taptime/time-review-contract').MonthClosePage> | {status:'invalid_request'}>;
  readonly querySelfTimeChanges?: (command: AuthenticatedTimeReviewCommand<import('@taptime/time-review-contract').SelfTimeChangesRequest>,
    controls?: TimeReviewCoordinatorControls) => Promise<TimeReviewReadResult<import('@taptime/time-review-contract').SelfTimeChangesPage> | {status:'invalid_request'}>;
  readonly queryReviewItemsV5?: (command: AuthenticatedTimeReviewCommand<ReviewItemQueryRequest>, controls?: TimeReviewCoordinatorControls) => Promise<TimeReviewReadResult<import('@taptime/time-review-contract').ReviewItemQueryPageV5>>;
  readonly queryReviewDaysV2?: TimeReviewPort['queryReviewDays'];
  readonly resolveRestoreReview?: (command: AuthenticatedTimeReviewCommand<import('@taptime/time-review-contract').RestoreReviewRequest>, controls?: TimeReviewCoordinatorControls) => Promise<TimeReviewWriteResult<import('@taptime/time-review-contract').RestoreReviewReceipt>>;

  readonly queryReviewDays?: (
    command: AuthenticatedTimeReviewCommand<import('@taptime/time-review-contract').ReviewDaysRequest>,
    controls?: TimeReviewCoordinatorControls,
  ) => Promise<TimeReviewReadResult<import('@taptime/time-review-contract').ReviewDaysResponse> | { readonly status: 'invalid_request' }>;

  readonly querySearch?: import('@taptime/mobile-work-contract').SearchReader<'backfill_targets'>['querySearch'];
  readonly queryBackfillTargets?: (
    command: AuthenticatedTimeReviewCommand<BackfillTargetQueryRequest>,
    controls?: TimeReviewCoordinatorControls,
  ) => Promise<TimeReviewReadResult<MobileWorkTargetQueryResponse>>;
  queryTimeRecords(
    command: AuthenticatedTimeReviewCommand<TimeRecordQueryRequest>,
    controls?: TimeReviewCoordinatorControls,
  ): Promise<TimeReviewReadResult<TimeRecordQueryPage>>;
  readonly queryTimeRecordsV2?: (
    command: AuthenticatedTimeReviewCommand<TimeRecordQueryRequest>,
    controls?: TimeReviewCoordinatorControls,
  ) => Promise<TimeReviewReadResult<TimeRecordQueryPageV2>>;

  correctTimeRecord(
    command: AuthenticatedTimeReviewCommand<TimeRecordCorrectionRequestV2 | TimeRecordCorrectionRequestV3>,
    controls?: TimeReviewCoordinatorControls,
  ): Promise<TimeReviewWriteResult<CorrectedTimeRecord>>;

  queryReviewItems(
    command: AuthenticatedTimeReviewCommand<ReviewItemQueryRequest>,
    controls?: TimeReviewCoordinatorControls,
  ): Promise<TimeReviewReadResult<ReviewItemQueryPage>>;
  readonly queryReviewItemsV2?: (
    command: AuthenticatedTimeReviewCommand<ReviewItemQueryRequest>,
    controls?: TimeReviewCoordinatorControls,
  ) => Promise<TimeReviewReadResult<ReviewItemQueryPageV2>>;

  readonly queryReviewItemsV3?: TimeReviewPort['queryReviewItemsV2'];
  readonly queryReviewItemsV4?: (command: AuthenticatedTimeReviewCommand<ReviewItemQueryRequest>, controls?: TimeReviewCoordinatorControls) => Promise<TimeReviewReadResult<ReviewItemQueryPageV4>>;

  adjudicateReviewItems(
    command: AuthenticatedTimeReviewCommand<ReviewAdjudicationRequest>,
    controls?: TimeReviewCoordinatorControls,
  ): Promise<TimeReviewWriteResult<ReviewAdjudicationReceipt>>;
}
