import type { SunProof } from '@taptime/core';
import { mobileSha256Hex } from '../offline/MobileLookupHmac';
import type { AuthenticatedJsonPostPort } from '../transport/AuthenticatedHttpRequestExecutor';
import { hasExactKeys, isJsonContentType, isObject, isUuid, parseJsonObject } from '../transport/strictJson';
import { proofFromLink } from './SunCardRead';

export interface CardStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export interface ResolvedCard {
  readonly assignmentId: string;
  readonly nfcTagId: string;
  readonly customerId: string | null;
}

export const SECOND_TAP_MESSAGE = 'Kein Netz. Halte die Karte noch einmal kurz an dein iPhone.';
export type LinkCaptureResult = 'saved' | 'unassigned' | 'not_saved' | 'unknown';
const receipts = ['duplicate', 'sign_in', 'unavailable', 'unassigned', 'not_saved', 'unknown'] as const;
type Receipt = typeof receipts[number];
export type LinkNotice = Receipt | 'second_tap' | 'full';
type Lookup = ResolvedCard | 'second_tap' | 'unassigned' | 'sign_in' | 'unavailable';

export interface LinkSession {
  readonly organizationId: string;
  readonly membershipId: string;
  readonly offline: boolean;
  current(): boolean;
  capture(card: ResolvedCard, proof: SunProof, occurredAt: string): Promise<LinkCaptureResult>;
  readAgain(): Promise<LinkCaptureResult>;
}

function decodeContext(body: string): ResolvedCard | null {
  const value = parseJsonObject(body);
  if (!value || !hasExactKeys(value, ['assignmentId', 'nfcTagId', 'subject'])
    || !isUuid(value.assignmentId) || !isUuid(value.nfcTagId) || !isObject(value.subject)) return null;
  const { assignmentId, nfcTagId, subject } = value;
  if (subject.type === 'break' && hasExactKeys(subject, ['type'])) return { assignmentId, nfcTagId, customerId: null };
  if (subject.type !== 'work' || !hasExactKeys(subject, ['type', 'target']) || !isObject(subject.target)
    || !hasExactKeys(subject.target, ['targetType', 'targetId']) || subject.target.targetType !== 'customer'
    || !isUuid(subject.target.targetId)) return null;
  return { assignmentId, nfcTagId, customerId: subject.target.targetId };
}

// A two-field entry is either an old claim or an interrupted operation. Both block
// redelivery without asserting success. No URL, proof, person or event data is stored.
type Entry = [string, number, string?];
async function claim(store: CardStore, link: string, now: number, session: LinkSession): Promise<Receipt | 'full' | ((result: Receipt) => Promise<void>)> {
  const digest = mobileSha256Hex(new TextEncoder().encode(link));
  // Suppress a replay on the entire device, but show an outcome only to its
  // owner. A per-link fingerprint avoids a stable identifier and fits the
  // existing SecureStore pages (20 entries below 2 KiB).
  const fingerprint = (result: Receipt) => mobileSha256Hex(new TextEncoder().encode(
    JSON.stringify([digest, session.organizationId, session.membershipId, result]),
  )).slice(0, 16);
  const pages = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
    const key = 'nfc.card-links.v1.' + i;
    const entries: Entry[] = JSON.parse(await store.read(key) ?? '[]');
    const current = entries.filter(([, at]) => at > now - 86_400_000);
    return { key, entries: current, expired: current.length !== entries.length };
  }));
  for (const page of pages) {
    const existing = page.entries.find(([hash]) => hash === digest);
    if (existing) return receipts.find(result => fingerprint(result) === existing[2]) ?? 'unknown';
  }
  // Even an interrupted claim may already have appended an event. Keep every
  // live claim until expiry, including claims belonging to another account.
  const page = pages.find(p => p.entries.length < 20);
  if (!page) return 'full';
  // Finish cleanup before claiming the link. A failed cleanup must not consume a tap.
  for (const other of pages) {
    if (other !== page && other.expired) await store.write(other.key, JSON.stringify(other.entries));
  }
  const entry: Entry = [digest, now];
  const entries = [...page.entries, entry];
  // Persist the claim before any possible append. If the second write fails, leave it in place.
  await store.write(page.key, JSON.stringify(entries));
  return async result => {
    entry[2] = fingerprint(result);
    await store.write(page.key, JSON.stringify(entries));
  };
}

export class SunLinkReceiver {
  // Overlapping runtime lifetimes share the same SecureStore.
  private static serial = Promise.resolve();

  constructor(
    private readonly api: URL,
    private readonly requests: AuthenticatedJsonPostPort,
    private readonly store: CardStore,
    private readonly now = Date.now,
  ) {}

  open(link: string, session: LinkSession | null, notice: (message: LinkNotice) => void): Promise<void> {
    const proof = proofFromLink(link);
    if (!proof) return Promise.resolve();
    const at = this.now();
    const task = SunLinkReceiver.serial.then(async () => {
      if (!session) { notice('sign_in'); return; }
      if (!session.current()) return;
      const receipt = await claim(this.store, link, at, session);
      if (!session.current()) return;
      if (typeof receipt === 'string' && receipt !== 'full') { notice(receipt); return; }
      const result = session.offline ? 'second_tap' : await this.lookup(session.organizationId, proof);
      if (!session.current()) return;
      if (typeof result === 'string' && result !== 'second_tap') {
        notice(result);
        if (receipt !== 'full') await receipt(result).catch(() => undefined);
        return;
      }
      // Lookup alone is harmless. Neither capture path may run without a durable claim.
      if (receipt === 'full') { notice('full'); return; }
      if (result === 'second_tap') notice(result);
      const captured = result === 'second_tap'
        ? await session.readAgain()
        : await session.capture(result, proof, new Date(at).toISOString());
      // The first delivery already has live feedback. Never replace it with a storage error.
      await receipt(captured === 'saved' ? 'duplicate' : captured).catch(() => undefined);
    }).catch(() => { if (session?.current()) notice('unknown'); });
    SunLinkReceiver.serial = task;
    return task;
  }

  private async lookup(organizationId: string, sunProof: SunProof): Promise<Lookup> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        this.requests.post(new URL('/v3/scan-context/resolve', this.api), JSON.stringify({ organizationId, sunProof })),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 3000); }),
      ]);
      if (response?.status === 'authority_rejected') return 'sign_in';
      if (response?.status !== 'response' || response.statusCode >= 500) return 'second_tap';
      if (response.statusCode === 404) return 'unassigned';
      if (response.statusCode !== 200 || !isJsonContentType(response.contentType)) return 'unavailable';
      return decodeContext(response.body) ?? 'unavailable';
    } catch { return 'second_tap'; }
    finally { clearTimeout(timer); }
  }
}
