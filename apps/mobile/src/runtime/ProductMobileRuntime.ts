import { MobileBranding } from '../branding/MobileBranding';
import { encodeAppVersion } from '@taptime/mobile-work-contract';
import { createNativeLockScreen } from '../lockScreen/NativeLockScreen';
import { createIosLockScreen, createIosStampControl } from '../lockScreen/IosLockScreen';
import { LockScreenCoordinator } from '../lockScreen/LockScreenCoordinator';
import { MobileAppActivity } from './MobileAppActivity';
import { nativeBuildVersion } from 'expo-application';
import { versionedAppFetch } from '../transport/versionedAppFetch';
import * as Network from 'expo-network';
import { TimeEditingCoordinator } from '../timeEditing/TimeEditingCoordinator';
import { EmployeesCoordinator } from '../employees/EmployeesCoordinator';
import { TapTimeEmployeesApiClient } from '../employees/TapTimeEmployeesApiClient';
import { AccessibilityInfo, AppState, Linking, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { CardOpening } from '../nfc/CardOpening';
import { SunLinkReceiver, type CardStore } from '../nfc/SunLink';
import { fetch as expoFetch } from 'expo/fetch';
import { randomUUID } from 'expo-crypto';
import Constants from 'expo-constants';
import { createTimestamp } from '@taptime/core';
import { ExpoRefreshTokenStore } from '../auth/ExpoRefreshTokenStore';
import { confirmCardOverwrite, confirmCardSetup } from '../administration/CardSetupNotice';
import { AdminSetupCoordinator } from '../administration/AdminSetupCoordinator';
import { RnNfcTagWriter } from '../administration/RnNfcTagWriter';
import { TapTimeAdministrationApiClient } from '../administration/TapTimeAdministrationApiClient';
import { MobileSessionCoordinator } from '../auth/MobileSessionCoordinator';
import type { InternalOfflineRestorationSnapshot } from '../auth/contracts';
import { createSupabaseEmailPasswordAuthAdapter } from '../auth/SupabaseEmailPasswordAuthAdapter';
import { TapTimeSessionApiClient } from '../auth/TapTimeSessionApiClient';
import { RnNfcScanAdapter } from '../nfc/RnNfcScanAdapter';
import { ExclusiveNfcCaptureArbiter } from '../nfc/ExclusiveNfcCaptureArbiter';
import {
  NativeNfcIngressCapturePort,
  NativeNfcIngressLifecycle,
} from '../nfc/NativeNfcIngress';
import { OfflineCaptureCoordinator } from '../offline/OfflineCaptureCoordinator';
import { OfflineCaptureLeaseClient } from '../offline/OfflineCaptureLeaseClient';
import { getExpoOfflineCaptureDatabase, getExpoOfflineAccountStorage } from '../offline/ExpoOfflineCaptureDatabase';
import { OfflineLifecycleClient } from '../offline/OfflineLifecycleClient';
import { OfflineSchedulingLifecycle } from '../offline/OfflineSchedulingLifecycle';
import { OfflineSyncScheduler } from '../offline/OfflineSyncScheduler';
import { createNativeAndroidMonotonicClock } from '../offline/NativeAndroidMonotonicClock';
import {
  offlineBackgroundSchedulerBinding,
} from '../offline/registerOfflineBackgroundTask';
import { ExpoSecureLifecycleEvidenceOutbox } from '../scan/ExpoSecureLifecycleEvidenceOutbox';
import type {
  ProductScanSessionContextReader,
  ProductScanSessionSnapshot,
} from '../scan/contracts';
import { AuthenticatedHttpRequestExecutor } from '../transport/AuthenticatedHttpRequestExecutor';
import { TapTimeLifecycleApiClient } from '../transport/TapTimeLifecycleApiClient';
import type { ProductServerTransport } from '../transport/contracts';
import { createNativeAppStateAutoRefreshLifecycle } from './AppStateAutoRefreshLifecycle';
import {
  readProductRuntimeEnvironment,
  validateProductRuntimeConfiguration,
} from './runtimeConfiguration';
import {
  DefaultProductMobileRuntime,
  type ProductMobileRuntime,
} from './DefaultProductMobileRuntime';
import { MobileWorkCoordinator } from '../work/MobileWorkCoordinator';
import { TapTimeMobileWorkApiClient } from '../work/TapTimeMobileWorkApiClient';
import { NativeAndroidFeedback } from '../feedback/NativeAndroidFeedback';
import { ScanFeedbackCoordinator } from '../feedback/ScanFeedbackCoordinator';

export type { ProductMobileRuntime } from './DefaultProductMobileRuntime';

export type ProductMobileRuntimeCreation =
  | { readonly status: 'ready'; readonly runtime: ProductMobileRuntime }
  | { readonly status: 'unavailable' };

export function createProductMobileRuntime(): ProductMobileRuntimeCreation {
  const configuration = validateProductRuntimeConfiguration(
    readProductRuntimeEnvironment(),
    Platform.OS,
  );
  if (configuration.status === 'invalid') {
    return { status: 'unavailable' };
  }

  const provider = createSupabaseEmailPasswordAuthAdapter(
    configuration.configuration.supabaseUrl,
    configuration.configuration.supabasePublishableKey,
  );
  const activity = new MobileAppActivity(Platform.OS, AppState);
  let coordinator: MobileSessionCoordinator;
  const appFetch = versionedAppFetch(expoFetch as typeof fetch, {
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    build: Number(nativeBuildVersion) || 0,
    commit: Constants.expoConfig?.extra?.taptimeBuild?.sourceCommit ?? 'development',
  }, token => coordinator.appUpdateRequired(token));
  const branding = new MobileBranding(configuration.configuration.tapTimeApiBaseUrl,appFetch);
  coordinator = new MobileSessionCoordinator(
    provider,
    new ExpoRefreshTokenStore(),
    new TapTimeSessionApiClient(configuration.configuration.tapTimeApiBaseUrl, appFetch),
    activity,
    branding,
  );
  const appStateLifecycle = createNativeAppStateAutoRefreshLifecycle(provider, coordinator);
  // Expo's native fetch exposes a real ReadableStream, allowing the transport to stop oversized
  // responses before they are buffered in full by React Native's legacy fetch polyfill.
  const authenticatedRequests = new AuthenticatedHttpRequestExecutor(coordinator, appFetch);
  const serverTransport: ProductServerTransport = Object.freeze({
    lifecycle: new TapTimeLifecycleApiClient(
      configuration.configuration.tapTimeApiBaseUrl,
      authenticatedRequests,
    ),
    administration: new TapTimeAdministrationApiClient(
      configuration.configuration.tapTimeApiBaseUrl,
      authenticatedRequests,
    ),
  });
  const scanSessionContext: ProductScanSessionContextReader = Object.freeze({
    capture: () => coordinator.captureAuthenticatedSessionSnapshot(),
    isCurrent: (snapshot: ProductScanSessionSnapshot) => (
      coordinator.isAuthenticatedSessionSnapshotCurrent(snapshot)
    ),
    subscribe: (listener: () => void) => coordinator.subscribe(listener),
  });
  const offlineSessionContext = Object.freeze({
    ...scanSessionContext,
    getState: () => coordinator.getState(),
    isOfflineCaptureRestorationAllowed: () => (
      coordinator.isOfflineCaptureRestorationAllowed()
    ),
    captureOfflineRestorationSnapshot: () => (
      coordinator.captureOfflineRestorationSnapshot()
    ),
    isOfflineRestorationSnapshotCurrent: (
      snapshot: InternalOfflineRestorationSnapshot,
    ) => (
      coordinator.isOfflineRestorationSnapshotCurrent(snapshot)
    ),
    retryContext: () => coordinator.retryContext(),
  });
  const nfcAdapter = new RnNfcScanAdapter({
    platform: Platform.OS,
    captureTimestamp: () => createTimestamp(new Date().toISOString()),
  });
  const nativeNfcIngress = new NativeNfcIngressCapturePort();
  const nfcArbiter = new ExclusiveNfcCaptureArbiter(nfcAdapter, Platform.OS === 'android' ? nativeNfcIngress : null);
  const lifecycleNfc = nfcArbiter.scope('lifecycle');
  const administrationNfc = nfcArbiter.scope('administration');
  const offlineLifecycle = new OfflineLifecycleClient(
    new URL(configuration.configuration.tapTimeApiBaseUrl),
    authenticatedRequests,
  );
  const accountStorage = getExpoOfflineAccountStorage();
  const scanOrchestrator = new OfflineCaptureCoordinator(
    lifecycleNfc,
    lifecycleNfc,
    offlineSessionContext,
    accountStorage,
    getExpoOfflineCaptureDatabase,
    new OfflineCaptureLeaseClient(
      new URL(configuration.configuration.tapTimeApiBaseUrl),
      authenticatedRequests,
    ),
    createNativeAndroidMonotonicClock(),
    (database, authorityRejection) => new OfflineSyncScheduler(
      database,
      offlineLifecycle,
      serverTransport.lifecycle,
      authorityRejection,
    ),
    new ExpoSecureLifecycleEvidenceOutbox(),
    randomUUID,
    offlineBackgroundSchedulerBinding,
    undefined,
    accountStorage,
    activity,
    branding,
    () => offlineLifecycle.readRestoreReviews(),
  );
  const cardStorage: CardStore = {
    read: key => SecureStore.getItemAsync(key),
    write: (key, value) => SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  };
  const offlineSchedulingLifecycle = new OfflineSchedulingLifecycle(scanOrchestrator);
  const nativeNfcIngressLifecycle = new NativeNfcIngressLifecycle(
    nativeNfcIngress,
    scanOrchestrator,
    scanOrchestrator,
  );
  const mobileWorkCoordinator = new MobileWorkCoordinator(
    scanSessionContext,
    new TapTimeMobileWorkApiClient(
      new URL(configuration.configuration.tapTimeApiBaseUrl),
      authenticatedRequests,
      randomUUID,
    ),
    scanOrchestrator,
    {
      get: async () => {const state=await Network.getNetworkStateAsync();return state.isConnected===true && state.isInternetReachable!==false;},
      subscribe: listener => {const subscription=Network.addNetworkStateListener(state=>listener(state.isConnected===true && state.isInternetReachable!==false));return ()=>subscription.remove();},
    },
  );
  const lockScreenVersion = encodeAppVersion({
    platform:Platform.OS==='ios'?'ios':'android',build:Number(nativeBuildVersion)||0,commit:Constants.expoConfig?.extra?.taptimeBuild?.sourceCommit??'development',
  });
  const lockScreenNative = Platform.OS==='ios'
    ? createIosLockScreen(configuration.configuration.tapTimeApiBaseUrl,lockScreenVersion,Constants.expoConfig?.scheme)
    : createNativeLockScreen(configuration.configuration.tapTimeApiBaseUrl,lockScreenVersion);
  const lockScreen = lockScreenNative ? new LockScreenCoordinator(lockScreenNative,
    {...scanSessionContext,getState:()=>coordinator.getState()},coordinator,mobileWorkCoordinator,scanOrchestrator,scanOrchestrator,{
      get:async()=>{const state=await Network.getNetworkStateAsync();return state.isConnected===true&&state.isInternetReachable!==false;},
      subscribe:listener=>{const subscription=Network.addNetworkStateListener(state=>listener(state.isConnected===true&&state.isInternetReachable!==false));return()=>subscription.remove();},
    },AppState) : undefined;
  mobileWorkCoordinator.lockScreenBoundary = lockScreen;
  const administrationCoordinator = new AdminSetupCoordinator(
    scanSessionContext,
    administrationNfc,
    serverTransport.administration,
    randomUUID,
    new RnNfcTagWriter(Constants.expoConfig?.android?.package, Platform.OS),
    async () => { const state = await Network.getNetworkStateAsync(); return state.isConnected === true && state.isInternetReachable !== false; },
    new NativeAndroidFeedback(),
    confirmCardSetup, confirmCardOverwrite,
  );
  const cards = new CardOpening(Platform.OS, AppState, Linking, cardStorage, new SunLinkReceiver(
    new URL(configuration.configuration.tapTimeApiBaseUrl),
    new AuthenticatedHttpRequestExecutor(coordinator, appFetch, 3000), cardStorage,
  ), scanOrchestrator, createIosStampControl(Constants.expoConfig?.scheme, () => administrationCoordinator.isCardSetupActive()));
  const scanFeedback = new ScanFeedbackCoordinator(
    scanOrchestrator,
    new NativeAndroidFeedback(),
    text => AccessibilityInfo.announceForAccessibility(text),
  );
  return {
    status: 'ready',
    runtime: new DefaultProductMobileRuntime(
      coordinator,
      appStateLifecycle,
      serverTransport,
      scanOrchestrator,
      administrationCoordinator,
      offlineSchedulingLifecycle,
      mobileWorkCoordinator,
      nativeNfcIngressLifecycle,
      scanOrchestrator,
      scanFeedback,
      new EmployeesCoordinator(scanSessionContext, new TapTimeEmployeesApiClient(configuration.configuration.tapTimeApiBaseUrl, new AuthenticatedHttpRequestExecutor(coordinator, appFetch, undefined, true)), randomUUID),
      new TimeEditingCoordinator(new URL(configuration.configuration.tapTimeApiBaseUrl),authenticatedRequests,scanSessionContext,randomUUID,{
        get:async()=>{const state=await Network.getNetworkStateAsync();return state.isConnected===true && state.isInternetReachable!==false;},
        subscribe:listener=>{const subscription=Network.addNetworkStateListener(state=>listener(state.isConnected===true && state.isInternetReachable!==false));return ()=>subscription.remove();},
      }),
      activity,
      lockScreen,
      Object.freeze({getState: () => scanOrchestrator.getBranding(), subscribe: (listener: () => void) => branding.subscribe(listener)}),
      cards,
    ),
  };
}
