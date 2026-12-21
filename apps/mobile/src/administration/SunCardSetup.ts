import { CANONICAL_NFC_UID_PREFIX } from '@taptime/core';
import type { AdminSetupApiPort, AdminSessionSnapshot } from './contracts';
import { hasExactKeys, isJsonContentType, isObject, isUuid, parseJsonObject } from '../transport/strictJson';
import type { AuthenticatedHttpResult } from '../transport/AuthenticatedHttpRequestExecutor';

export interface CardChannel {
  connect(): Promise<void>;
  transceive(bytes: number[]): Promise<number[]>;
  close(): Promise<void>;
}

interface Binding { expectedMembershipId: string; nfcTagId: string; uid: string }
interface Step { sessionId: string; round: number; responses: string[] }
export type SetupRequest = Binding | (Binding & Step);
export type Round = (request: SetupRequest) => Promise<AuthenticatedHttpResult>;

export const alreadyConfiguredMessage = 'Karte ist bereits eingerichtet.';
export function proofMessage(kind: 'sun' | 'uid') {
  return kind === 'sun' ? 'Karte mit Echtheitsnachweis.' : 'Karte ohne Echtheitsnachweis.';
}
export const holdAgain = 'Halte die Karte noch einmal kurz an dein Handy.';

// Never reinterpret a card status word here. Only the server knows the protocol.
export async function relayCardSetup(binding: Binding, card: CardChannel, post: Round,
  current: () => boolean, notConfigured: () => void): Promise<'done' | 'uid' | 'interrupted' | 'removed' | 'forbidden' | 'session_rejected'> {
  let request: SetupRequest = binding;
  try {
    while (current()) {
      const response = await post(request);
      if (response.status === 'authority_rejected') return 'session_rejected';
      if (response.status !== 'response') break;
      if (response.statusCode === 403) return 'forbidden';
      if (!isJsonContentType(response.contentType)) break;
      const body = parseJsonObject(response.body);
      if (!body) break;
      if (response.statusCode !== 200) {
        const error = body.error;
        if (!hasExactKeys(body, ['error']) || !isObject(error) || !hasExactKeys(error, ['code'])) break;
        if (response.statusCode === 409 && error.code === 'card_not_supported') return 'uid';
        if (response.statusCode === 503 && error.code === 'sun_not_configured') {
          notConfigured();
          return 'uid';
        }
        break;
      }
      const previous: Step | null = 'round' in request ? request : null;
      if (body.status === 'succeeded' && previous && hasExactKeys(body, ['status'])) return 'done';
      if (body.status !== 'commands' || !hasExactKeys(body, ['status', 'sessionId', 'round', 'commands'])
        || !isUuid(body.sessionId) || (previous && body.sessionId !== previous.sessionId)
        || body.round !== (previous?.round ?? 0) + 1 || body.round > 40
        || !Array.isArray(body.commands) || body.commands.length < 1 || body.commands.length > 6
        || !body.commands.every(value => typeof value === 'string' && /^(?:[0-9a-f]{2}){5,55}$/i.test(value))) break;
      if (!current()) break;
      if (!previous) {
        try { await card.connect(); } catch { return 'removed'; }
      }
      const responses: string[] = [];
      for (const command of body.commands as string[]) {
        if (!current()) return 'interrupted';
        const bytes = command.match(/../g)!.map(pair => parseInt(pair, 16));
        let answer: number[];
        try { answer = await card.transceive(bytes); } catch { return 'removed'; }
        if (answer.length < 2 || answer.length > 128
          || !answer.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return 'interrupted';
        responses.push(answer.map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase());
      }
      request = { ...binding, sessionId: body.sessionId, round: body.round, responses };
    }
  } catch {
    // Drop transport exceptions at this boundary, including any native error details.
  } finally {
    await card.close().catch(() => undefined);
  }
  return 'interrupted';
}

export function cardUid(payload: string) {
  return payload.slice(CANONICAL_NFC_UID_PREFIX.length);
}

// A previous attempt can already have made the NDEF file read-only. Identify its
// actual assignment before any legacy URI write, including after an app restart.
export async function existingAssignment(api: AdminSetupApiPort, snapshot: AdminSessionSnapshot,
  canonicalPayload: string, customerId: string | null, current: () => boolean) {
  const { membershipId, organizationId } = snapshot.session;
  const found = await api.inspectSetupTag!({ expectedMembershipId: membershipId, canonicalPayload });
  if (found.status !== 'succeeded') return 'interrupted';
  if (!found.nfcTagId) return 'new';
  if (!found.activeAssignmentId) return found.cardKind === 'sun' ? 'reuse_sun' : 'reuse_uid';
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    if (!current()) return 'interrupted';
    const page = await api.readProjection(membershipId, cursor);
    if (page.status !== 'succeeded' || page.organization.id !== organizationId) return 'interrupted';
    const tag = page.nfcTags.find(item => item.id === found.nfcTagId);
    if (tag) {
      // reuse_nfc_tag_v1 creates a new assignment but preserves the old display name.
      if (tag.activeAssignmentId !== found.activeAssignmentId || tag.targetCustomerId !== customerId) return 'conflict';
      return { cardKind: found.cardKind, nfcTagId: tag.id, assignmentId: found.activeAssignmentId, validationFingerprint: tag.validationFingerprint };
    }
    cursor = page.nextCursor;
    if (cursor === null || seen.has(cursor)) return 'interrupted';
    seen.add(cursor);
  } while (true);
}
