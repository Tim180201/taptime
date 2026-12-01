import { RestoreReviewNotice } from './RestoreReviewNotice';
import {ProvisionalTimePanel,useOwnTimeDisplay} from './ProvisionalTimePanel';
import type {OfflineActiveCapture} from '../work/OfflineActiveCapture';
import type {ManualOfflineCapturePort} from '../offline/OfflineCaptureCoordinator';
import { useEffect, useSyncExternalStore } from 'react';
import type { MobileWorkCapability } from '../work/contracts';
import type { ProductScanCapability } from '../scan/contracts';
import { ActionButton, AppText as Text, Card, Screen } from '../design/primitives';
import { TimeCalendar } from './TimeCalendar';
import { WorkRefreshNotice } from './WorkRefreshNotice';
export { formatOwnTimeTimestamp, resolveDisplayTimeZone, ownTimeLoadStatus } from './TimeCalendar';
export function OwnTimeScreen({ work, scan,offlineManual,offlineActive }: { readonly work: MobileWorkCapability; readonly scan?:ProductScanCapability;readonly offlineManual?:ManualOfflineCapturePort;readonly offlineActive?:OfflineActiveCapture }) {
  const ownDisplay=useOwnTimeDisplay(offlineManual);
  const provisional=offlineManual&&offlineActive&&(ownDisplay.pending||ownDisplay.notice)?<ProvisionalTimePanel history manual={offlineManual} capture={offlineActive}/>:null;
  const scanState = useSyncExternalStore(listener => scan?.subscribe(listener) ?? (()=>{}), () => scan?.getState() ?? null, () => scan?.getState() ?? null);
  const state = useSyncExternalStore((listener) => work.subscribe(listener), () => work.getState(), () => work.getState());
  useEffect(() => {
    // Reuse the current complete frame; mutations invalidate it in the runtime.
    const current = work.getState();
    if (current.status === 'loading' || current.status === 'ready'
      && (current.submitting || current.outcome === 'pending')) return;
    void (work.ensureOwnTime?.() ?? work.refresh());
  }, [work]);
  useEffect(() => {
    if (state.status === 'ready' && state.ownTime.nextCursor !== null && !state.loadingMore) void work.loadMoreOwnTime();
  }, [state, work]);
  const untransferred=scanState?.untransferred?.length ? <Card>
    {scanState.untransferred.map(entry => <Text key={entry.workEventId}>{entry.displayName} · {new Date(entry.occurredAt).toLocaleString('de-DE',{timeZone:'Europe/Berlin'})} · {entry.reported ? 'Wird von der Verwaltung geprüft' : 'nicht übertragen'}</Text>)}
    <Text>Prüfe die gespeicherten Zeiten. Fehlende Zeit im laufenden Monat kannst du über „Zeit hinzufügen“ ergänzen. Für frühere Monate wende dich an die Verwaltung. Der Originalbeleg bleibt erhalten. Nicht gemeldete Belege sperren den Kontowechsel.</Text>
  </Card> : null;
  if (state.status !== 'ready') return <Screen title="Meine Zeiten"><RestoreReviewNotice additional={scanState?.additionalRestoreReviews} reviews={scanState?.restoreReviews}/>{provisional}{untransferred}<Card>
    <Text accessibilityRole={state.status === 'unavailable' ? 'alert' : undefined}>
      {state.status === 'unavailable' ? state.message : 'Arbeitszeiten werden geladen …'}</Text>
    <ActionButton title="Aktualisieren" onPress={() => work.refresh()} />
  </Card></Screen>;
  return <Screen title="Meine Zeiten"><RestoreReviewNotice additional={scanState?.additionalRestoreReviews} reviews={scanState?.restoreReviews}/>{provisional}{untransferred}
    <WorkRefreshNotice message={state.refreshError} onRetry={()=>work.refresh()}/>
    {ownDisplay.pending?<Text>Bestätigter Kalenderstand · noch ohne die offline gespeicherten Erfassungen</Text>:null}
    <TimeCalendar value={state.ownTime} onRefresh={()=>work.refresh()} /></Screen>;
}
