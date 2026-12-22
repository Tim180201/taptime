import type { CaptureSnapshot } from '../screens/tapMoment';
import type { ProductSessionContext } from '../auth/contracts';
import type { ProductScanState } from '../scan/contracts';

export type ProductDestination = 'capture' | 'manual' | 'times' | 'customers' | 'employees' | 'setup';
export const destinationLabels: Record<ProductDestination, string> = {
  customers: 'Kunden', capture: 'Erfassen', manual: 'Manuell', times: 'Meine Zeiten', employees: 'Mitarbeiter', setup: 'Karten',
};
export function productDestinations(session: Pick<ProductSessionContext, 'role' | 'nfcSetupAvailable' | 'managementScope'>): readonly ProductDestination[] {
  const destinations: ProductDestination[] = ['capture', 'times', 'customers'];
  if (session.managementScope != null) destinations.push('employees');
  if (session.nfcSetupAvailable === true) destinations.push('setup');
  return destinations;
}

export interface SyncIndicator {
  readonly kind: 'confirmed' | 'pending' | 'checking' | 'protected' | 'review' | 'late' | 'archive' | 'changed';
  readonly count: number | null;
  readonly label: string;
}
export function syncIndicator(state: ProductScanState, lastCount: number | null = null, snapshot?: CaptureSnapshot | null): SyncIndicator {
  if(state.transmissionPaused)return {kind:'protected',count:state.untransferred?.length??null,label:'Übertragung: Übertragung angehalten'};
  if (state.updateRequired) return {kind:'protected',count:null,label:'Übertragung: Bitte App aktualisieren'};
  if (state.untransferred?.length) {
    const unresolved=state.untransferred.filter(entry=>!entry.reported).length;
    const count = state.untransferred.length;
    return unresolved ? {kind:'protected',count:unresolved,
      label:`Übertragung: ${unresolved} ${unresolved === 1 ? 'Erfassung' : 'Erfassungen'} nicht übertragen`}
      : {kind:'review',count,label:`Übertragung: ${count} ${count === 1 ? 'Erfassung · Wird' : 'Erfassungen · Werden'} von der Verwaltung geprüft`};
  }
  if (state.status === 'protected_pending' || state.status === 'secure_storage_unavailable') {
    return { kind: 'protected', count: null, label: 'Übertragung: Vorgänge geschützt' };
  }
  if (state.status === 'server_review_pending' || snapshot?.review || state.restoreReviews?.length
    || state.additionalRestoreReviews || 'outcome' in state && (state.outcome?.status === 'escalation_required'
      || state.outcome?.status === 'server_review_pending' || state.outcome?.status === 'target_not_assigned' || state.outcome?.status === 'work_location_unavailable')) {
    return { kind: 'review', count: null, label: 'Übertragung: Wird von der Verwaltung geprüft' };
  }
  if (snapshot?.changed) return {kind:'changed',count:null,label:'Übertragung: Der Server hat anders entschieden'};
  if (snapshot?.archiveLate) return {kind:'archive',count:null,label:'Übertragung: Die zusätzliche Sicherung dauert länger'};
  const count = snapshot?.waiting ?? ('queueCount' in state ? state.queueCount
    : state.status === 'ready' && state.outcome === null ? 0 : lastCount);
  if (count !== null && count > 0) {
    return { kind: snapshot?.queueLate ? 'late' : 'pending', count,
      label: `Übertragung: ${count} ${count === 1 ? 'Vorgang wartet' : 'Vorgänge warten'}` };
  }
  if (state.status === 'checking' || state.status === 'inactive' || count === null) {
    return { kind: 'checking', count: null, label: 'Übertragung: Status noch nicht bestätigt' };
  }
  return { kind: 'confirmed', count: 0, label: 'Übertragung: alles bestätigt' };
}

export function transferTitle(state: ProductScanState, status: SyncIndicator): string {
  if (state.transmissionPaused) return 'Übertragung angehalten';
  if (state.updateRequired) return 'Bitte App aktualisieren';
  const unresolved = state.untransferred?.filter(entry => !entry.reported).length;
  if (unresolved) return unresolved === 1 ? '1 Erfassung konnte nicht übertragen werden'
    : `${unresolved} Erfassungen konnten nicht übertragen werden`;
  if (state.untransferred?.length) return status.label.replace('Übertragung: ', '');
  if (state.restoreReviews?.length) return 'Wird nach Wiederherstellung geprüft';
  switch (status.kind) {
    case 'confirmed': return 'Alles bestätigt';
    case 'pending':
    case 'late': return 'Erfassungen warten';
    case 'archive': return 'Zusätzliche Sicherung ausstehend';
    case 'changed': return 'Der Server hat anders entschieden';
    case 'protected': return 'Vorgänge geschützt';
    case 'review': return 'Wird von der Verwaltung geprüft';
    case 'checking': return 'Noch nicht bestätigt';
  }
}

export function indicatorTone(status: SyncIndicator): 'success' | 'textMuted' | 'notice' {
  return status.kind === 'confirmed' ? 'success'
    : status.kind === 'checking' || status.kind === 'pending' ? 'textMuted' : 'notice';
}

export function canSendNow(state: ProductScanState, view: CaptureSnapshot | null) {
  return !!view && (view.waiting ?? 0) > 0 && view.online === true && view.canSend
    && !state.updateRequired && !view.archiveLate
    && state.status !== 'synchronizing' && state.status !== 'protected_pending'
    && state.status !== 'secure_storage_unavailable' && state.status !== 'archive_signout_pending'
    && state.status !== 'inactive' && state.status !== 'checking'
    && (!state.transmissionPaused || !!state.transmissionRetryAvailable);
}
