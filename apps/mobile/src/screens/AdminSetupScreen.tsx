import { alreadyConfiguredMessage, holdAgain, proofMessage } from '../administration/SunCardSetup';
import {DestructiveDialog} from '../design/DestructiveDialog';
import {useSearchPages} from '../search/useSearchPages';
import {SearchField,SearchStatus} from '../search/SearchControls';
import {nfcTagRemovalMessage,NFC_TAG_REMOVAL_EXPLANATION} from '@taptime/mobile-work-contract';
import { APP_NAME } from '../../../../shared/product';
import {SubviewBack, useSubviewBack} from '../navigation/SubviewBack';
import { useRequiredForm, RequiredField, RequiredTextField } from '../design/RequiredField';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { RefreshControl, Platform, ScrollView, StyleSheet, View } from 'react-native';
import type { AdminSetupCapability, AdminSetupState } from '../administration/contracts';
import { ActionButton, AppText as Text, TouchTarget, Card, Screen } from '../design/primitives';
import { LineIcon } from '../design/LineIcon';
import { useMobileTokens, useThemedStyles } from '../design/useMobileTheme';
import type { MobileTokens } from '../design/tokens';

export function AdminSetupScreen({ administration, setSetupVisible }: {
  readonly administration: AdminSetupCapability;
  readonly setSetupVisible?: (visible: boolean) => void;
}) {
  const [removalY,setRemovalY]=useState<number>();
  const mobileTokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);

  const state = useSyncExternalStore((listener) => administration.subscribe(listener),
    () => administration.getState(), () => administration.getState());
  useEffect(()=>()=>{const current=administration.getState();if(current.status==='capturing'||current.status==='writing')void administration.cancel();},[administration]);
  const [removal,setRemoval]=useState<{id:string;assignmentId:string;name:string}|null>(null);
  const [removing,setRemoving]=useState(false);
  const removalPending=useRef(false);
  const [removalMessage,setRemovalMessage]=useState<string|null>(null);
  const confirmRemoval=async()=>{
    if(!removal||removalPending.current)return;
    removalPending.current=true;setRemoving(true);
    try{
      const result=await administration.removeTag?.(removal.id,removal.assignmentId)??{status:'unavailable' as const};
      setRemovalMessage(nfcTagRemovalMessage(result));
      if(result.status!=='unavailable')setRemoval(null);
      if(result.status==='succeeded')void tags.pager.refresh();
    }catch{setRemovalMessage(nfcTagRemovalMessage({status:'unavailable'}));}finally{removalPending.current=false;setRemoving(false);}
  };
  const form = useRequiredForm();
  const [loadedAt,setLoadedAt]=useState<number|null>(null);
  const [assigning, setAssigning] = useState(state.pendingTag !== undefined);
  useLayoutEffect(() => {
    if (!assigning) return;
    setSetupVisible?.(true);
    return () => setSetupVisible?.(false);
  }, [assigning, setSetupVisible]);
  const [customerId, setCustomerId] = useState(state.pendingTag?.customerId ?? '');
  const [tagName, setTagName] = useState(state.pendingTag?.displayName ?? '');
  const [nameEdited, setNameEdited] = useState(false);
  const [pauseTag, setPauseTag] = useState(state.pendingTag?.customerId === null);
  const readable='projection' in state;
  const tags=useSearchPages((search,cursor)=>administration.querySearch?.('setup_tags',{kind:'nfc_tags',search,cursor})??Promise.resolve({status:'unavailable'} as const),value=>value.nfcTags,tag=>tag.id,[administration,readable],readable&&!assigning);
  const customers=useSearchPages((search,cursor)=>administration.querySearch?.('setup_customers',{kind:'customers',search,cursor})??Promise.resolve({status:'unavailable'} as const),value=>value.customers,customer=>customer.id,[administration,readable],readable&&assigning);
  useEffect(()=>{if(!state.pendingTag&&customers.state.status==='ready'&&!customers.state.busy&&!customers.state.failed&&customerId&&!customers.state.items.some(customer=>customer.id===customerId))setCustomerId('');},[customers.state,customerId,state.pendingTag]);
  useEffect(()=>{if(tags.state.status==='ready'&&!tags.state.failed)setLoadedAt(Date.now());},[tags.state.value]);
  const pending = state.pendingTag !== undefined;
  const receipt=state.status==='ready'?state.outcome:null;
  const refreshedReceipt=useRef<typeof receipt>(null);
  useEffect(()=>{
    if(!assigning&&receipt?.status==='tag_provisioned'&&refreshedReceipt.current!==receipt){
      refreshedReceipt.current=receipt;
      void tags.pager.refresh();
    }
  },[assigning,receipt,tags.pager]);
  useEffect(() => {
    if (state.pendingTag) {
      setAssigning(true); setCustomerId(state.pendingTag.customerId ?? '');
      setPauseTag(state.pendingTag.customerId === null); setTagName(state.pendingTag.displayName);
    }
  }, [state.pendingTag?.customerId, state.pendingTag?.displayName]);
  useEffect(() => {
    if (receipt?.status === 'tag_provisioned') {
      setAssigning(false); setCustomerId(''); setTagName(''); setNameEdited(false); setPauseTag(false);
    }
  }, [receipt]);
  const scanning=state.status==='capturing'||state.status==='writing';
  const locked=state.status==='submitting'||state.status==='creating_customer';
  const goBack=()=>{if(locked)return;if(scanning){void administration.cancel();return;}setAssigning(false);};
  useSubviewBack(removal?()=>{if(!removing)setRemoval(null);}:scanning||locked?goBack:null,3);
  if (state.status === 'loading') return <Message title="Karten werden geladen …" />;
  if (state.status === 'inactive') return <Screen title="Karten"><Card>
    <Text accessibilityRole="alert">Karten konnten nicht geladen werden.</Text>
    <ActionButton title="Erneut versuchen" onPress={()=>administration.refresh()}/>
  </Card></Screen>;
  if (state.status === 'not_authorized') return <Message title="Du hast keine Berechtigung zum Zuordnen von Karten." />;
  const projection = state.projection;
  const activeCustomers = customers.state.items.filter(customer => customer.active);
  const names = new Map<string, number>();
  const suffixes = new Map<string, number>();
  for (const customer of activeCustomers) {
    const suffix = customer.id.slice(-6);
    names.set(customer.displayName, (names.get(customer.displayName) ?? 0) + 1);
    suffixes.set(suffix, (suffixes.get(suffix) ?? 0) + 1);
  }
  // The server sorts by name, so only the last loaded name can have a namesake on the next page.
  const lastName = customers.state.nextCursor ? customers.state.items.at(-1)?.displayName : undefined;
  function customerLabel({ id, displayName }: typeof activeCustomers[number]) {
    if (displayName !== lastName && names.get(displayName) === 1) return displayName;
    const suffix = id.slice(-6);
    return displayName + ' · Kennung ' + (suffixes.get(suffix) === 1 ? suffix : id);
  }
  const busy = removing || state.status === 'creating_customer' || state.status === 'capturing' || state.status === 'writing' || state.status === 'submitting';
  const presentation = presentAdminSetupState(state, Platform.OS);
  const capture = () => {
    if (busy) return;
    if (!form.validate()) return;

    if(!pauseTag&&!pending&&(customers.state.busy||customers.state.failed))return;
    setRemovalMessage(null);
    if (pauseTag) void administration.provisionBreak(tagName);
    else void administration.provision(customerId, tagName);
  };
  return <Screen title="Karten"><ScrollView refreshControl={<RefreshControl refreshing={tags.state.busy} enabled={!assigning&&!busy} onRefresh={()=>{if(!assigning&&!busy)void tags.pager.refresh();}}/>} contentContainerStyle={styles.container}>
    {assigning ? <>
      <SubviewBack label="Karten" disabled={locked} onBack={goBack}/>
      <Text accessibilityRole="header" style={styles.title}>NFC-Karte einrichten</Text>
      <Text style={styles.muted}>Wähle ein Arbeitsziel und gib der Karte einen Namen. Tippe dann auf den Kreis und halte dein Handy an die Karte, bis sie zugeordnet ist. Vor dem Ersetzen fremder Daten fragt die App nach. Karten mit eingerichtetem Echtheitsnachweis behalten ihren Inhalt.</Text>
      <RequiredField form={form} error={!pauseTag && !customerId ? "Bitte einen Kunden oder Pause wählen." : null}><Text style={styles.label}>Arbeitsziel</Text>
      <SearchField value={customers.input} onChange={customers.setSearch} disabled={busy||pending}/><SearchStatus state={customers.state} onRetry={customers.pager.retry} onClear={()=>customers.setSearch('')}/><View accessibilityRole="list">{activeCustomers.map((customer) => <ActionButton
        key={customer.id} title={customerLabel(customer)} tone={!pauseTag && customerId === customer.id ? 'primary' : 'secondary'}
        accessibilityState={{ selected: !pauseTag && customerId === customer.id }} disabled={busy || pending}
        onPress={() => { setCustomerId(customer.id); setPauseTag(false); if (!nameEdited) setTagName(Array.from(customer.displayName.trim()).slice(0,80).join('')); }} />)}
      </View>{customers.state.nextCursor || names.size < activeCustomers.length ? <Text style={styles.muted}>Vergleiche die letzten Zeichen der Kennung unter „Kunden“.</Text> : null}
      {customers.state.nextCursor?<ActionButton title="Weitere laden" disabled={customers.state.busy||busy} onPress={()=>customers.pager.loadMore()}/>:null}
      {activeCustomers.length === 0 && !customers.state.search
        ? <Text>Lege deinen ersten Kunden im Reiter „Kunden“ an. Danach kannst du seine Karte einrichten.</Text> : null}
      <ActionButton title="Pause" tone={pauseTag ? 'primary' : 'quiet'} disabled={busy || pending}
        accessibilityState={{ selected: pauseTag }} onPress={() => {setPauseTag(true); if (!nameEdited) setTagName('Pause');}} /></RequiredField>
      <Text style={styles.label}>Bezeichnung</Text>
      <RequiredTextField form={form} error={!tagName.trim() ? "Bitte Bezeichnung eingeben." : null} value={tagName} onChangeText={value => {setTagName(value); setNameEdited(true);}} maxLength={80} editable={!busy && !pending}
        placeholder="z. B. Eingang Werkstatt" accessibilityLabel="Bezeichnung der Karte" />
      <TouchTarget accessibilityRole="button" accessibilityLabel={pending ? "Zuordnung erneut versuchen" : "Karte einrichten"} disabled={busy}
        accessibilityState={{ disabled: busy }} onPress={capture} style={styles.capture}>
        <LineIcon name="capture" size={48} color={mobileTokens.color.accent} />
        <Text style={{ fontWeight: '800', textAlign: 'center' }}>{state.status === 'creating_customer' ? 'Kunde wird angelegt …' : state.status === 'capturing' && state.retap ? holdAgain : busy ? 'Karte wird eingerichtet … nicht wegnehmen.' : pending ? 'Zuordnung erneut versuchen' : 'Karte einrichten'}</Text>
      </TouchTarget>
      <ActionButton title="Abbrechen" tone="quiet" disabled={locked} onPress={goBack} />
    </> : <>
      <Text style={styles.muted}>{projection.organization.name}</Text>
      <Text style={styles.muted}>Jede NFC-Karte gehört zu einem Arbeitsziel. Start und Stopp erkennt {APP_NAME} selbst.</Text>
      {loadedAt!==null?<Text style={styles.muted}>Stand {new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit'}).format(loadedAt)}</Text>:null}
      <ActionButton title="Karte einrichten" tone="cta" disabled={busy} onPress={() => {form.reset();setAssigning(true);}} />
      <ActionButton title="Karte prüfen" disabled={busy} onPress={()=>void administration.inspectTag?.()}/>
      {busy?<ActionButton title="Scan abbrechen" tone="quiet" onPress={()=>void administration.cancel()}/>:null}
    </>}
    {state.status==='ready'&&state.outcome?.status==='tag_checked'&&state.outcome.nfcTagId!==null&&state.outcome.activeAssignmentId!==null?
      <ActionButton title="Karte entfernen" tone="warning" disabled={removing} onPress={event=>{
        setRemovalY(event.nativeEvent?.pageY);
        if(state.outcome?.status!=='tag_checked'||!state.outcome.nfcTagId||!state.outcome.activeAssignmentId)return;
        const inspected=state.outcome;const tag=tags.state.items.find(tag=>tag.id===inspected.nfcTagId);
        setRemovalMessage(null);setRemoval({id:inspected.nfcTagId!,assignmentId:inspected.activeAssignmentId!,name:tag?.displayName??'diese Karte'});
      }}/>:null}
    {removal?<DestructiveDialog title={`Karte „${removal.name}“ entfernen?`} triggerY={removalY} confirmLabel="Entfernen bestätigen" busy={removing} onConfirm={()=>void confirmRemoval()} onCancel={()=>setRemoval(null)}><Text>{NFC_TAG_REMOVAL_EXPLANATION}</Text></DestructiveDialog>:null}
    {removalMessage?<Text accessibilityLiveRegion="polite">{removalMessage}</Text>:null}
    {state.status !== 'ready' || state.outcome !== null ? <Card>
      <Text accessibilityLiveRegion="polite" style={styles.label}>{presentation.title}</Text>
      <Text>{presentation.message}</Text>
    </Card> : null}
    {!assigning ? <>
      <SearchField value={tags.input} onChange={tags.setSearch} disabled={busy}/><SearchStatus state={tags.state} onRetry={tags.pager.retry} onClear={()=>tags.setSearch('')}/><View accessibilityRole="list">{tags.state.items.map((tag) => <Card key={tag.id}>
        <View style={styles.row}><LineIcon name="setup" size={24} />
          <View style={{ flex: 1 }}><Text style={styles.label}>{tag.displayName}</Text>
            <Text style={styles.muted}>{tag.customerDisplayName
              ?? presentAssignment(tag.assignmentState, tag.assignmentType)}</Text></View></View>
        {tag.assignmentState==='assigned'&&tag.activeAssignmentId!==null?<ActionButton title="Entfernen" accessibilityLabel={`Karte ${tag.displayName} entfernen`} tone="warning" disabled={busy||removing}
          onPress={event=>{setRemovalY(event.nativeEvent?.pageY);setRemovalMessage(null);setRemoval({id:tag.id,assignmentId:tag.activeAssignmentId!,name:tag.displayName});}}/>:null}
      </Card>)}
      </View>{tags.state.status==='ready' && tags.state.items.length === 0 && !tags.state.search ? <Card><Text>Noch keine Karten. Ordne deine erste Karte einem Arbeitsziel zu.</Text></Card> : null}
      {tags.state.nextCursor !== null ? <ActionButton title="Weitere laden" tone="secondary" disabled={busy}
        onPress={() => tags.pager.loadMore()} /> : null}
      <ActionButton title="Aktualisieren" tone="quiet" disabled={busy} onPress={() => tags.pager.refresh()} />
    </> : null}
  </ScrollView></Screen>;
}

function presentAssignment(
  state: 'assigned' | 'unassigned',
  assignmentType: 'work' | 'break' | null,
): string {
  if (state === 'unassigned') return 'Nicht zugeordnet';
  return assignmentType === 'break' ? 'Pausenkarte' : 'Arbeitsziel zugeordnet';
}

export function presentAdminSetupState(state: AdminSetupState, platform = 'android'): { title: string; message: string } {
  if (state.status === 'creating_customer') return { title: 'Kunde wird angelegt', message: 'Kunde und Standort werden gemeinsam gespeichert.' };
  if (state.status === 'capturing' && state.retap) return { title: 'Einrichtung fortsetzen', message: holdAgain };
  if (state.status === 'capturing') return { title: 'Bereit zum Erfassen', message: platform === 'ios' ? 'Halte dein iPhone an die neue Karte.' : 'Halte das Android-Gerät an die neue Karte.' };
  if (state.status === 'writing' || state.status === 'submitting') return { title: 'Karte wird eingerichtet …', message: 'Bitte nicht wegnehmen.' };
  if (state.status !== 'ready' || state.outcome === null) return { title: 'Einrichtung bereit', message: 'Wähle einen Kunden und gib eine Kartenbezeichnung ein.' };
  switch (state.outcome.status) {
    case 'tag_checked': return {title: state.outcome.assignment==='customer'?state.outcome.customerName??'Kunde':state.outcome.assignment==='break'?'Pause':'Nicht zugeordnet', message:`Standort: ${state.outcome.locationName??'Ohne Standortzuordnung'}`};
    case 'customer_created': return { title: 'Kunde angelegt', message: state.outcome.refreshFailed
      ? 'Der Kunde ist gespeichert. Die Liste konnte noch nicht neu geladen werden. Aktualisiere die Ansicht, bevor du die Karte zuordnest.'
      : 'Der neue Kunde ist ausgewählt. Du kannst jetzt seine Karte einrichten.' };
    case 'setup_offline': return { title: 'Du bist offline', message: 'Zum Einrichten brauchst du eine Internetverbindung.' };
    case 'customer_offline': return { title: 'Du bist offline', message: 'Verbinde dich mit dem Internet, um den Kunden anzulegen. Deine Eingaben bleiben erhalten; es wird nichts automatisch nachgesendet.' };
    case 'customer_location_required': return { title: 'Standort fehlt', message: 'Wähle einen Standort für den neuen Kunden. Deine Eingaben bleiben erhalten.' };
    case 'customer_forbidden': return { title: 'Kunde nicht angelegt', message: 'Du darfst an diesem Standort keinen Kunden anlegen. Aktualisiere die Standortauswahl. Deine Eingaben bleiben erhalten.' };
    case 'customer_request_failed': return { title: 'Noch keine Bestätigung', message: 'Prüfe deine Verbindung und versuche es mit denselben Eingaben erneut. Der Kunde wird dabei nicht doppelt angelegt.' };
    case 'tag_interrupted': return { title: 'Einrichtung fortsetzen', message: holdAgain };
    case 'tag_provisioned': return state.outcome.alreadyConfigured
      ? { title: alreadyConfiguredMessage, message: proofMessage(state.outcome.cardKind) + ' Die bisherige Zuordnung bleibt erhalten.' }
      : { title: 'Karte eingerichtet', message: proofMessage(state.outcome.cardKind) };
    case 'tag_already_registered': return { title: 'Karte bereits registriert', message: 'Die bisherige Zuordnung bleibt erhalten.' };
    case 'tag_write_failed': return { title: 'Karte konnte nicht beschrieben werden', message: {
      ndef_not_supported: 'Die Karte wurde nicht eingerichtet. Verwende eine andere beschreibbare Karte.',
      read_only: 'Diese Karte ist schreibgeschützt. Verwende eine beschreibbare Karte.',
      capacity_exceeded: 'Diese Karte hat nicht genug Speicher. Verwende eine andere Karte.',
      tag_changed: 'Die Karte oder ihr Inhalt hat sich geändert. Prüfe die Karte und versuche es erneut.',
      write_failed: 'Halte dein Handy an der Karte und versuche es erneut.',
      cancelled: 'Das Beschreiben wurde abgebrochen. Du kannst es erneut versuchen.',
    }[state.outcome.reason] };
    case 'customer_unavailable': return { title: 'Kunde nicht verfügbar', message: 'Aktualisiere die Ansicht und wähle einen aktiven Kunden.' };
    case 'invalid_input': return { title: 'Eingabe ungültig', message: 'Prüfe Kunde und Kartenbezeichnung.' };
    case 'unreadable': return { title: 'Karte nicht lesbar', message: 'Bitte versuche die Erfassung erneut.' };
    case 'timed_out': return { title: 'Erfassung abgelaufen', message: 'Es wurde keine Karte erkannt und nichts gesendet. Versuche den Scan erneut.' };
    case 'cancelled': return { title: 'Erfassung abgebrochen', message: 'Du kannst es erneut versuchen.' };
    case 'nfc_unavailable': return { title: 'NFC nicht verfügbar', message: 'Die Karte wurde nicht eingerichtet. Prüfe, ob NFC am Handy eingeschaltet ist.' };
    case 'session_rejected': return { title: 'Sitzung nicht mehr gültig', message: 'Bitte melde dich erneut an.' };
    case 'request_failed': return { title: 'Einrichtung nicht abgeschlossen', message: state.pendingTag
      ? 'Ob die Zuordnung gespeichert wurde, ist noch unklar. Versuche die Zuordnung erneut. Die Angaben bleiben dafür erhalten. Die Karte musst du nicht erneut antippen.'
      : 'Prüfe deine Verbindung und starte die Einrichtung erneut.' };
    default: return state.outcome satisfies never;
  }
}

function Message({ title }: { readonly title: string }) { return <Screen title="Karten"><Card><Text>{title}</Text></Card></Screen>; }
const createStyles = (mobileTokens: MobileTokens) => StyleSheet.create({
  container: { gap: 16, paddingBottom: 24 }, title: { fontSize: 22, lineHeight: 28, fontWeight: '800' },
  muted: { color: mobileTokens.color.textMuted, fontSize: 13, lineHeight: 20 },
  label: { fontSize: 15, fontWeight: '800' }, row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  formHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  capture: { width: 204, height: 204, borderRadius: 999, borderWidth: 1, borderStyle: 'dashed',
    borderColor: mobileTokens.color.line, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', gap: 16 },
});
