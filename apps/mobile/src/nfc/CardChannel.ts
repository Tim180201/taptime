import { NativeModules } from 'react-native';
import NfcManager, { NfcTech, type TagEvent } from 'react-native-nfc-manager';
import type { OverwriteRequest } from '../administration/NfcTagWriter';
import { reviewPersonalisation } from '../administration/RnNfcTagWriter';
import type { CardChannel } from '../administration/SunCardSetup';

export interface SetupCardChannel extends CardChannel {
  reviewPersonalisation(uri: string, approved?: string): Promise<OverwriteRequest | undefined>;
}

export function androidChannel(tag: TagEvent): SetupCardChannel | undefined {
  if (!tag.techTypes?.includes('android.nfc.tech.IsoDep')) return;
  let requested = false;
  return {
    reviewPersonalisation: (uri, approved) => reviewPersonalisation('android', tag, uri, approved),
    async connect() {
      // Reuse the discovery held by the reader. A second requestTechnology waits for another tap.
      requested = true;
      await NfcManager.connect([NfcTech.IsoDep]);
      const connected = await NfcManager.getTag();
      if (connected?.id !== tag.id) throw new Error('Card changed');
    },
    transceive: bytes => NfcManager.isoDepHandler.transceive(bytes),
    async close() {
      if (requested) await NfcManager.cancelTechnologyRequest({ delayMsAndroid: 0, throwOnError: true });
    },
  };
}

export async function iosChannel(tag: TagEvent & { tech?: string }): Promise<SetupCardChannel | undefined> {
  // 3.17.2 exposes "tech" from getRNTag, but omits it from TagEvent.
  const session = { connect: async () => {}, close: async () => {},
    reviewPersonalisation: (uri: string, approved?: string) => reviewPersonalisation('ios', tag, uri, approved) };
  if (tag.tech === NfcTech.IsoDep) {
    // The manager already appends SW1 and SW2 to the response.
    return { ...session, transceive: bytes => NfcManager.isoDepHandler.transceive(bytes) };
  }
  if (tag.tech !== NfcTech.MifareIOS) return;
  const manager = NativeModules.NfcManager;
  const supported = await new Promise<boolean>(done => manager.tapturaSupportsMiFareISO7816(done));
  if (!supported) return;
  return {
    ...session,
    transceive: bytes => new Promise((resolve, reject) => {
      manager.tapturaMiFareISO7816(bytes, (reply: number[] | null) => {
        if (reply === null) reject(new Error('Card unavailable'));
        else resolve(reply);
      });
    }),
  };
}
