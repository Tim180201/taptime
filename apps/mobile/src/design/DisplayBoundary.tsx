import { Component, type ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { ActionButton, AppText } from './primitives';
import { StartupBoundary } from './StartupBoundary';

// React Native reports the error caught by the committed boundary before
// componentDidCatch. Pass only a fresh, fixed error to that outer boundary.
class RedactDisplayError extends Component<{ children: ReactNode }> {
  static getDerivedStateFromError(): never { throw new Error('Anzeige fehlgeschlagen'); }
  render() { return this.props.children; }
}

// Keep the runtime and pending captures alive while only the failed view remounts.
export class DisplayBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return <RedactDisplayError>{this.props.children}</RedactDisplayError>;
    return <StartupBoundary loading={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20, gap: 16 }}>
        <AppText accessibilityRole="alert">Die Ansicht konnte nicht geladen werden. Deine gespeicherten Erfassungen bleiben erhalten.</AppText>
        <ActionButton title="Neu laden" onPress={() => this.setState({ failed: false })} />
      </ScrollView>
    </StartupBoundary>;
  }
}
