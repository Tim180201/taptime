import { useCaptureSnapshot, useCardOpening } from './CaptureConfirmation';
import { LegalLinks } from '../design/LegalLinks';
import { RestoreReviewNotice } from './RestoreReviewNotice';
import type { LockScreenCapability, LockScreenTapDiagnostic } from '../lockScreen/contracts';
import { ThemeSwitch } from '../design/ThemeSwitch';
import { AppUpdateButton } from '../design/AppUpdateButton';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, ScrollView, Switch, View } from 'react-native';
import type { ProductScanCapability } from '../scan/contracts';
import { AppBuildIdentity } from '../design/AppBuildIdentity';
import { ActionButton, AppText as Text, Card, Screen } from '../design/primitives';
import { useMobileTokens } from '../design/useMobileTheme';
import { canSendNow, indicatorTone, syncIndicator, transferTitle, type SyncIndicator } from '../navigation/presentation';
import { presentScanState } from './ScanScreen';

function tapTime(time: string | number) {
  return new Date(time).toLocaleString('de-DE',{timeZone:'Europe/Berlin',day:'2-digit',month:'2-digit',
    year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
}

const stampResults = {
  waiting: 'Wartet auf den Leser', started: 'Leser gestartet', setup: 'Karteneinrichtung läuft',
  busy: 'Erfassung läuft bereits', sign_in: 'Anmeldung erforderlich', discarded: 'Aufruf verworfen',
  unavailable: 'Leser nicht verfügbar',
};

function presentLockScreenTap(tap:LockScreenTapDiagnostic):string {
  const at = tapTime(tap.at);
  const app={active:'Vordergrund',inactive:'inaktiv',background:'Hintergrund'}[tap.appState];
  return `Letzter Sperrbildschirm-Tipp: ${at} · Aufruf angekommen: ${tap.performRan?'ja':'nein'} · App: ${app} · Geschützte Daten: ${tap.protectedDataAvailable?'verfügbar':'gesperrt'} · Ergebnis: ${tap.result}`;
}

export function SynchronizationScreen({ scan, indicator, signOut, lockScreen }: {
  readonly lockScreen?: LockScreenCapability;
  readonly scan: ProductScanCapability; readonly indicator?: SyncIndicator; readonly signOut?: () => Promise<void>;
}) {
  const mobileTokens = useMobileTokens();
  const lockScreenState=useSyncExternalStore(listener=>lockScreen?.subscribe(listener)??(()=>{}),()=>lockScreen?.getState()??null,()=>null);

  const state = useSyncExternalStore((listener) => scan.subscribe(listener), () => scan.getState(), () => scan.getState());
  const snapshot = useCaptureSnapshot(scan);
  const cards = useCardOpening(scan);
  const status = indicator ?? syncIndicator(state, null, snapshot);
  const flight = useRef(false);
  const [sending, setSending] = useState(false);
  useEffect(() => () => scan.presentation?.markRead(), [scan]);
  async function send() {
    if (flight.current || !canSendNow(scan.getState(), scan.presentation?.getState() ?? null)) return;
    flight.current = true;
    setSending(true);
    try { await scan.retry(); }
    finally { flight.current = false; setSending(false); }
  }
  const unreported=state.untransferred?.filter(entry=>!entry.reported) ?? [];
  const reported=state.untransferred?.filter(entry=>entry.reported) ?? [];
  const pendingCount = snapshot?.waiting ?? ('queueCount' in state ? state.queueCount
    : state.status==='ready' && state.outcome===null ? 0 : null);
  const blocked = state.updateRequired || state.transmissionPaused || state.status === 'protected_pending'
    || state.status === 'secure_storage_unavailable';
  return <Screen title="Übertragung"><ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
    <Text style={{ color: mobileTokens.color.textMuted, fontSize: 13 }}>
      Jeder Tap bleibt auf deinem Handy, bis seine externe Sicherung nachgewiesen ist.
    </Text>
    <Card><Text style={{ color: mobileTokens.color.textMuted, fontSize: 13 }}>Zustand</Text>
      <Text accessibilityLiveRegion="polite" style={{ fontSize: 15, fontWeight: '800',
        color: mobileTokens.color[indicatorTone(status)] }}>
        {transferTitle(state,status)}
      </Text>
      {state.transmissionPaused ? <Text>{presentScanState(state).message}</Text> : null}
      {unreported.length ? <Text>Der Beleg bleibt erhalten und sperrt den Kontowechsel. Prüfe „Meine Zeiten“. Fehlende Zeit im laufenden Monat kannst du über „Zeit hinzufügen“ ergänzen. Für frühere Monate wende dich an die Verwaltung.</Text> : !reported.length && !state.transmissionPaused && (state.status === 'protected_pending' || state.status === 'secure_storage_unavailable') ? <Text>{presentScanState(state).message}</Text> : null}
      {reported.length ? <Text>Wird von der Verwaltung geprüft. Der Originalbeleg bleibt auf dem Handy erhalten.</Text> : null}
      {state.transmissionPaused ? state.untransferred?.map(entry=><Text key={entry.workEventId}>{entry.displayName} · {new Date(entry.occurredAt).toLocaleTimeString('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit'})}</Text>) : null}
    </Card>
    <RestoreReviewNotice additional={state.additionalRestoreReviews} reviews={state.restoreReviews} />
    {state.updateRequired ? <AppUpdateButton /> : null}
    {snapshot?.changed ? <Card><Text>Der Server hat eine Erfassung anders bewertet. In „Meine Zeiten“ siehst du den aktuellen Stand.</Text></Card> : null}
    {snapshot?.archiveLate ? <Card><Text>Deine Zeiten sind beim Server. Die zusätzliche Sicherung dauert länger als üblich. Deine Belege bleiben so lange auf dem Handy.</Text></Card> : null}
    <Card><Text style={{ fontWeight: '800' }}>Wartet auf den Server</Text>
      <Text>{pendingCount === null ? 'Der aktuelle Stand ist noch nicht bekannt.'
        : pendingCount === 0 ? 'Keine offenen Übertragungen'
        : blocked ? `${pendingCount} ${pendingCount === 1 ? 'Erfassung wartet' : 'Erfassungen warten'}. Die Belege bleiben auf dem Handy.`
        : pendingCount === 1 ? '1 Erfassung wartet. Sie bleibt sicher auf dem Handy und wird automatisch gesendet.'
        : `${pendingCount} Erfassungen warten. Sie bleiben sicher auf dem Handy und werden automatisch gesendet.`}</Text>
      {!sending && canSendNow(state, snapshot) ? <ActionButton title="Jetzt senden" onPress={send}/>
        : snapshot?.online === false && !!pendingCount && !blocked
          ? <Text>Wird automatisch gesendet, sobald wieder Netz da ist.</Text> : null}
    </Card>
    <Text style={{ color: mobileTokens.color.textMuted, fontSize: 13 }}>
      Nichts löschen, nichts neu installieren. Wenn hier etwas hängt, hilft dir der Support.
    </Text>
    {signOut ? <Card><Text accessibilityRole="header" style={{fontWeight:'800'}}>Konto</Text><ActionButton title="Abmelden" tone="secondary" onPress={signOut} /><LegalLinks /></Card> : null}
    {lockScreenState?.notificationsDenied ? <Card><Text>{Platform.OS==='ios'
      ? 'Die laufende Zeit kann auf deinem Sperrbildschirm erscheinen. Erlaube dafür Live-Aktivitäten in den Einstellungen.'
      : 'Die laufende Zeit kann auf deinem Sperrbildschirm erscheinen. Erlaube dafür Benachrichtigungen in den Einstellungen.'}</Text><ActionButton title="Einstellungen öffnen" onPress={()=>lockScreen?.openSettings()}/></Card> : null}
    {lockScreenState?.lastTap ? <Text style={{color:mobileTokens.color.textMuted,fontSize:13}}>
      {presentLockScreenTap(lockScreenState.lastTap)}
    </Text> : null}
    {cards?.lastStamp ? <Text style={{color:mobileTokens.color.textMuted,fontSize:13}}>
      {`Letzter Tipp auf „Stempeln“: ${tapTime(cards.lastStamp.at)} · Aufruf angekommen: ja · Ergebnis: ${stampResults[cards.lastStamp.result]}`}
    </Text> : null}
    {cards && cards.enabled !== null ? <Card>
      <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
        <Text style={{flex:1,fontWeight:'700'}}>Beim Öffnen direkt scannen</Text>
        <Switch accessibilityLabel="Beim Öffnen direkt scannen" value={cards.enabled}
          onValueChange={enabled => void scan.cards?.setEnabled(enabled)} />
      </View>
      <Text style={{color:mobileTokens.color.textMuted,fontSize:13}}>{Platform.OS === 'ios'
        ? 'Wenn du „Erfassen“ öffnest, startet der Kartenleser einmal.'
        : 'Solange du „Erfassen“ siehst, kannst du die Karte direkt ans Handy halten.'}</Text>
      {cards.preferenceError ? <Text accessibilityRole="alert">Die Einstellung konnte nicht gespeichert werden.</Text> : null}
    </Card> : null}
    <ThemeSwitch />
    <AppBuildIdentity />
  </ScrollView></Screen>;
}
