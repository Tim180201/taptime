export type OfflineMembershipRole = 'administrator' | 'standortleitung' | 'employee';
export type OfflineTargetType = 'customer';
export type OfflineTargetTypeV2 = 'customer' | 'project' | 'general_work';

export interface OfflineCaptureLeaseItem {
  readonly itemId: string;
  readonly lookup: string;
  readonly assignmentId: string;
  readonly nfcTagId: string;
  readonly targetType: OfflineTargetType;
  readonly targetId: string;
  readonly displayName: string;
}

export interface OfflineCaptureLeaseHeader {
  readonly leaseId: string;
  readonly installationId: string;
  readonly identityBindingId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly membershipId: string;
  readonly membershipRowVersion: number;
  readonly role: OfflineMembershipRole;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly configurationRevision: string;
  readonly itemCount: number;
  readonly serializedBytes: number;
  readonly manifestDigest: string;
}

export interface OfflineCaptureLeasePage extends OfflineCaptureLeaseHeader {
  readonly items: readonly OfflineCaptureLeaseItem[];
  readonly nextCursor: string | null;
}

export type OfflineCaptureLeaseItemV2 =
  | {
      readonly itemType: 'nfc_assignment';
      readonly itemId: string;
      readonly lookup: string;
      readonly assignmentId: string;
      readonly nfcTagId: string;
      readonly targetType: 'customer';
      readonly targetId: string;
      readonly displayName: string;
      readonly assignmentRowVersion: number;
      readonly targetRowVersion: number;
    }
  | {
      readonly itemType: 'manual_target';
      readonly itemId: string;
      readonly targetType: OfflineTargetTypeV2;
      readonly targetId: string;
      readonly displayName: string;
      readonly targetRowVersion: number;
    };

export interface OfflineCaptureLeasePageV2 {
  readonly leaseSchemaVersion: 2;
  readonly manifestVersion: 2;
  readonly leaseId: string;
  readonly installationId: string;
  readonly identityBindingId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly membershipId: string;
  readonly membershipRowVersion: number;
  readonly role: OfflineMembershipRole;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly configurationRevision: string;
  readonly itemCount: number;
  readonly serializedBytes: number;
  readonly manifestDigest: string;
  readonly items: readonly OfflineCaptureLeaseItemV2[];
  readonly nextCursor: string | null;
}

export type OfflineCaptureLeaseResultV2 =
  | {
      readonly status: 'ready';
      readonly page: OfflineCaptureLeasePageV2;
      readonly idempotentRetry: boolean;
    }
  | { readonly status: 'incomplete_or_oversize' }
  | { readonly status: 'authority_rejected' }
  | { readonly status: 'unavailable' };

export type OfflineCaptureLeaseItemV3 =
  | {
      readonly itemType: 'nfc_assignment';
      readonly subjectType: 'work';
      readonly itemId: string;
      readonly lookup: string;
      readonly assignmentId: string;
      readonly nfcTagId: string;
      readonly targetType: 'customer';
      readonly targetId: string;
      readonly displayName: string;
      readonly assignmentRowVersion: number;
      readonly targetRowVersion: number;
    }
  | {
      readonly itemType: 'nfc_assignment';
      readonly subjectType: 'break';
      readonly itemId: string;
      readonly lookup: string;
      readonly assignmentId: string;
      readonly nfcTagId: string;
      readonly displayName: 'Pause';
      readonly assignmentRowVersion: number;
    }
  | {
      readonly itemType: 'manual_target';
      readonly subjectType: 'work';
      readonly itemId: string;
      readonly targetType: OfflineTargetTypeV2;
      readonly targetId: string;
      readonly displayName: string;
      readonly targetRowVersion: number;
    }
  | {
      readonly itemType: 'manual_break';
      readonly subjectType: 'break';
      readonly itemId: string;
      readonly displayName: 'Pause';
    };

export interface OfflineCaptureLeasePageV3 {
  readonly leaseSchemaVersion: 3;
  readonly manifestVersion: 3;
  readonly leaseId: string;
  readonly installationId: string;
  readonly identityBindingId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly membershipId: string;
  readonly membershipRowVersion: number;
  readonly role: OfflineMembershipRole;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly configurationRevision: string;
  readonly itemCount: number;
  readonly serializedBytes: number;
  readonly manifestDigest: string;
  readonly items: readonly OfflineCaptureLeaseItemV3[];
  readonly nextCursor: string | null;
}

export type OfflineCaptureLeaseResultV3 =
  | { readonly status: 'ready'; readonly page: OfflineCaptureLeasePageV3; readonly idempotentRetry: boolean }
  | { readonly status: 'incomplete_or_oversize' | 'authority_rejected' | 'unavailable' };

export interface OfflineCaptureLeaseIssueCommand {
  readonly commandId: string;
  readonly installationBinding: string;
  readonly lookupKey: string;
}

export interface OfflineCaptureLeasePageCommand {
  readonly leaseId: string;
  readonly cursor: string;
  readonly limit: number;
}

export type OfflineCaptureLeaseResult =
  | { readonly status: 'ready'; readonly page: OfflineCaptureLeasePage; readonly idempotentRetry: boolean }
  | { readonly status: 'incomplete_or_oversize' }
  | { readonly status: 'authority_rejected' }
  | { readonly status: 'unavailable' };

export type OfflineLocalStoreResult =
  | { readonly status: 'ready' }
  | { readonly status: 'full' }
  | { readonly status: 'protected'; readonly reason: OfflineProtectedReason }
  | { readonly status: 'migration_failed' }
  | { readonly status: 'unavailable' };

export type OfflineProtectedReason =
  | 'cipher_integrity_failed'
  | 'corrupt_row'
  | 'identity_mismatch'
  | 'impossible_sequence'
  | 'legacy_clear_ambiguous'
  | 'missing_key'
  | 'review_predecessor'
  | 'unknown_schema'
  | 'wrong_key';

export type OfflineQueueState =
  | 'confirmed_awaiting_archive'
  | 'pending'
  | 'in_flight'
  | 'retry_wait'
  | 'protected_review_predecessor';

export interface OfflineLifecycleWorkEvent {
  readonly id: string;
  readonly assignmentId: string;
  readonly nfcTagId: string;
  readonly target: {
    readonly targetType: OfflineTargetType;
    readonly targetId: string;
  };
  readonly occurredAt: string;
}

export interface OfflineLifecycleReceipt {
  readonly id: string;
  readonly attemptNumber: number;
}

export interface OfflineClockProof {
  readonly bootMarker: string;
  readonly monotonicAnchorMilliseconds: number;
  readonly monotonicDeltaMilliseconds: number;
  readonly wallClockAnchor: string;
  readonly clockProofStatus: 'verified_same_boot' | 'review_only';
  readonly clockProofVersion: 1;
}

export interface OfflineLifecycleEventCommand {
  readonly organizationId: string;
  readonly expectedMembershipId: string;
  readonly leaseId: string;
  readonly leaseItemId: string;
  readonly installationBinding: string;
  readonly deviceSequence: number;
  readonly provenanceVersion: 1;
  readonly clock: OfflineClockProof;
  readonly workEvent: OfflineLifecycleWorkEvent;
  readonly receipt: OfflineLifecycleReceipt;
}

export type OfflineLifecycleWorkEventV2 = {
  readonly id: string;
  readonly target: {
    readonly targetType: OfflineTargetTypeV2;
    readonly targetId: string;
  };
  readonly occurredAt: string;
  readonly trigger:
    | {
        readonly type: 'nfc';
        readonly assignmentId: string;
        readonly nfcTagId: string;
      }
    | { readonly type: 'manual' };
};

export interface OfflineLifecycleEventCommandV2 {
  readonly organizationId: string;
  readonly expectedMembershipId: string;
  readonly leaseId: string;
  readonly leaseItemId: string;
  readonly installationBinding: string;
  readonly deviceSequence: number;
  readonly provenanceVersion: 2;
  readonly clock: OfflineClockProof;
  readonly workEvent: OfflineLifecycleWorkEventV2;
  readonly receipt: { readonly id: string; readonly attemptNumber: 1 };
}

export type OfflineLifecycleWorkEventV3 = {
  readonly id: string;
  readonly occurredAt: string;
  readonly subject: { readonly type: 'work' };
  readonly target: {
    readonly targetType: OfflineTargetTypeV2;
    readonly targetId: string;
  };
  readonly trigger:
    | { readonly type: 'nfc'; readonly assignmentId: string; readonly nfcTagId: string }
    | { readonly type: 'manual' };
} | {
  readonly id: string;
  readonly occurredAt: string;
  readonly subject: { readonly type: 'break' };
  readonly trigger:
    | { readonly type: 'nfc'; readonly assignmentId: string; readonly nfcTagId: string }
    | { readonly type: 'manual' };
};

export interface OfflineLifecycleEventCommandV3 {
  readonly organizationId: string;
  readonly expectedMembershipId: string;
  readonly leaseId: string;
  readonly leaseItemId: string;
  readonly installationBinding: string;
  readonly deviceSequence: number;
  readonly provenanceVersion: 3;
  readonly clock: OfflineClockProof;
  readonly workEvent: OfflineLifecycleWorkEventV3;
  readonly receipt: { readonly id: string; readonly attemptNumber: 1 };
}

// A manual work capture uses an existing v3 manual-target lease item.
export interface OfflineLifecycleEventCommandV4 extends Omit<OfflineLifecycleEventCommandV3, 'provenanceVersion'|'workEvent'> {
  readonly provenanceVersion: 4;
  readonly workEvent: Extract<OfflineLifecycleWorkEventV3, {readonly target: unknown}> & {
    readonly trigger: {readonly type: 'manual'};
    readonly workMode?: import('@taptime/core').WorkMode;
  };
}

export type OfflineReviewReason =
  | import('@taptime/core').CaptureProofReviewReason
  | 'identity_or_membership_not_current'
  | 'capture_time_out_of_bounds'
  | 'automatic_window_elapsed'
  | 'customer_deleted'
  | 'historical_configuration_not_valid'
  | 'predecessor_requires_review';

export type OfflinePendingReason =
  | 'sequence_gap'
  | 'lock_retry'
  | 'temporarily_unavailable';

export type OfflineConflictReason =
  | 'event_content_conflict'
  | 'sequence_content_conflict'
  | 'lease_binding_conflict'
  | 'receipt_metadata_conflict';

export type OfflineCanonicalDecision =
  | { readonly status: 'time_entry_started' | 'time_entry_stopped'; readonly timeEntryId: string }
  | { readonly status: 'duplicate_scan_ignored'; readonly previousWorkEventId: string }
  | { readonly status: 'active_entry_for_other_target_rejected'; readonly activeTimeEntryId: string }
  | { readonly status: 'break_started' | 'break_stopped'; readonly timeEntryId: string; readonly breakIntervalId: string }
  | { readonly status: 'break_without_active_time_entry_rejected' }
  | { readonly status: 'work_trigger_during_break_rejected'; readonly activeTimeEntryId: string; readonly activeBreakIntervalId: string }
  | { readonly status: 'escalation_required'; readonly reason: string };

export interface OfflineDurableResultIdentity {
  readonly workEventId: string;
  readonly receiptId: string;
  readonly deviceSequence: number;
}

export type OfflineLifecycleEventResult =
  | (OfflineDurableResultIdentity & {
      readonly status: 'synchronized';
      readonly idempotentRetry: boolean;
      readonly decision: OfflineCanonicalDecision;
    })
  | (OfflineDurableResultIdentity & {
      readonly status: 'review_pending';
      readonly idempotentRetry: boolean;
      readonly reason: OfflineReviewReason;
    })
  | {
      readonly status: 'pending';
      readonly reason: OfflinePendingReason;
      readonly retryAfterSeconds?: number;
    }
  | { readonly status: 'conflict'; readonly reason: OfflineConflictReason }
  | { readonly status: 'authority_rejected' };

export type OfflineArchiveStatus = 'archive_pending' | 'offsite_archived';

export type OfflineLifecycleEventResultV4 =
  | (Extract<OfflineLifecycleEventResult, {
      readonly status: 'synchronized' | 'review_pending';
    }> & { readonly archiveStatus: OfflineArchiveStatus })
  | Extract<OfflineLifecycleEventResult, {
      readonly status: 'pending' | 'conflict' | 'authority_rejected';
    }>;

export interface OfflineReconciliationCommand {
  readonly workEventIds: readonly string[];
}

export interface OfflineReconciliationRecord extends OfflineDurableResultIdentity {
  readonly result:
    | {
        readonly status: 'synchronized';
        readonly decision: OfflineCanonicalDecision;
      }
    | {
        readonly status: 'review_pending';
        readonly reason: OfflineReviewReason;
      };
}

export type OfflineReconciliationResult =
  | { readonly status: 'ready'; readonly records: readonly OfflineReconciliationRecord[] }
  | { readonly status: 'authority_rejected' }
  | { readonly status: 'unavailable' };

export type OfflineReconciliationRecordV2 = OfflineReconciliationRecord & {
  readonly archiveStatus: OfflineArchiveStatus;
};

export type OfflineReconciliationResultV2 =
  | { readonly status: 'ready'; readonly records: readonly OfflineReconciliationRecordV2[] }
  | { readonly status: 'authority_rejected' }
  | { readonly status: 'unavailable' };

export type OfflineUiState =
  | { readonly status: 'offline_ready'; readonly queueCount: number }
  | { readonly status: 'saved_locally'; readonly queueCount: number }
  | { readonly status: 'synchronizing'; readonly queueCount: number }
  | { readonly status: 'server_review_pending'; readonly queueCount: number }
  | { readonly status: 'server_decision'; readonly decision: OfflineCanonicalDecision; readonly queueCount: number }
  | { readonly status: 'protected'; readonly queueCount: number };

/** v6 carries evidence alongside the original lease/clock provenance. */
export type OfflineLifecycleRequestV6 = (OfflineLifecycleEventCommand | OfflineLifecycleEventCommandV2
  | OfflineLifecycleEventCommandV3 | OfflineLifecycleEventCommandV4) & {
  readonly sunProof?: import('@taptime/core').SunProof;
};
