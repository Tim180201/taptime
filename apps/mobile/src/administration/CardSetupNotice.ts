import { Alert } from 'react-native';
import * as store from 'expo-secure-store';
import { APP_NAME } from '../../../../shared/product';

const hint = `Richte Karten nur mit deinem eigenen Handy in der ${APP_NAME}-App ein.`;
const details = `Neue Karten haben ab Werk bekannte Schlüssel. Wer das erste Einrichten mit einem Spezialgerät aus wenigen Zentimetern mitschneidet, könnte die Schlüssel dieser einen Karte erfahren und nur für diese Karte Stempel fälschen. Deine anderen Karten bleiben geschützt. Auf Wunsch liefert ${APP_NAME} später fertig eingerichtete Karten.`;

export async function confirmCardSetup(organizationId: string): Promise<boolean> {
  const key = `${APP_NAME.toLowerCase()}.card-setup.v1.${organizationId}`;
  const options = { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  if (await store.getItemAsync(key, options).catch(() => null) === '1') return true;
  const confirmed = await new Promise<boolean>(resolve => {
    const cancel = { text: 'Abbrechen', style: 'cancel' as const, onPress: () => resolve(false) };
    const accept = { text: 'Verstanden', onPress: () => resolve(true) };
    const more = () => Alert.alert('Karten sicher einrichten', details, [cancel, accept]);
    Alert.alert('Karte einrichten', hint, [cancel, { text: 'Mehr erfahren', onPress: more }, accept]);
  });
  // A storage failure only means that we must ask again next time.
  if (confirmed) await store.setItemAsync(key, '1', options).catch(() => undefined);
  return confirmed;
}

export function confirmCardOverwrite(): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert('Karteninhalt ersetzen?',
      'Die bisherigen Daten gehen verloren. Wenn du sie ersetzen möchtest, halte danach dieselbe Karte noch einmal ans Handy.',
      [
        { text: 'Abbrechen', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Inhalt ersetzen', style: 'destructive', onPress: () => resolve(true) },
      ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}
