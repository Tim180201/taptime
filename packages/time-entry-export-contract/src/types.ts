export interface TimeEntryExportRequest {
  readonly expectedMembershipId: string;
  readonly fromInclusive: string;
  readonly toExclusive: string;
}

export interface ValidatedTimeEntryExportRequest extends TimeEntryExportRequest {
  readonly fromEpochMilliseconds: number;
  readonly toEpochMilliseconds: number;
}

export type TimeEntryExportRequestValidation =
  | { readonly status: 'valid'; readonly request: ValidatedTimeEntryExportRequest }
  | { readonly status: 'invalid_request' };

export type TimeEntryExportStatus = 'started' | 'stopped';

export interface TimeEntryExportRow {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly timeEntryId: string;
  readonly employeeMembershipId: string;
  readonly employeeDisplayName: string;
  readonly customerId: string;
  readonly customerDisplayName: string;
  readonly status: TimeEntryExportStatus;
  readonly startedAtUtc: string;
  readonly stoppedAtUtc: string;
  readonly durationSeconds: string;
}

export interface TimeEntryExportRowV2 {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly timeEntryId: string;
  readonly employeeMembershipId: string;
  readonly employeeDisplayName: string;
  readonly recordSource: 'canonical' | 'recovered';
  readonly targetType: 'customer' | 'project' | 'general_work';
  readonly targetId: string;
  readonly targetDisplayName: string;
  readonly status: TimeEntryExportStatus;
  readonly startedVia: 'nfc' | 'manual' | '';
  readonly stoppedVia: 'nfc' | 'manual' | '';
  readonly startedAtUtc: string;
  readonly stoppedAtUtc: string;
  readonly durationSeconds: string;
}

export interface TimeEntryExportRowV3 {
  readonly personIdentifier: string;
  readonly employeeDisplayName: string;
  readonly timeEntryId: string;
  readonly localDate: string;
  readonly startedAtLocal: string;
  readonly stoppedAtLocal: string;
  readonly startedAtUtc: string;
  readonly stoppedAtUtc: string;
  readonly breakDurationSeconds: string;
  readonly effectiveWorkDurationSeconds: string;
  readonly targetType: 'customer' | 'project' | 'general_work';
  readonly targetDisplayName: string;
  readonly startedVia: 'nfc' | 'manual';
  readonly stoppedVia: 'nfc' | 'manual' | '';
  readonly revisionNumber: string;
}

export interface SerializedTimeEntryExport {
  readonly bytes: Uint8Array;
  readonly byteCount: number;
  readonly rowCount: number;
}

export interface TimeEntryExportRowV4 extends TimeEntryExportRowV3 {
  readonly origin: 'nfc'|'manual'|'backfilled'|'recovered';
  readonly changed: boolean; readonly comment: string|null;
}

export interface TimeEntryExportRowV5 {
  readonly personIdentifier: string;
  readonly personnelNumber: string | null;
  readonly employeeDisplayName: string;
  readonly month: string;
  readonly workDurationSeconds: string;
  readonly workWageType: string | null;
  readonly hasRunningTime: boolean;
}

export interface TimeEntryExportRowV6 extends TimeEntryExportRowV4 {
  readonly workMode: 'onsite' | 'online' | null;
}
export interface TimeEntryExportRowV7 extends TimeEntryExportRowV5 {
  readonly onsiteSeconds: string;
  readonly onlineSeconds: string;
  readonly unspecifiedSeconds: string;
}
