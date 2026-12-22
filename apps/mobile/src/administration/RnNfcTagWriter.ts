import { createCanonicalNfcUidPayload } from '@taptime/core';
import NfcManager, { Ndef, NdefStatus, NfcError, NfcTech, type TagEvent } from 'react-native-nfc-manager';
import { mobileSha256Hex } from '../offline/MobileLookupHmac';
import { proofFromRecords } from '../nfc/SunCardRead';
import type { NfcTagWriter, OverwriteRequest, TagWriteResult } from './NfcTagWriter';
import type { ConnectedTagSession } from '../nfc/IosNfcSession';

/** Android reuses the scanned tag; iOS is called inside the arbiter's connected tag action. */
export class RnNfcTagWriter implements NfcTagWriter {
  private flight: Promise<TagWriteResult> | null = null;
  private generation = 0;

  constructor(_packageName: string | null | undefined, private readonly platform = 'android') {}

  write(canonicalPayload: string, uri: string, session?: ConnectedTagSession, approved?: string): Promise<TagWriteResult> {
    if (this.flight !== null) return Promise.resolve({ status: 'failed', reason: 'write_failed' });
    const operation = this.platform === 'ios'
      ? this.performIosWrite(canonicalPayload, uri, this.generation, session, approved)
      : this.performWrite(canonicalPayload, uri, this.generation, approved);
    const flight = operation.finally(() => {
      if (this.flight === flight) this.flight = null;
    });
    this.flight = flight;
    return flight;
  }

  async cancel(): Promise<void> {
    this.generation += 1;
    // The iOS capture owner must be able to invalidate the session while native I/O waits.
    // Keep the writer flight occupied until the pending callback drains.
    if (this.platform === 'ios') return;
    // Let any already dispatched native I/O drain and its finally close the handle.
    // A later write cannot start before that cleanup completes.
    await this.flight;
  }

  private async performIosWrite(canonicalPayload: string, uri: string, generation: number, session?: ConnectedTagSession, approved?: string): Promise<TagWriteResult> {
    const cancelled = () => generation !== this.generation || session?.isOpen() === false;
    while (!cancelled()) {
      try {
        const tag = await NfcManager.getTag();
        if (cancelled()) return { status: 'failed', reason: 'cancelled' };
        if (typeof tag?.id !== 'string' || createCanonicalNfcUidPayload(tag.id) !== canonicalPayload) {
          return { status: 'failed', reason: 'tag_changed' };
        }
        if (hasExactUri(tag, uri)) return { status: 'written' };
        // Same bytes as Android, a single URI record; neither platform locks tags.
        const bytes = Ndef.encodeMessage([Ndef.uriRecord(uri)]);
        const status = await NfcManager.ndefHandler.getNdefStatus();
        if (cancelled()) return { status: 'failed', reason: 'cancelled' };
        if (status.status === NdefStatus.ReadOnly) return { status: 'failed', reason: 'read_only' };
        if (status.status !== NdefStatus.ReadWrite) return { status: 'failed', reason: 'ndef_not_supported' };
        if (status.capacity < bytes.length) return { status: 'failed', reason: 'capacity_exceeded' };
        // Core NFC can omit the records on a read error. Only a genuine empty
        // message is blank. Other failures go through the normal reconnect path.
        const existing = tag.ndefMessage ?? await readRecords('ios');
        if (cancelled()) return { status: 'failed', reason: 'cancelled' };
        const review = reviewContents({ ...tag, ndefMessage: existing }, approved);
        if (review) return review;
        session?.diagnose('write_started');
        await NfcManager.ndefHandler.writeNdefMessage(bytes);
        if (cancelled()) return { status: 'failed', reason: 'cancelled' };
        session?.diagnose('readback_started');
        const verified = hasExactUri(await NfcManager.ndefHandler.getNdefMessage(), uri);
        if (!verified) return { status: 'failed', reason: 'write_failed' };
        session?.diagnose('readback_verified');
        return cancelled() ? { status: 'failed', reason: 'cancelled' } : { status: 'written' };
      } catch (error) {
        if (!cancelled() && await session?.reconnect(error, canonicalPayload)) continue;
        return { status: 'failed', reason: cancelled() ? 'cancelled' : 'write_failed' };
      }
    }
    return { status: 'failed', reason: 'cancelled' };
  }

  private async performWrite(canonicalPayload: string, uri: string, generation: number, approved?: string): Promise<TagWriteResult> {
    const cancelled = (): boolean => generation !== this.generation;
    let result: TagWriteResult = { status: 'failed', reason: 'write_failed' };
    try {
      // requestTechnology waits for a NEW discovery. connect reuses the tag just scanned,
      // without installing another listener or requiring another tap (manager 3.17.2).
      await NfcManager.connect([NfcTech.Ndef, NfcTech.NdefFormatable]);
      if (cancelled()) return { status: 'failed', reason: 'cancelled' };
      const tag = await NfcManager.getTag();
      if (cancelled()) return { status: 'failed', reason: 'cancelled' };
      if (typeof tag?.id !== 'string' || createCanonicalNfcUidPayload(tag.id) !== canonicalPayload) {
        return { status: 'failed', reason: 'tag_changed' };
      }
      if (hasExactUri(tag, uri)) return { status: 'written' };
      const bytes = Ndef.encodeMessage([
        Ndef.uriRecord(uri),
      ]);
      if (tag.techTypes?.includes('android.nfc.tech.Ndef')) {
        const status = await NfcManager.ndefHandler.getNdefStatus();
        if (cancelled()) return { status: 'failed', reason: 'cancelled' };
        if (status.status === NdefStatus.ReadOnly) return { status: 'failed', reason: 'read_only' };
        if (status.status !== NdefStatus.ReadWrite) return { status: 'failed', reason: 'ndef_not_supported' };
        if (status.capacity < bytes.length) return { status: 'failed', reason: 'capacity_exceeded' };
        const existing = tag.ndefMessage ?? await readRecords('android');
        if (cancelled()) return { status: 'failed', reason: 'cancelled' };
        const review = reviewContents({ ...tag, ndefMessage: existing }, approved);
        if (review) return review;
        await NfcManager.ndefHandler.writeNdefMessage(bytes, { reconnectAfterWrite: true });
        if (cancelled()) return { status: 'failed', reason: 'cancelled' };
        if (!hasExactUri(await NfcManager.ndefHandler.getNdefMessage(), uri)) {
          return { status: 'failed', reason: 'write_failed' };
        }
      } else if (tag.techTypes?.includes('android.nfc.tech.NdefFormatable')) {
        // Formatting destroys data we cannot inspect as NDEF.
        const review = reviewContents(tag, approved, true);
        if (review) return review;
        await NfcManager.ndefFormatableHandlerAndroid.formatNdef(bytes, { readOnly: false });
      } else {
        return { status: 'failed', reason: 'ndef_not_supported' };
      }
      // connect() alone can resolve even if native connection failed. Only completed I/O
      // authorizes registration, and cancellation never authorizes it.
      result = cancelled() ? { status: 'failed', reason: 'cancelled' } : { status: 'written' };
    } catch {
      result = { status: 'failed', reason: cancelled() ? 'cancelled' : 'write_failed' };
    } finally {
      try {
        await NfcManager.cancelTechnologyRequest({ delayMsAndroid: 0, throwOnError: true });
      } catch {
        // A disconnect cannot undo a verified write (or successful formatting).
      }
    }
    return cancelled() ? { status: 'failed', reason: 'cancelled' } : result;
  }
}

async function readRecords(platform: 'ios' | 'android'): Promise<TagEvent['ndefMessage']> {
  try {
    const message = await NfcManager.ndefHandler.getNdefMessage();
    // On Android the native bridge omits ndefMessage for a null (blank) NDEF.
    if (platform === 'android' && message?.type === 'NDEF' && !message.ndefMessage) return [];
    if (!message?.ndefMessage) throw new Error('Unreadable NDEF');
    return message.ndefMessage;
  } catch (error) {
    if (platform === 'ios' && error instanceof NfcError.ZeroLengthMessage) return [];
    throw error;
  }
}

// The confirmation is valid only for this discovery's UID and content. Keep
// the fingerprint in the setup operation, never in React state or storage.
function reviewContents(tag: TagEvent, approved?: string, format = false): OverwriteRequest | undefined {
  const records = tag.ndefMessage;
  if (!format && records && (records.length === 0 || (records.length === 1 && records[0].tnf === 0
    && !records[0].payload.length && !records[0].id?.length && !records[0].type.length))) return;
  const content = records?.map(({tnf,type,id,payload}) => [tnf,type,id,payload]);
  const fingerprint = mobileSha256Hex(new TextEncoder().encode(JSON.stringify([tag.id,format,content])));
  if (approved !== fingerprint) return { status: 'confirmation_required', fingerprint };
}

// Resuming a registered UID bypasses the URI write, but personalisation can
// still change the card. Only the exact setup URI or our proof may pass.
export async function reviewPersonalisation(platform: 'ios' | 'android', tag: TagEvent, uri: string, approved?: string) {
  if (!tag.ndefMessage) {
    // iOS is already connected. On Android, release NDEF before switching to IsoDep.
    try {
      if (platform === 'android') {
        await NfcManager.connect([NfcTech.Ndef]);
        if ((await NfcManager.getTag())?.id !== tag.id) throw new Error('Card changed');
      }
      tag = { ...tag, ndefMessage: await readRecords(platform) };
    } finally {
      if (platform === 'android') await NfcManager.cancelTechnologyRequest({ delayMsAndroid: 0, throwOnError: true });
    }
  }
  if (hasExactUri(tag, uri) || proofFromRecords(tag.ndefMessage)) return;
  return reviewContents(tag, approved);
}

function hasExactUri(tag: Awaited<ReturnType<typeof NfcManager.getTag>>, uri: string): boolean {
  const records = tag?.ndefMessage;
  if (records?.length !== 1) return false;
  const record = records[0]!;
  try {
    return !record.id?.length && Ndef.isType(record, Ndef.TNF_WELL_KNOWN, Ndef.RTD_URI)
      && Ndef.uri.decodePayload(Uint8Array.from(record.payload)) === uri;
  } catch { return false; }
}
