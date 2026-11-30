import {
  TIME_ENTRY_EXPORT_HEADERS,
  TIME_ENTRY_EXPORT_MAXIMUM_BYTES,
  TIME_ENTRY_EXPORT_MAXIMUM_ROWS,
  TIME_ENTRY_EXPORT_SCHEMA_VERSION,
  TIME_ENTRY_EXPORT_HEADERS_V2,
  TIME_ENTRY_EXPORT_SCHEMA_VERSION_V2,
  TIME_ENTRY_EXPORT_HEADERS_V3,
} from './constants.js';
import type {
  SerializedTimeEntryExport,
  TimeEntryExportRow,
  TimeEntryExportRowV2,
  TimeEntryExportRowV3,
  TimeEntryExportRowV4,
  TimeEntryExportRowV5, TimeEntryExportRowV6, TimeEntryExportRowV7,
} from './types.js';
import { isCanonicalTimeEntryExportUuid } from './validation.js';

const outputUtcPattern =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3,6}Z$/;
const durationPattern = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;
const wholeSecondsPattern = /^(?:0|[1-9]\d*)$/;
const localDatePattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const localTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3,6}$/;
const formulaPrefixPattern = /^\s*[=+\-@]/u;

export class TimeEntryExportLimitError extends Error {
  constructor(readonly limit: 'bytes' | 'rows') {
    super(`TimeEntry export exceeds the ${limit} limit`);
  }
}

export class InvalidTimeEntryExportRowError extends Error {
  constructor() {
    super('TimeEntry export row violates the accepted contract');
  }
}

export function serializeTimeEntryExportCsv(
  rows: readonly TimeEntryExportRow[],
): SerializedTimeEntryExport {
  if (rows.length > TIME_ENTRY_EXPORT_MAXIMUM_ROWS) {
    throw new TimeEntryExportLimitError('rows');
  }
  for (const row of rows) {
    assertValidRow(row);
  }
  const orderedRows = [...rows].sort((left, right) => (
    left.startedAtUtc.localeCompare(right.startedAtUtc)
    || left.timeEntryId.localeCompare(right.timeEntryId)
  ));
  const lines = [
    serializeCells(TIME_ENTRY_EXPORT_HEADERS),
    ...orderedRows.map((row) => serializeCells([
      TIME_ENTRY_EXPORT_SCHEMA_VERSION,
      row.organizationId,
      neutralizeSpreadsheetFormula(row.organizationName),
      row.timeEntryId,
      row.employeeMembershipId,
      neutralizeSpreadsheetFormula(row.employeeDisplayName),
      row.customerId,
      neutralizeSpreadsheetFormula(row.customerDisplayName),
      row.status,
      row.startedAtUtc,
      row.stoppedAtUtc,
      row.durationSeconds,
    ])),
  ];
  const bytes = new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
  if (bytes.byteLength > TIME_ENTRY_EXPORT_MAXIMUM_BYTES) {
    throw new TimeEntryExportLimitError('bytes');
  }
  return Object.freeze({ bytes, byteCount: bytes.byteLength, rowCount: rows.length });
}

export function serializeTimeEntryExportCsvV2(
  rows: readonly TimeEntryExportRowV2[],
): SerializedTimeEntryExport {
  if (rows.length > TIME_ENTRY_EXPORT_MAXIMUM_ROWS) {
    throw new TimeEntryExportLimitError('rows');
  }
  for (const row of rows) assertValidRowV2(row);
  const orderedRows = [...rows].sort((left, right) => (
    left.startedAtUtc.localeCompare(right.startedAtUtc)
    || left.timeEntryId.localeCompare(right.timeEntryId)
  ));
  const lines = [
    serializeCells(TIME_ENTRY_EXPORT_HEADERS_V2),
    ...orderedRows.map((row) => serializeCells([
      TIME_ENTRY_EXPORT_SCHEMA_VERSION_V2,
      row.organizationId,
      neutralizeSpreadsheetFormula(row.organizationName),
      row.timeEntryId,
      row.employeeMembershipId,
      neutralizeSpreadsheetFormula(row.employeeDisplayName),
      row.recordSource,
      row.targetType,
      row.targetId,
      neutralizeSpreadsheetFormula(row.targetDisplayName),
      row.status,
      row.startedVia,
      row.stoppedVia,
      row.startedAtUtc,
      row.stoppedAtUtc,
      row.durationSeconds,
    ])),
  ];
  const bytes = new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
  if (bytes.byteLength > TIME_ENTRY_EXPORT_MAXIMUM_BYTES) {
    throw new TimeEntryExportLimitError('bytes');
  }
  return Object.freeze({ bytes, byteCount: bytes.byteLength, rowCount: rows.length });
}

export function serializeTimeEntryExportCsvV3(
  rows: readonly TimeEntryExportRowV3[],
): SerializedTimeEntryExport {
  if (rows.length > TIME_ENTRY_EXPORT_MAXIMUM_ROWS) {
    throw new TimeEntryExportLimitError('rows');
  }
  for (const row of rows) assertValidRowV3(row);
  const orderedRows = [...rows].sort((left, right) => (
    left.startedAtUtc.localeCompare(right.startedAtUtc)
    || left.timeEntryId.localeCompare(right.timeEntryId)
  ));
  const lines = [
    serializeCells(TIME_ENTRY_EXPORT_HEADERS_V3),
    ...orderedRows.map((row) => serializeCells([
      row.personIdentifier,
      neutralizeSpreadsheetFormula(row.employeeDisplayName),
      row.localDate,
      row.startedAtLocal,
      row.stoppedAtLocal,
      row.startedAtUtc,
      row.stoppedAtUtc,
      row.breakDurationSeconds,
      row.effectiveWorkDurationSeconds,
      neutralizeSpreadsheetFormula(`${row.targetType}: ${row.targetDisplayName}`),
      `start=${row.startedVia}; end=${row.stoppedVia}`,
      row.revisionNumber === '0' ? 'no' : `yes; revision=${row.revisionNumber}`,
    ])),
  ];
  const bytes = new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
  if (bytes.byteLength > TIME_ENTRY_EXPORT_MAXIMUM_BYTES) {
    throw new TimeEntryExportLimitError('bytes');
  }
  return Object.freeze({ bytes, byteCount: bytes.byteLength, rowCount: rows.length });
}

export function serializeTimeEntryExportCsvV4(
  rows: readonly TimeEntryExportRowV4[],
): SerializedTimeEntryExport {
  return serializeIndividualRows(rows, [], () => []);
}
export function serializeTimeEntryExportCsvV6(rows: readonly TimeEntryExportRowV6[]): SerializedTimeEntryExport {
  return serializeIndividualRows(rows, ['Online / vor Ort'], row => {
    if (row.workMode !== 'online' && row.workMode !== 'onsite' && row.workMode !== null) throw new InvalidTimeEntryExportRowError();
    return [row.workMode === 'onsite' ? 'vor Ort' : row.workMode ?? ''];
  });
}
function serializeIndividualRows<R extends TimeEntryExportRowV4>(rows: readonly R[], headers: string[], extra: (row:R)=>string[]): SerializedTimeEntryExport {
  if (rows.length > TIME_ENTRY_EXPORT_MAXIMUM_ROWS) {
    throw new TimeEntryExportLimitError('rows');
  }
  for (const row of rows) assertValidRowV3(row);
  const orderedRows = [...rows].sort((left, right) => (
    left.startedAtUtc.localeCompare(right.startedAtUtc)
    || left.timeEntryId.localeCompare(right.timeEntryId)
  ));
  const lines = [
    serializeCells([...TIME_ENTRY_EXPORT_HEADERS_V3,'origin','changed','comment', ...headers]),
    ...orderedRows.map((row) => serializeCells([
      row.personIdentifier,
      neutralizeSpreadsheetFormula(row.employeeDisplayName),
      row.localDate,
      row.startedAtLocal,
      row.stoppedAtLocal,
      row.startedAtUtc,
      row.stoppedAtUtc,
      row.breakDurationSeconds,
      row.effectiveWorkDurationSeconds,
      neutralizeSpreadsheetFormula(`${row.targetType}: ${row.targetDisplayName}`),
      `start=${row.startedVia}; end=${row.stoppedVia}`,
      row.revisionNumber === '0' ? 'no' : `yes; revision=${row.revisionNumber}`,
      ({nfc:'gescannt',manual:'manuell',backfilled:'nachgetragen',recovered:'wiederhergestellt'} as const)[row.origin],
      row.changed ? 'yes' : 'no',
      neutralizeSpreadsheetFormula(row.comment ?? ''), ...extra(row),
    ])),
  ];
  const bytes = new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
  if (bytes.byteLength > TIME_ENTRY_EXPORT_MAXIMUM_BYTES) {
    throw new TimeEntryExportLimitError('bytes');
  }
  return Object.freeze({ bytes, byteCount: bytes.byteLength, rowCount: rows.length });
}

export function neutralizeSpreadsheetFormula(value: string): string {
  return formulaPrefixPattern.test(value) ? `'${value}` : value;
}

/** D-156: sum whole seconds in SQL; round only this final sum, without floating point. */
export function serializeTimeEntryExportCsvV5(rows: readonly TimeEntryExportRowV5[]): SerializedTimeEntryExport {
  return serializeMonthlyRows(rows, [], () => []);
}
function decimalHours(seconds: string): string {
  if (!wholeSecondsPattern.test(seconds)) throw new InvalidTimeEntryExportRowError();
  const hundredths = (BigInt(seconds) * 100n + 1800n) / 3600n;
  return `${hundredths / 100n},${String(hundredths % 100n).padStart(2, '0')}`;
}
export function serializeTimeEntryExportCsvV7(rows: readonly TimeEntryExportRowV7[]): SerializedTimeEntryExport {
  return serializeMonthlyRows(rows, ['Stunden vor Ort', 'Stunden online', 'Stunden nicht angegeben'], row => {
    const seconds = [row.onsiteSeconds, row.onlineSeconds, row.unspecifiedSeconds];
    const hours = seconds.map(decimalHours);
    if (seconds.reduce((sum, value) => sum + BigInt(value), 0n) !== BigInt(row.workDurationSeconds)) throw new InvalidTimeEntryExportRowError();
    return hours;
  });
}
function serializeMonthlyRows<R extends TimeEntryExportRowV5>(rows: readonly R[], headers: string[], extra: (row:R)=>string[]): SerializedTimeEntryExport {
  if (rows.length > TIME_ENTRY_EXPORT_MAXIMUM_ROWS) throw new TimeEntryExportLimitError('rows');
  const lines = [serializeCells(['Personalnummer', 'Name', 'Monat', 'Stunden', 'Lohnart', 'Hinweis', ...headers])];
  for (const row of rows) {
    if (!isCanonicalTimeEntryExportUuid(row.personIdentifier)
      || !wholeSecondsPattern.test(row.workDurationSeconds)
      || typeof row.employeeDisplayName !== 'string'
      || !/^(0[1-9]|1[0-2])\.[0-9]{4}$/.test(row.month)
      || !(row.personnelNumber === null || /^[0-9A-Za-z-]{1,20}$/.test(row.personnelNumber))
      || !(row.workWageType === null || /^[0-9]{1,6}$/.test(row.workWageType))
      || typeof row.hasRunningTime !== 'boolean') throw new InvalidTimeEntryExportRowError();
    const hours = decimalHours(row.workDurationSeconds);
    const notice = [row.hasRunningTime ? 'Zeit läuft noch' : '', row.personnelNumber === null ? 'Personalnummer fehlt' : ''].filter(Boolean).join('; ');
    lines.push(serializeCells([neutralizeSpreadsheetFormula(row.personnelNumber ?? ''),
      neutralizeSpreadsheetFormula(row.employeeDisplayName), row.month, hours, row.workWageType ?? '', notice, ...extra(row)]));
  }
  const bytes = new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
  if (bytes.byteLength > TIME_ENTRY_EXPORT_MAXIMUM_BYTES) throw new TimeEntryExportLimitError('bytes');
  return Object.freeze({ bytes, byteCount: bytes.byteLength, rowCount: rows.length });
}

function serializeCells(cells: readonly string[]): string {
  return cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(';');
}

function assertValidRow(row: TimeEntryExportRow): void {
  const stoppedShape = row.status === 'stopped'
    && outputUtcPattern.test(row.stoppedAtUtc)
    && durationPattern.test(row.durationSeconds);
  const startedShape = row.status === 'started'
    && row.stoppedAtUtc === ''
    && row.durationSeconds === '';
  if (
    !isCanonicalTimeEntryExportUuid(row.organizationId)
    || !isCanonicalTimeEntryExportUuid(row.timeEntryId)
    || !isCanonicalTimeEntryExportUuid(row.employeeMembershipId)
    || !isCanonicalTimeEntryExportUuid(row.customerId)
    || !outputUtcPattern.test(row.startedAtUtc)
    || (!startedShape && !stoppedShape)
    || typeof row.organizationName !== 'string'
    || typeof row.employeeDisplayName !== 'string'
    || typeof row.customerDisplayName !== 'string'
  ) {
    throw new InvalidTimeEntryExportRowError();
  }
}

function assertValidRowV2(row: TimeEntryExportRowV2): void {
  const stoppedShape = row.status === 'stopped'
    && outputUtcPattern.test(row.stoppedAtUtc)
    && durationPattern.test(row.durationSeconds);
  const startedShape = row.status === 'started'
    && row.stoppedAtUtc === ''
    && row.durationSeconds === '';
  const provenanceShape = row.recordSource === 'recovered'
    ? row.startedVia === '' && row.stoppedVia === ''
    : (row.startedVia === 'nfc' || row.startedVia === 'manual')
      && (
        (row.status === 'started' && row.stoppedVia === '')
        || (
          row.status === 'stopped'
          && (row.stoppedVia === 'nfc' || row.stoppedVia === 'manual')
        )
      );
  if (
    !isCanonicalTimeEntryExportUuid(row.organizationId)
    || !isCanonicalTimeEntryExportUuid(row.timeEntryId)
    || !isCanonicalTimeEntryExportUuid(row.employeeMembershipId)
    || !isCanonicalTimeEntryExportUuid(row.targetId)
    || !outputUtcPattern.test(row.startedAtUtc)
    || (!stoppedShape && !startedShape)
    || !provenanceShape
    || !['canonical', 'recovered'].includes(row.recordSource)
    || !['customer', 'project', 'general_work'].includes(row.targetType)
    || typeof row.organizationName !== 'string'
    || typeof row.employeeDisplayName !== 'string'
    || typeof row.targetDisplayName !== 'string'
  ) {
    throw new InvalidTimeEntryExportRowError();
  }
}

function assertValidRowV3(row: TimeEntryExportRowV3): void {
  const stopped = row.stoppedAtLocal !== ''
    && row.stoppedAtUtc !== ''
    && row.stoppedVia !== '';
  const active = row.stoppedAtLocal === ''
    && row.stoppedAtUtc === ''
    && row.stoppedVia === '';
  if (
    !isCanonicalTimeEntryExportUuid(row.personIdentifier)
    || !isCanonicalTimeEntryExportUuid(row.timeEntryId)
    || !localDatePattern.test(row.localDate)
    || !localTimePattern.test(row.startedAtLocal)
    || (stopped && (
      !localTimePattern.test(row.stoppedAtLocal)
      || !outputUtcPattern.test(row.stoppedAtUtc)
    ))
    || (!stopped && !active)
    || !outputUtcPattern.test(row.startedAtUtc)
    || !wholeSecondsPattern.test(row.breakDurationSeconds)
    || !wholeSecondsPattern.test(row.effectiveWorkDurationSeconds)
    || !wholeSecondsPattern.test(row.revisionNumber)
    || !['customer', 'project', 'general_work'].includes(row.targetType)
    || !['nfc', 'manual'].includes(row.startedVia)
    || typeof row.employeeDisplayName !== 'string'
    || typeof row.targetDisplayName !== 'string'
    || row.targetDisplayName.length === 0
  ) {
    throw new InvalidTimeEntryExportRowError();
  }
}
