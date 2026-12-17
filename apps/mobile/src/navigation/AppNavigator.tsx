import { CaptureConfirmation, useCaptureSnapshot, useCardOpening } from '../screens/CaptureConfirmation';
import { brandLogoAspectRatio } from '@taptime/core';
import { MobileBrandThemeProvider } from '../design/MobileBrandThemeProvider';
import type { MobileBrandingCapability } from '../branding/MobileBranding';
import {ProvisionalTimePanel,useOwnTimeDisplay} from '../screens/ProvisionalTimePanel';
import type { LockScreenCapability } from '../lockScreen/contracts';
import { AppUpdateButton } from '../design/AppUpdateButton';
import { APP_NAME } from '../../../../shared/product';
import { BrandMark } from '../design/BrandMark';
import { StartupScreen } from '../design/StartupBoundary';
import {SubviewBack, SubviewBackContext, type BackAction, type RegisterBack} from './SubviewBack';
import {OfflineActiveCapture} from '../work/OfflineActiveCapture';
import type { MobileOwnTimeQueryResponse } from '@taptime/mobile-work-contract';
import { CustomerQuotaNotice } from '../screens/QuotaNotice';
import { CustomersScreen } from '../screens/CustomersScreen';
import { SessionWorkMode } from '../screens/WorkModeField';
import { TimeEditingProvider } from '../timeEditing/TimeEditingControls';
import type { TimeEditingCapability } from '../timeEditing/TimeEditingCoordinator';
import type { EmployeesCapability } from '../employees/contracts';
import { EmployeesScreen } from '../screens/EmployeesScreen';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Image, Linking, BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileSessionCapability, ProductMembershipRole, MobileManagementScope } from '../auth/contracts';
import type { ProductScanCapability } from '../scan/contracts';
import type { AdminSetupCapability } from '../administration/contracts';
import { AdminSetupScreen } from '../screens/AdminSetupScreen';
import { LoginScreen } from '../screens/LoginScreen';
import { ScanScreen } from '../screens/ScanScreen';
import { ManualCaptureScreen } from '../screens/ManualCaptureScreen';
import { OwnTimeScreen } from '../screens/OwnTimeScreen';
import { SynchronizationScreen } from '../screens/SynchronizationScreen';
import { OfflineManualCaptureScreen } from '../screens/OfflineManualCaptureScreen';
import type { MobileWorkCapability } from '../work/contracts';
import type {
  OfflineManualCaptureCapability,
} from '../offline/OfflineCaptureCoordinator';
import {
  canPresentOfflineCaptureShell,
  OFFLINE_PRODUCT_DESTINATIONS,
} from './offlineCaptureShell';
import { LineIcon } from '../design/LineIcon';
import { TabLabel } from '../design/TabLabel';
import { destinationLabels, productDestinations, indicatorTone, syncIndicator, type ProductDestination } from './presentation';
import { useMobileTheme, useThemedStyles } from '../design/useMobileTheme';
import type { MobileTokens } from '../design/tokens';
import { ActionButton, AppText as Text, TouchTarget, EmbeddedScreenContext, Screen, TextField } from '../design/primitives';

const tenantLogoHeight = 32;
const tenantLogoMaxWidth = 96;

export function AppNavigator({
  branding,
  session,
  scan,
  administration,
  work,
  offlineManual,
  employees,
  timeEditing,
  lockScreen,
}: {
  readonly branding?: MobileBrandingCapability;
  readonly lockScreen?: LockScreenCapability;
  readonly timeEditing?: TimeEditingCapability;
  readonly session: MobileSessionCapability;
  readonly scan: ProductScanCapability;
  readonly administration: AdminSetupCapability;
  readonly employees?: EmployeesCapability;
  readonly work?: MobileWorkCapability;
  readonly offlineManual: OfflineManualCaptureCapability;
}) {
  const styles = useThemedStyles(createStyles);

  const cards = useCardOpening(scan);
  const state = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.getState(),
    () => session.getState(),
  );
  const brand = useSyncExternalStore(
    listener => branding?.subscribe(listener) ?? (() => {}),
    () => branding?.getState() ?? null, () => branding?.getState() ?? null,
  );
  const scanState = useSyncExternalStore(
    (listener) => scan.subscribe(listener),
    () => scan.getState(),
    () => scan.getState(),
  );
  const workState = useSyncExternalStore(listener => work?.subscribe(listener) ?? (()=>{}),
    () => work?.getState() ?? null, () => work?.getState() ?? null);
  const confirmedOwnTime = useRef<MobileOwnTimeQueryResponse | null>(null);
  const confirmedOwner = useRef<string | null>(null);
  if (state.status === 'authenticated') {
    const owner=`${state.session.organizationId}/${state.session.membershipId}/${state.session.userId}`;
    if (confirmedOwner.current !== owner) confirmedOwnTime.current=null;
    confirmedOwner.current=owner;
    if (workState?.status==='ready') confirmedOwnTime.current=workState.ownTime;
  } else if (state.status !== 'context_unavailable') {
    confirmedOwnTime.current=null;confirmedOwner.current=null;
  }
  const offlineActive=useMemo(()=>new OfflineActiveCapture(offlineManual),[offlineManual,confirmedOwner.current]);
  useLayoutEffect(()=>{offlineActive.start();return()=>offlineActive.dispose();},[offlineActive]);
  useLayoutEffect(()=>{if(state.status==='authenticated' && workState?.status==='ready')offlineActive.updateSnapshot(workState.ownTime);},[offlineActive,state.status,workState]);
  useEffect(() => {
    if (state.status === 'authenticated' && work !== undefined) {
      void work.refresh();
    }
  }, [
    state.status,
    state.status === 'authenticated' ? state.session.membershipId : null,
    state.status === 'authenticated' && state.session.workModeEnabled,
    work,
  ]);

  if ((state.status === 'authenticated' || state.status === 'context_unavailable') && scanState.status === 'archive_signout_pending') {
    return <MessageScreen title="Deine Erfassungen werden noch gesichert. Abmelden ist gleich möglich.">
      <ActionButton title="Angemeldet bleiben" onPress={() => session.cancelSignOut?.()} />
      <ActionButton title="Trotzdem abmelden" tone="quiet" onPress={() => session.signOutImmediately?.()} />
    </MessageScreen>;
  }
  if (state.status === 'authenticated') {
    const accountKey = `${state.session.organizationId}/${state.session.membershipId}/${state.session.userId}`;
    return <MobileBrandThemeProvider brand={brand}><SessionWorkMode.Provider value={state.session.workModeEnabled === true}><TimeEditingProvider key={accountKey} capability={timeEditing} workModeEnabled={state.session.workModeEnabled} work={work} membershipId={state.session.membershipId} role={state.session.role} managementScope={state.session.managementScope}><ProductShell key={accountKey} identityLabel={state.identityLabel} role={state.session.role} nfcSetupAvailable={state.session.nfcSetupAvailable} managementScope={state.session.managementScope} locationsEnabled={state.session.locationsEnabled} employees={employees} session={session}
      scan={scan} administration={administration} work={work} customerAuthority={state.session} offlineManual={offlineManual} lockScreen={lockScreen} offlineActive={offlineActive} /></TimeEditingProvider></SessionWorkMode.Provider></MobileBrandThemeProvider>;
  }
  if (state.status === 'context_unavailable') {
    if (canPresentOfflineCaptureShell(state, scanState)) {
      return (
        <MobileBrandThemeProvider brand={brand}><ProductShell key="offline" identityLabel={state.identityLabel} role="offline" session={session} scan={scan}
          administration={administration} offlineManual={offlineManual} lockScreen={lockScreen} offlineActive={offlineActive} confirmedOwnTime={confirmedOwnTime.current} /></MobileBrandThemeProvider>
      );
    }
    return (
      <MessageScreen title={state.updateRequired ? 'Bitte App aktualisieren' : state.organizationPaused
        ? `Dein Betrieb ist pausiert. Bitte wende dich an ${APP_NAME}.`
        : 'Dein Zugang konnte gerade nicht geladen werden. Versuche es erneut.'}>
        {state.updateRequired ? <><Text>Deine Erfassungen bleiben auf dem Handy gespeichert.</Text><AppUpdateButton /></> : <ActionButton title="Erneut versuchen" onPress={() => session.retryContext()} />}
        <ActionButton title="Abmelden" tone="quiet" onPress={() => session.signOut()} />
        <Text style={styles.diagnosticCode}>Code S7</Text>
      </MessageScreen>
    );
  }
  if (state.status === 'runtime_unavailable' || state.status === 'recovery_required') {
    const code = state.status === 'runtime_unavailable'
      ? state.reason === 'runtime_start_failed' ? 'R2' : state.reason === 'authentication_unavailable' ? 'S1' : 'S2'
      : state.reason === 'token_persistence' ? 'S3' : 'S4';
    return <MessageScreen title={`${APP_NAME} ist derzeit nicht verfügbar.`}>
      <ActionButton title="Erneut versuchen" onPress={() => session.retryContext()} />
      <Text style={styles.diagnosticCode}>Code {code}</Text>
    </MessageScreen>;
  }
  if (state.status === 'initializing') {
    return <StartupScreen />;
  }
  return (
    <LoginScreen
      cardSignIn={cards?.notice === 'sign_in'}
      unavailable={state.status === 'unauthenticated' && state.reason === 'sign_in_unavailable'}
      signIn={(email, password) => session.signIn(email, password)}
      disabled={state.status === 'signing_in'}
      requestPasswordReset={(email) => session.requestPasswordReset?.(email)
        ?? Promise.resolve('unavailable')}
    />
  );
}

function ProductShell({ identityLabel, role, nfcSetupAvailable = false, managementScope, locationsEnabled=false, employees, session, scan, administration, work, customerAuthority, offlineManual, confirmedOwnTime, offlineActive, lockScreen }: {
  readonly lockScreen?: LockScreenCapability;
  readonly customerAuthority?: {readonly membershipId:string;readonly role:string};
  readonly role: ProductMembershipRole | 'offline';
  readonly identityLabel?: string;
  readonly nfcSetupAvailable?: boolean;
  readonly managementScope?: MobileManagementScope | null;
  readonly locationsEnabled?: boolean;
  readonly session: MobileSessionCapability;
  readonly scan: ProductScanCapability;
  readonly administration: AdminSetupCapability;
  readonly employees?: EmployeesCapability;
  readonly work?: MobileWorkCapability;
  readonly offlineActive:OfflineActiveCapture;
  readonly confirmedOwnTime?: MobileOwnTimeQueryResponse | null;
  readonly offlineManual: OfflineManualCaptureCapability;
}) {
  const { tokens: mobileTokens, theme, brand } = useMobileTheme();
  const styles = useThemedStyles(createStyles);

  const logo = brand?.branding[theme].logo;
  const logoRatio = logo && brandLogoAspectRatio(logo);
  const logoWidth = logoRatio ? Math.min(tenantLogoMaxWidth, tenantLogoHeight * logoRatio) : tenantLogoMaxWidth;
  const ownDisplay=useOwnTimeDisplay(offlineManual);
  const insets = useSafeAreaInsets();
  const workState = useSyncExternalStore(listener=>work?.subscribe(listener) ?? (()=>{}),()=>work?.getState() ?? null,()=>work?.getState() ?? null);
  const [destination, setDestination] = useState<ProductDestination>('capture');
  const [showSync, setShowSync] = useState(false);
  const cards = useCardOpening(scan);
  const lastOpening = useRef(cards?.opening);
  useLayoutEffect(() => {
    if (cards?.opening === lastOpening.current) return;
    lastOpening.current = cards?.opening;
    if (!cards?.opening) return;
    void administration.cancel();
    setShowSync(false);
    setDestination('capture');
  }, [cards?.opening, administration]);
  useLayoutEffect(() => {
    scan.cards?.setVisible(!showSync && destination === 'capture');
    return () => scan.cards?.setVisible(false);
  }, [scan.cards, showSync, destination]);
  useEffect(()=>{
    if(!lockScreen)return;
    const open=(url:string|null)=>{if(lockScreen.isCaptureUrl?.(url)??url==='taptime://lock-screen/capture'){setShowSync(false);setDestination('capture');}};
    void Linking.getInitialURL().then(open);
    const subscription=Linking.addEventListener('url',event=>open(event.url));
    return()=>subscription.remove();
  },[lockScreen]);
  const backActions=useRef(new Map<BackAction,number>());
  const registerBack=useMemo<RegisterBack>(()=>(action,priority)=>{backActions.current.set(action,priority);return()=>{backActions.current.delete(action);};},[]);
  const syncReturn=useRef<ProductDestination>('capture');
  const scanState = useSyncExternalStore((listener) => scan.subscribe(listener),
    () => scan.getState(), () => scan.getState());
  const [quotaCustomer,setQuotaCustomer]=useState<{customerId:string;month:string}|undefined>();
  const previousCount = useRef<number | null>(null);
  const snapshot = useCaptureSnapshot(scan);
  const status = syncIndicator(scanState, previousCount.current, snapshot);
  useEffect(() => {
    if ('queueCount' in scanState) previousCount.current = scanState.queueCount;
    else if (scanState.status === 'ready' && scanState.outcome === null) previousCount.current = 0;
  }, [scanState]);
  const destinations = role === 'offline' ? OFFLINE_PRODUCT_DESTINATIONS : productDestinations({ role, nfcSetupAvailable, managementScope });
  useEffect(() => { if (destination !== 'manual' && !destinations.includes(destination)) setDestination('capture'); }, [destination, managementScope, nfcSetupAvailable]);
  const navigate = (next: ProductDestination) => {
    if (next !== 'capture') void scan.cancel();
    if (next !== 'setup') void administration.cancel();
    setShowSync(false);
    setDestination(next);
  };
  const openSync = () => {
    void scan.cancel();
    void administration.cancel();
    if(!showSync)syncReturn.current=destination;
    setShowSync(true);
  };
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const action=[...backActions.current].reverse().sort((a,b)=>b[1]-a[1])[0]?.[0];
      if(action){action();return true;}
      if (showSync) { navigate(syncReturn.current); return true; }
      if (scanState.status==='scanning') { void scan.cancel();return true; }
      if (destination !== 'capture') { navigate('capture'); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [showSync, destination, scan, administration, scanState.status]);
  const roleLabel = role === 'administrator' ? 'Administrator' : role === 'standortleitung'
    ? 'Standortleitung' : role === 'offline' ? 'Offline' : 'Mitarbeiter';
  return <View style={[styles.productShell, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
    <View style={styles.header}>
      <View style={styles.heading}>
        <View style={styles.brandHeading}>
          <Text accessibilityRole="header" style={styles.title}>{showSync ? 'Übertragung' : destinationLabels[destination]}</Text>
          {brand ? <View style={styles.tenantHeading}>
            <Image accessible accessibilityLabel={brand.organizationName} resizeMode="contain"
              source={{uri:`data:image/png;base64,${logo}`}} style={[styles.tenantLogo, {width:logoWidth}]} />
            <Text style={styles.brandName}>von {APP_NAME}</Text>
          </View> : !showSync && destination === 'capture' ? <View style={styles.brandHeading}>
            <BrandMark size={28} /><Text style={styles.brandName}>{APP_NAME}</Text>
          </View> : null}
        </View>
        <Text style={styles.subtitle} numberOfLines={1} accessibilityLabel={identityLabel ? `${identityLabel} · ${roleLabel}` : roleLabel}>{identityLabel ? `${identityLabel} · ${roleLabel}` : roleLabel}</Text>
      </View>
      <TouchTarget accessibilityRole="button" accessibilityLabel={status.label}
        onPress={openSync} style={styles.iconAction}>
        {indicatorTone(status) !== 'notice'
          ? <View style={[styles.confirmedDot, {backgroundColor:mobileTokens.color[indicatorTone(status)]}]} />
          : <View style={styles.pendingBadge}><Text style={styles.badgeText}>
            {status.count !== null && status.count > 0 ? status.count
              : status.kind === 'checking' ? '…' : '!'}
          </Text></View>}
      </TouchTarget>
    </View>
    {work && customerAuthority && role!=='offline'?<CustomerQuotaNotice work={work} membership={customerAuthority.membershipId} role={role} authorityContext={customerAuthority} onView={(customerId,month)=>{setQuotaCustomer({customerId,month});navigate('customers');}}/>:null}
    <SubviewBackContext.Provider value={registerBack}><EmbeddedScreenContext.Provider value>
      <View style={styles.productContent}>
        <View style={{ flex: 1, display: !showSync && destination === 'capture' ? 'flex' : 'none' }}
          accessibilityElementsHidden={showSync || destination !== 'capture'}
          importantForAccessibility={showSync || destination !== 'capture' ? 'no-hide-descendants' : 'auto'}>
          {role==='offline'?<View><ActionButton title="Zeit hinzufügen" disabled onPress={()=>{}} /><Text>Nachtragen ist nur online möglich.</Text></View>:null}
          <ScanScreen actor={role} scan={scan} work={work} retryRecovery={() => session.retryContext()} signOut={() => session.signOut()} onManualCapture={() => navigate('manual')} embedded
            offlineManual={offlineManual} offlineActive={offlineActive} confirmedOwnTime={workState?.status==='ready'?workState.ownTime:confirmedOwnTime}
            offline={role==='offline' || !!scanState.transmissionPaused || !!(workState?.status==='ready' && workState.capturePending && !workState.submitting)} />
        </View>
        {showSync || destination==='manual' ? <View style={{paddingHorizontal:20,paddingBottom:8}}><SubviewBack label={destinationLabels[showSync?syncReturn.current:'capture']} onBack={()=>navigate(showSync?syncReturn.current:'capture')}/></View>:null}
        {!showSync && destination === 'manual' && snapshot ? <View style={styles.manualConfirmation}>
          <CaptureConfirmation snapshot={snapshot} size={64} resting={{title:'Manuell erfassen',message:'',tone:'neutral'}}/>
        </View> : null}
        {showSync ? <SynchronizationScreen lockScreen={lockScreen} scan={scan} indicator={status} signOut={() => session.signOut()} />
          : destination === 'capture' ? null
          : destination === 'manual' ? role === 'offline' || scanState.transmissionPaused || workState?.status === 'ready' && workState.capturePending && !workState.submitting
              ? <OfflineManualCaptureScreen manual={offlineManual} offlineActive={offlineActive} restorationKey={role === 'offline' ? 'offline' : 'pending'} transmissionPaused={scanState.transmissionPaused} transmissionRetryAvailable={scanState.transmissionRetryAvailable} capturePending={workState?.status==='ready' && workState.capturePending} confirmedOwnTime={workState?.status === 'ready' ? workState.ownTime : confirmedOwnTime} />
              : work ? <ManualCaptureScreen work={work} /> : <MessageScreen title="Arbeitsziele sind derzeit nicht verfügbar." />
          : destination === 'customers' ? work && customerAuthority ? <CustomersScreen administration={nfcSetupAvailable ? administration : undefined} work={work} authorityContext={customerAuthority} openCustomer={quotaCustomer}/> : <MessageScreen title="Kundenstunden sind derzeit nicht verfügbar."/>
          : destination === 'employees' ? managementScope && employees ? <EmployeesScreen employees={employees} scope={managementScope} locationsEnabled={locationsEnabled} /> : null
          : destination === 'times' ? work ? <OwnTimeScreen work={work} scan={scan} offlineManual={offlineManual} offlineActive={offlineActive}/>
              : <Screen title="Meine Zeiten"><ProvisionalTimePanel history manual={offlineManual} capture={offlineActive}/><Text>{ownDisplay.known?'Bestätigte Kalenderzeiten sind wieder mit Netz verfügbar.':'Ohne bestätigten Ausgangsstand ist keine vorläufige Uhr verfügbar.'}</Text></Screen>
          : nfcSetupAvailable ? <AdminSetupScreen administration={administration} setSetupVisible={scan.cards?.setSetupVisible} /> : null}
      </View>
    </EmbeddedScreenContext.Provider></SubviewBackContext.Provider>
    <View style={[styles.destinationBar, { paddingBottom: insets.bottom }]} accessibilityRole="tablist">
      {destinations.map((item) => <TouchTarget key={item} accessibilityRole="tab"
        accessibilityLabel={destinationLabels[item]}
        accessibilityState={{ selected: !showSync && item === destination }}
        onPress={() => navigate(item)}
        style={({ pressed }) => [styles.destination, pressed && styles.pressed]}>
        <LineIcon name={item} size={24} color={!showSync && item === destination
          ? mobileTokens.color.accent : mobileTokens.color.textMuted} />
        <TabLabel label={destinationLabels[item]} active={!showSync && item === destination} />
      </TouchTarget>)}
    </View>
  </View>;
}

function MessageScreen({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: React.ReactNode;
}) {
  const styles = useThemedStyles(createStyles);

  return (
    <Screen title={APP_NAME}><ScrollView contentContainerStyle={styles.formContent}>
      <Text style={styles.title}>{title}</Text>
      {children}
    </ScrollView></Screen>
  );
}

const createStyles = (mobileTokens: MobileTokens) => StyleSheet.create({
  diagnosticCode: { fontSize: 12, color: mobileTokens.color.textMuted },
  productShell: { flex: 1, backgroundColor: mobileTokens.color.canvas },
  productContent: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20,
    paddingTop: 16, paddingBottom: 8, gap: 8 },
  heading: { flex: 1, minWidth: 0 },
  brandHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  tenantHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, maxWidth: '100%' },
  tenantLogo: { height: tenantLogoHeight, maxWidth: '100%' },
  brandName: { color: mobileTokens.color.textMuted, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  title: { color: mobileTokens.color.text, fontSize: 22, lineHeight: 28, fontWeight: '800' },
  subtitle: { color: mobileTokens.color.textMuted, fontSize: 13, fontWeight: '600' },
  iconAction: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  manualConfirmation: {flexDirection:'row', alignItems:'center', justifyContent:'center', gap:12, paddingHorizontal:20},
  confirmedDot: { width: 10, height: 10, borderRadius: 999, backgroundColor: mobileTokens.color.success },
  pendingBadge: { minWidth: 24, height: 24, paddingHorizontal: 4, borderRadius: 999,
    backgroundColor: mobileTokens.color.notice, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: mobileTokens.color.onAccent, fontSize: 13, fontWeight: '800' },
  destinationBar: { flexDirection: 'row', backgroundColor: mobileTokens.color.ground,
    borderTopColor: mobileTokens.color.border, borderTopWidth: 1 },
  destination: { flex: 1, minWidth: 0, minHeight: 56, paddingVertical: 8, justifyContent: 'center', alignItems: 'center', gap: 2 },
  pressed: { backgroundColor: mobileTokens.color.surfaceRaised },
  focused: { outlineWidth: 3, outlineColor: mobileTokens.color.focus, outlineStyle: 'solid' },
  formContent: { gap: 16, paddingBottom: 16 },
});
