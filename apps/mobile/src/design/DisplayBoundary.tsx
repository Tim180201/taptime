import { Component, type ReactNode } from 'react';
import { View } from 'react-native';
import { ActionButton, AppText } from './primitives';
import { StartupBoundary } from './StartupBoundary';

// Keep the runtime and pending captures alive while only the failed view remounts.
// Never retain, display or forward the exception or its component stack.
export class DisplayBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return <StartupBoundary loading={false}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 20, gap: 16 }}>
        <AppText accessibilityRole="alert">Die Ansicht konnte nicht geladen werden. Deine gespeicherten Erfassungen bleiben erhalten.</AppText>
        <ActionButton title="Neu laden" onPress={() => this.setState({ failed: false })} />
      </View>
    </StartupBoundary>;
  }
}
