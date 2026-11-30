import type { TimeEntryExportRequest } from '@taptime/time-entry-export-contract';
import type { Readable } from 'node:stream';

export interface TimeEntryExportCommand {
  readonly accessToken: string;
  readonly correlationId: string;
  readonly request: TimeEntryExportRequest;
}

export type TimeEntryExportResult =
  | { readonly status: 'streaming'; readonly stream: Readable; readonly filename: string }
  | {
      readonly status: 'succeeded';
      readonly bytes: Uint8Array;
      readonly byteCount: number;
      readonly rowCount: number;
      readonly sha256: string;
      readonly filename: string;
    }
  | { readonly status: 'invalid_request' }
  | { readonly status: 'unauthorized' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'export_schema_incompatible' }
  | { readonly status: 'export_limit_exceeded' }
  | { readonly status: 'service_unavailable' };

export interface TimeEntryExportCoordinatorControls {
  readonly deadlineEpochMilliseconds?: number;
  readonly signal?: AbortSignal;
  readonly streamResponse?: boolean;
  readonly afterAuthorityLocked?: () => Promise<void> | void;
  readonly afterSnapshotRead?: () => Promise<void> | void;
  readonly beforeAudit?: () => Promise<void> | void;
  readonly beforeCommit?: () => Promise<void> | void;
}

export interface TimeEntryExporter {
  readonly exportTimeEntriesV5?: (command: TimeEntryExportCommand, controls?: TimeEntryExportCoordinatorControls) => Promise<TimeEntryExportResult>;
  readonly exportTimeEntriesV6?: (command: TimeEntryExportCommand, controls?: TimeEntryExportCoordinatorControls) => Promise<TimeEntryExportResult>;
  readonly exportTimeEntriesV7?: (command: TimeEntryExportCommand, controls?: TimeEntryExportCoordinatorControls) => Promise<TimeEntryExportResult>;
  exportTimeEntries(
    command: TimeEntryExportCommand,
    controls?: TimeEntryExportCoordinatorControls,
  ): Promise<TimeEntryExportResult>;
  readonly exportTimeEntriesV2?: (
    command: TimeEntryExportCommand,
    controls?: TimeEntryExportCoordinatorControls,
  ) => Promise<TimeEntryExportResult>;
  readonly exportTimeEntriesV4?: (
    command: TimeEntryExportCommand, controls?: TimeEntryExportCoordinatorControls,
  ) => Promise<TimeEntryExportResult>;
  readonly exportTimeEntriesV3?: (
    command: TimeEntryExportCommand,
    controls?: TimeEntryExportCoordinatorControls,
  ) => Promise<TimeEntryExportResult>;
}
