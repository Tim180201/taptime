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
export type LinkNotice = 'sign_in' | 'duplicate' | 'second_tap' | 'unassigned' | 'unavailable';
type Lookup = ResolvedCard | 'second_tap' | 'unassigned' | 'sign_in' | 'unavailable';

export interface LinkSession {
  readonly organizationId: string;
  readonly offline: boolean;
  current(): boolean;
  capture(card: ResolvedCard, proof: SunProof, occurredAt: string): Promise<void>;
  readAgain(): Promise<void>;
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

// Store only one-way fingerprints. Each page stays below the SecureStore size warning.
// Replace the oldest entry in place so interruption cannot remove a newer receipt.
async function claim(store: CardStore, link: string, now: number): Promise<boolean> {
  const digest = mobileSha256Hex(new TextEncoder().encode(link));
  const pages = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
    const key = 'nfc.card-links.v1.' + i;
    const entries: [string, number][] = JSON.parse(await store.read(key) ?? '[]');
    const current = entries.filter(([, at]) => at > now - 86_400_000);
    return { key, entries: current, expired: current.length !== entries.length };
  }));
  if (pages.some(page => page.entries.some(([hash]) => hash === digest))) return false;
  const page = pages.find(p => p.entries.length < 20)
    ?? pages.reduce((a, b) => a.entries[0][1] <= b.entries[0][1] ? a : b);
  // Finish cleanup before claiming the link. A failed cleanup must not consume a tap.
  for (const other of pages) {
    if (other !== page && other.expired) await store.write(other.key, JSON.stringify(other.entries));
  }
  await store.write(page.key, JSON.stringify([...page.entries.slice(-19), [digest, now]]));
  return true;
}

export class SunLinkReceiver {
  private serial = Promise.resolve();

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
    const task = this.serial.then(async () => {
      if (!session) { notice('sign_in'); return; }
      if (!session.current()) return;
      const fresh = await claim(this.store, link, at);
      if (!session.current()) return;
      if (!fresh) { notice('duplicate'); return; }
      const result = session.offline ? 'second_tap' : await this.lookup(session.organizationId, proof);
      if (!session.current()) return;
      if (typeof result === 'string') {
        notice(result);
        if (result === 'second_tap') await session.readAgain();
        return;
      }
      await session.capture(result, proof, new Date(at).toISOString());
    }).catch(() => { if (session?.current()) notice('unavailable'); });
    this.serial = task;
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
