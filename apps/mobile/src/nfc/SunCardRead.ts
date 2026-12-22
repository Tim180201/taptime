import { isSunProof, type SunProof } from '@taptime/core';
import type { CardChannel } from '../administration/SunCardSetup';
import tagHosts from './tagHosts.json';

const type = tagHosts[0] + ':t';
const prefix = 'https://';
const uri = /^https:\/\/taptura\.de\/tag\?k=([1-9][0-9]{0,15})&e=([0-9A-F]{32})&c=([0-9A-F]{16})$/;

export function proofFromLink(link: string): SunProof | undefined {
  const match = uri.exec(link);
  if (!match) return;
  const proof = { k: Number(match[1]), e: match[2], c: match[3] };
  return isSunProof(proof) ? Object.freeze(proof) : undefined;
}

function ascii(bytes: readonly number[]) {
  return bytes.length <= 256 && bytes.every(b => Number.isInteger(b) && b >= 32 && b <= 126)
    ? String.fromCharCode(...bytes) : '';
}

// ADR-0026 has exactly two short records, no IDs and no Android Application Record.
export function proofFromMessage(bytes?: readonly number[] | null): SunProof | undefined {
  if (!bytes || bytes.length > 256 || bytes[0] !== 0x94 || bytes[1] !== type.length || bytes[2] !== 0) return;
  const next = 3 + type.length;
  if (ascii(bytes.slice(3, next)) !== type || bytes[next] !== 0x51 || bytes[next + 1] !== 1
    || bytes[next + 2] !== bytes.length - next - 4 || bytes[next + 3] !== 0x55 || bytes[next + 4] !== 4) return;
  return proofFromLink(prefix + ascii(bytes.slice(next + 5)));
}

// Android reader mode can already supply the two decoded records at discovery time.
export function proofFromRecords(records: unknown): SunProof | undefined {
  if (!Array.isArray(records) || records.length !== 2) return;
  const [first, second] = records;
  if (first?.id?.length || second?.id?.length || first?.tnf !== 4 || !Array.isArray(first.type) || ascii(first.type) !== type
    || first.payload?.length !== 0 || second?.tnf !== 1 || second.type?.length !== 1 || second.type[0] !== 0x55
    || !Array.isArray(second.payload) || second.payload[0] !== 4 || second.payload.length > 256) return;
  return proofFromLink(prefix + ascii(second.payload.slice(1)));
}

// Same selected card and short ReadData frames as the final probe during setup.
// No write, authentication, second discovery or key material on the device.
export async function readCardProof(channel: CardChannel | undefined, onRead?: (proof?: SunProof) => void): Promise<SunProof | undefined> {
  if (!channel) return;
  try {
    const proof = await readProofData(channel);
    // Reader ownership outlives the read itself while native cleanup drains.
    onRead?.(proof);
    return proof;
  } finally {
    await channel.close().catch(() => undefined);
  }
}

async function readProofData(channel: CardChannel): Promise<SunProof | undefined> {
  try {
    await channel.connect();
    const selected = await channel.transceive([0, 0xa4, 4, 12, 7, 0xd2, 0x76, 0, 0, 0x85, 1, 1, 0]);
    if (selected.at(-2) !== 0x90 || selected.at(-1) !== 0) return;
    const bytes: number[] = [];
    let length = 32;
    while (bytes.length < length) {
      const size = Math.min(32, length - bytes.length);
      const reply = await channel.transceive([0x90, 0xad, 0, 0, 7, 2, bytes.length, 0, 0, size, 0, 0, 0]);
      if (reply.length !== size + 2 || reply[size] !== 0x91 || reply[size + 1] !== 0) return;
      bytes.push(...reply.slice(0, size));
      if (bytes[0] !== 0 || bytes[1] < 30 || bytes[1] > 254 || bytes[2] !== 0x94) return;
      length = bytes[1] + 2;
    }
    return proofFromMessage(bytes.slice(2));
  } catch {
    // Older UID cards have no readable SUN file. Capture still follows the normal UID path.
    return;
  }
}
