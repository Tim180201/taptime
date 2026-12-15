import * as Network from 'expo-network';
import { AppState, type AppStateStatus } from 'react-native';
import { OfflineCaptureCoordinator } from './OfflineCaptureCoordinator';
import { registerOfflineBackgroundTask } from './registerOfflineBackgroundTask';

interface RemovableSubscription {
  remove(): void;
}

export interface OfflineSchedulingAppStatePort {
  readonly currentState: AppStateStatus;
  addEventListener(
    type: 'change',
    listener: (state: AppStateStatus) => void,
  ): RemovableSubscription;
}

export interface OfflineSchedulingNetworkPort {
  getNetworkStateAsync?(): Promise<Network.NetworkState>;
  addNetworkStateListener(listener: (state: Network.NetworkState) => void): RemovableSubscription;
}

export class OfflineSchedulingLifecycle {
  private appStateSubscription: RemovableSubscription | null = null;
  private networkSubscription: RemovableSubscription | null = null;

  constructor(
    private readonly coordinator: Pick<
      OfflineCaptureCoordinator,
      'triggerForeground' | 'triggerNetworkHint' | 'observeNetwork'
    >,
    private readonly appState: OfflineSchedulingAppStatePort = AppState,
    private readonly network: OfflineSchedulingNetworkPort = Network,
    private readonly registerBackground: () => Promise<void> = registerOfflineBackgroundTask,
  ) {}

  start(): void {
    if (this.appStateSubscription !== null) return;
    this.appStateSubscription = this.appState.addEventListener('change', (state) => {
      if (state === 'active') this.coordinator.triggerForeground();
    });
    const connected = (state: Network.NetworkState) => state.isConnected === true && state.isInternetReachable !== false;
    let observed = false;
    const subscription = this.network.addNetworkStateListener(state => {
      observed = true;
      this.coordinator.observeNetwork(connected(state));
      if (connected(state)) this.coordinator.triggerNetworkHint();
    });
    this.networkSubscription = subscription;
    void this.network.getNetworkStateAsync?.().then(state => {
      if (!observed && this.networkSubscription === subscription) this.coordinator.observeNetwork(connected(state));
    }).catch(() => undefined);
    if (this.appState.currentState === 'active') this.coordinator.triggerForeground();
    void this.registerBackground().catch(() => undefined);
  }

  stop(): void {
    this.appStateSubscription?.remove();
    this.networkSubscription?.remove();
    this.appStateSubscription = null;
    this.networkSubscription = null;
  }
}
