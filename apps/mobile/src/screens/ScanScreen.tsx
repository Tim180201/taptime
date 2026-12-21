import { SECOND_TAP_MESSAGE } from '../nfc/SunLink';
import { presentOutcome, type ScanScreenPresentation } from '../scan/presentOutcome';
import {ProvisionalTimePanel,useOwnTimeDisplay} from './ProvisionalTimePanel';
import type {ManualOfflineCapturePort} from '../offline/OfflineCaptureCoordinator';
import { isRecoverableIdentityProtection } from '../navigation/offlineCaptureShell';
import { AppUpdateButton } from '../design/AppUpdateButton';
import { APP_NAME } from '../../../../shared/product';
import type { MobileOwnTimeQueryResponse } from '@taptime/mobile-work-contract';
import type { OfflineActiveCapture } from '../work/OfflineActiveCapture';
import { OfflineActiveTimeCard } from './OfflineActiveTimeCard';
import { ActiveTimeCard } from './ActiveTimeCard';
import { WorkRefreshNotice } from './WorkRefreshNotice';
import { useState, useSyncExternalStore } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ProductMembershipRole } from '../auth/contracts';
import { ActionButton, AppText as Text, Card } from '../design/primitives';
import { CaptureConfirmation, useCaptureSnapshot, useCardOpening } from './CaptureConfirmation';
import type { MobileWorkCapability } from '../work/contracts';
import { useThemedStyles } from '../design/useMobileTheme';
import type { MobileTokens } from '../design/tokens';
import {
  type ProductScanCapability,
  type ProductScanState,
} from '../scan/contracts';

interface ScanScreenProps {
  readonly offlineManual?:ManualOfflineCapturePort;
  readonly offline?:boolean;
  readonly offlineActive?:OfflineActiveCapture;
  readonly confirmedOwnTime?:MobileOwnTimeQueryResponse|null;
  readonly actor: ProductMembershipRole | 'offline';
  readonly scan: ProductScanCapability;
  readonly signOut: () => Promise<void>;
  readonly retryRecovery: () => Promise<void>;
  readonly embedded?: boolean;
  readonly onManualCapture?: () => void;
  readonly work?: MobileWorkCapability;
}

export function ScanScreen({ actor, scan, signOut, retryRecovery, embedded = false, work, onManualCapture, offline=false,offlineActive,confirmedOwnTime,offlineManual }: ScanScreenProps) {
  const styles = useThemedStyles(createStyles);

  const workState = useSyncExternalStore(listener=>work?.subscribe(listener)??(()=>{}),()=>work?.getState()??null,()=>work?.getState()??null);
  const ownDisplay=useOwnTimeDisplay(offlineManual);
  const state = useSyncExternalStore((listener) => scan.subscribe(listener),
    () => scan.getState(), () => scan.getState());
  const snapshot = useCaptureSnapshot(scan);
  const cards = useCardOpening(scan);
  const showProvisional = ownDisplay.known && (actor === 'offline' || ownDisplay.pending && !snapshot?.recognized);
  const ready = isScanReadyState(state) && !(workState?.status==='ready' && workState.submitting);
  const scanBusy = state.status === 'scanning' || !!snapshot?.recognized || !!cards?.processing;
  // Server outcomes belong only to the event-bound confirmation. Retained outcomes may be
  // published repeatedly by the scheduler, including after a later sign-in or foreground.
  const retained = state.status === 'server_decision' || state.status === 'server_review_pending'
    || 'outcome' in state && state.outcome && !localOutcomes.has(state.outcome.status);
  const readerFailed = cards?.readerUnavailable && ready && !state.transmissionPaused;
  const presentation: ScanScreenPresentation = readerFailed
    ? { title:'Kartenleser startet nicht', message:'Prüfe, ob NFC eingeschaltet ist. Die App versucht es weiter.', tone:'warning' }
    : cards?.processing
    ? {title:cards.notice === 'second_tap' ? 'Karte erneut anhalten' : 'Karte wird erkannt',message:'',tone:'neutral'}
    : presentScanState(retained && snapshot && !state.transmissionPaused
      ? {status:'ready',outcome:null} : state, Platform.OS, cards?.enabled === true);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [beforeHeight, setBeforeHeight] = useState(0);
  const [copyHeight, setCopyHeight] = useState(0);
  const [afterHeight, setAfterHeight] = useState(0);
  const hasAfter = !!(state.updateRequired || state.untransferred?.length || onManualCapture || !embedded
    || state.status === 'scanning' || isRecoverableIdentityProtection(state));
  // Measure text and controls independently of the ring. More text can exceed this
  // budget: the minimum keeps the scan target usable and ScrollView retains it all.
  const ringSize = viewport.height === 0 ? 300 : Math.min(300, viewport.width,
    Math.max(112, viewport.height - beforeHeight - copyHeight - (hasAfter ? afterHeight : 0)
      - styles.content.paddingBottom - styles.scene.gap - styles.content.gap * (1 + Number(hasAfter))));
  return <SafeAreaView edges={embedded ? [] : ['top', 'bottom', 'left', 'right']} style={[styles.container, embedded && styles.embeddedContainer]}>
    {embedded ? null : <View style={styles.header}><Text style={styles.brand}>{APP_NAME}</Text>
      <Text style={styles.role}>{presentActor(actor)}</Text></View>}
    <ScrollView style={styles.scroller} contentContainerStyle={styles.content} testID="scan-scroll"
      onLayout={({ nativeEvent: { layout } }) => setViewport(previous => previous.width === layout.width && previous.height === layout.height
        ? previous : { width: layout.width, height: layout.height })}>
      <View style={[styles.group, styles.activeSlot]} testID="scan-before" onLayout={({ nativeEvent: { layout } }) => setBeforeHeight(layout.height)}>
      {cards?.notice ? <Text accessibilityLiveRegion="polite">{cardNotices[cards.notice]}</Text> : null}
      {state.nativeNfcRetryRequired ? <Text accessibilityLiveRegion="polite">Karte nicht erfasst. Bitte tippe die Karte noch einmal an.</Text> : null}
      {offlineManual&&offlineActive&&showProvisional?<ProvisionalTimePanel compact manual={offlineManual} capture={offlineActive} disabled={scanBusy||!!state.updateRequired||!!state.transmissionPaused}/>:null}
      {!offlineManual?.getOwnTimeDisplay && !showProvisional && offline && actor === 'offline' && offlineActive && confirmedOwnTime ? <OfflineActiveTimeCard compact capture={offlineActive} value={confirmedOwnTime} disabledReason={scanBusy?'Der Scan läuft. Beende ihn oder brich ihn ab.':state.updateRequired?'Bitte App aktualisieren':state.transmissionPaused?'Die Übertragung ist angehalten. Öffne „Übertragung“.':'Deine letzte Erfassung wartet noch auf Bestätigung.'} disabled={scanBusy || !!state.transmissionPaused || !!state.updateRequired || ('queueCount' in state && state.queueCount>0)}/> : null}
      {!showProvisional && (!offline || actor !== 'offline') && work && workState?.status==='ready' && workState.ownTime.activeRecord ? <ActiveTimeCard compact record={workState.ownTime.activeRecord}
        disabled={!!workState.captureBlockedReason || !!snapshot?.waiting || scanBusy || workState.submitting || !!workState.capturePending || !!state.transmissionPaused || !!state.updateRequired}
        disabledReason={workState.captureBlockedReason??(scanBusy?'Der Scan läuft. Beende ihn oder brich ihn ab.':state.updateRequired?'Bitte App aktualisieren':state.transmissionPaused?'Die Übertragung ist angehalten. Öffne „Übertragung“.':workState.capturePending || snapshot?.waiting?'Deine letzte Erfassung wartet noch auf Bestätigung.':undefined)}
        onStop={()=>void work.stopActiveTime()} onBreak={()=>void work.triggerBreak()}/> : null}
      {workState?.status==='ready' && workState.outcome==='rejected'
        ? <Text accessibilityRole="alert">Die Erfassung war nicht möglich. Prüfe „Übertragung“.</Text>
        : workState?.status==='ready' && workState.feedback && !workState.outcome ? <Text>{workState.feedback}</Text> : null}
      {work && workState?.status==='ready' ? <WorkRefreshNotice message={workState.refreshError} onRetry={()=>work.refresh()}/> : null}
      </View>
      <View style={styles.scene} testID="scan-status">
        <CaptureConfirmation snapshot={snapshot} resting={presentation} scan={scan}
          announceResting={readerFailed}
          handsFree={Platform.OS === 'android' && cards?.enabled === true}
          disabled={!ready || !!cards?.processing || !!readerFailed} size={ringSize} measure={setCopyHeight}/>
      </View>
      {hasAfter ? <View style={styles.group} testID="scan-after" onLayout={({ nativeEvent: { layout } }) => setAfterHeight(layout.height)}>
        {isRecoverableIdentityProtection(state) ? <>
          <ActionButton title="Erneut versuchen" onPress={retryRecovery} testID="retry-secure-storage-button" />
          <Text style={styles.diagnosticCode}>Code P01</Text>
        </> : null}
        {state.status === 'scanning' ? <ActionButton title="Scan abbrechen" tone="quiet"
          onPress={() => scan.cancel()} testID="cancel-scan-button" /> : null}
      {state.updateRequired ? <Card><Text accessibilityRole="alert">Bitte App aktualisieren</Text><Text>Deine Erfassungen bleiben auf dem Handy gespeichert. Die Übertragung wartet auf die neue App.</Text><AppUpdateButton /></Card> : null}
      {state.untransferred?.length ? <Card>
        {state.untransferred.map(entry => <View key={entry.workEventId}>
          <Text accessibilityRole="alert">{entry.reported ? '1 Erfassung · Wird von der Verwaltung geprüft' : '1 Erfassung konnte nicht übertragen werden'} · {entry.displayName} · {new Date(entry.occurredAt).toLocaleTimeString('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit'})}</Text>
          <Text>{entry.reported ? 'Der Originalbeleg bleibt auf dem Handy erhalten.' : 'Siehe „Meine Zeiten“. Der Beleg bleibt erhalten und sperrt den Kontowechsel.'}</Text>
        </View>)}
      </Card> : null}
      {onManualCapture && state.status !== 'scanning' ? <ActionButton title="Manuell erfassen" tone="secondary"
      accessibilityLabel="Manuell erfassen" accessibilityHint="Arbeitsziel oder Pause auswählen. Start, Pause, Fortsetzen und Stopp von Hand erfassen."
      disabled={workState?.status==='ready' && workState.submitting} onPress={onManualCapture} /> : null}
      {onManualCapture ? <Text style={styles.manualHint}>Vergessene Zeiten unter „Meine Zeiten“.</Text> : null}
      {embedded ? null : <ActionButton title="Abmelden" tone="quiet" onPress={signOut} />}
      </View> : null}
    </ScrollView>
  </SafeAreaView>;
}

export function presentActor(actor: ProductMembershipRole | 'offline'): string {
  return actor === 'administrator' ? 'Administrator' : actor === 'standortleitung' ? 'Standortleitung'
    : actor === 'offline' ? 'Offline-Erfassung' : 'Mitarbeiter';
}

export function shouldAnimateScanIndicator(state: ProductScanState, reducedMotion: boolean): boolean {
  if (reducedMotion) return false;
  if (state.transmissionPaused) return false;
  return state.status === 'scanning' || (state.status === 'ready' && state.outcome === null)
    || (state.status === 'offline_ready' && state.outcome === null);
}

const localOutcomes = new Set(['cancelled','timed_out','unreadable','nfc_unavailable','tag_not_assigned',
  'scan_context_unavailable','session_rejected','queue_full']);

const cardNotices = {
  full:'Nicht erfasst. Der Speicher für Kartenmitteilungen ist voll. Scanne die Karte direkt in der App.',
  sign_in:'Melde dich an und halte die Karte dann noch einmal an dein iPhone.',
  duplicate:'Diese Erfassung wurde auf dem iPhone gespeichert.',
  unknown:'Erfassung unklar. Prüfe „Meine Zeiten“ und „Übertragung“, bevor du erneut stempelst.',
  not_saved:'Nicht erfasst. Halte die Karte noch einmal an dein iPhone.',
  second_tap:SECOND_TAP_MESSAGE,
  unassigned:'Karte nicht zugeordnet. Wende dich an deine Verwaltung.',
  unavailable:'Die Karte konnte nicht erkannt werden. Bitte halte sie erneut an dein iPhone.',
};

export function presentScanState(state: ProductScanState, platform = 'android', directScan = false): ScanScreenPresentation {
  if (isRecoverableIdentityProtection(state)) return {
    title: 'Sicherer Speicher gerade nicht lesbar',
    message: 'Neue Scans sind gesperrt, bis der Speicher wieder lesbar ist. Deine Erfassungen bleiben erhalten.',
    tone: 'warning',
  };
  if ((state.status === 'ready' || state.status === 'offline_ready') && state.outcome && localOutcomes.has(state.outcome.status)) {
    return presentOutcome(state.outcome.status);
  }
  if(state.transmissionPaused) {
    if (state.transmissionRetryAvailable) return {
      title:'Übertragung angehalten',
      message:'Öffne „Übertragung“ für Einzelheiten.',
      tone:'warning',
    };
    const count=state.untransferred?.length || 1;
    return {title:'Übertragung angehalten',message:`${count} ${count===1?'Erfassung konnte':'Erfassungen konnten'} nicht übertragen werden. Bitte wende dich an deine Verwaltung.`,tone:'warning'};
  }
  switch (state.status) {
    case 'archive_signout_pending':
      return {title:'Abmelden',message:'Deine Erfassungen werden noch gesichert. Abmelden ist gleich möglich.',tone:'neutral'};
    case 'inactive':
    case 'checking':
      return {
        title: 'NFC wird geprüft',
        message: 'Die Scan-Funktion wird sicher vorbereitet.',
        tone: 'neutral',
      };
    case 'not_supported':
      return {
        title: 'NFC nicht unterstützt',
        message: platform === 'ios' ? 'Dieses iPhone unterstützt das Lesen unserer Karten nicht.'
          : 'NFC-Scans sind in dieser App-Version nur auf unterstützten Android-Geräten möglich.',
        tone: 'warning',
      };
    case 'disabled':
      return {
        title: 'NFC ist ausgeschaltet',
        message: 'Aktiviere NFC in den Android-Einstellungen und öffne die App anschließend erneut.',
        tone: 'warning',
      };
    case 'unavailable':
      return {
        title: 'NFC nicht verfügbar',
        message: 'Die Scan-Funktion konnte nicht sicher vorbereitet werden.',
        tone: 'error',
      };
    case 'scanning':
    case 'saved_locally':
    case 'synchronizing':
    case 'offline_ready':
    case 'ready':
      if ('outcome' in state && state.outcome) return presentOutcome(state.outcome.status);
      return {
        title: platform === 'ios' ? 'Karte scannen' : 'Karte antippen',
        message: platform === 'ios' ? 'Tippe auf den Kreis und halte dein iPhone an die Karte.'
          : directScan ? 'Halte dein Handy an die Karte.' : 'Tippe auf den Kreis und halte dein Handy an die Karte.',
        tone: 'neutral',
      };
    case 'server_review_pending':
      return presentOutcome('server_review_pending');
    case 'server_decision':
      return presentOutcome(state.outcome.status);
    case 'secure_storage_unavailable':
      return {
        title: 'Sicherer Speicher nicht verfügbar',
        message: 'Neue Scans sind gesperrt. Lösche weder die App noch ihre Daten. Bleibt die Meldung bestehen, wende dich an den Support.',
        tone: 'error',
      };
    case 'protected_pending':
      if (state.reason === 'quarantine') return {
        title: 'Nicht übertragene Erfassung geschützt',
        message: 'Ein Beleg konnte nicht übertragen werden und bleibt auf dem Handy erhalten. Er sperrt den Kontowechsel. Melde dich mit dem bisherigen Konto an und prüfe „Meine Zeiten“.',
        tone: 'warning',
      };
      if (state.reason === 'local_evidence_protected') return {
        title: 'Lokaler Speicher geschützt',
        message: 'Die Vorgänge im lokalen Speicher können gerade nicht sicher gelesen oder verarbeitet werden. Lösche weder die App noch ihre Daten und wende dich an den Support.',
        tone: 'warning',
      };
      return state.reason === 'legacy_membership_unknown'
        ? {
            title: 'Älterer Vorgang geschützt',
            message: 'Diese Erfassung kann keinem Konto zugeordnet werden. Lösche weder die App noch ihre Daten und wende dich an den Support.',
            tone: 'warning',
          }
        : {
            title: 'Vorgänge eines anderen Kontos offen',
            message: 'Auf diesem Gerät warten noch Vorgänge eines anderen Kontos auf den Server. Melde dich mit diesem Konto an, damit sie übertragen werden; danach kannst du wechseln.',
            tone: 'warning',
          };
    default:
      return state satisfies never;
  }
}

function isScanReadyState(state: ProductScanState): boolean {
  return state.status === 'ready'
    || state.status === 'offline_ready'
    || state.status === 'saved_locally'
    || state.status === 'server_review_pending'
    || state.status === 'server_decision';
}

const createStyles = (mobileTokens: MobileTokens) => StyleSheet.create({
  container: { flex: 1, paddingTop: 16, paddingHorizontal: 20, backgroundColor: mobileTokens.color.ground },
  embeddedContainer: { paddingTop: 0 },
  scroller: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 12, gap: 12 },
  group: { gap: 8 },
  scene: { flexGrow: 1, flexShrink: 0, alignItems: 'center', justifyContent: 'center', gap: 8 },
  activeSlot: { minHeight: 112, justifyContent: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  brand: { fontSize: 22, lineHeight: 28, fontWeight: '800' },
  role: { fontSize: 13, color: mobileTokens.color.textMuted },
  diagnosticCode: { fontSize: 12, color: mobileTokens.color.textMuted },
  manualHint: { fontSize: 13, lineHeight: 20, color: mobileTokens.color.textMuted, textAlign: 'center' },
});
