import { randomUUID } from 'node:crypto';
import { setupSunCard } from './sunCardSetup.js';

type CardProtocol = ReturnType<typeof setupSunCard>;
export interface SetupBinding {
  organizationId: string;
  membershipId: string;
  nfcTagId: string;
  uid: string;
}
interface ActiveSession {
  binding: SetupBinding;
  protocol: CardProtocol;
  expires: number;
  timer: ReturnType<typeof setTimeout>;
  round: number;
}
export type SetupResult =
  | { status: 'commands'; sessionId: string; round: number; commands: string[] }
  | { status: 'verified'; counter: number }
  | { status: 'session_unavailable' | 'card_not_supported' | 'sun_not_configured' };

export class SunSetupSessions {
  private readonly active = new Map<string, ActiveSession>();

  constructor(private readonly protocol = setupSunCard, private readonly now = () => performance.now()) {}

  start(binding: SetupBinding): SetupResult {
    let previous: [string, ActiveSession] | undefined;
    for (const [id, session] of this.active) {
      if (session.expires <= this.now()) this.remove(id, session);
      else if (session.binding.membershipId === binding.membershipId) previous = [id, session];
      else if (session.binding.nfcTagId === binding.nfcTagId) return { status: 'session_unavailable' };
    }
    if (previous) this.remove(...previous);
    const sessionId = randomUUID();
    const session: ActiveSession = {
      binding, protocol: this.protocol(binding.organizationId, binding.uid), round: 0, expires: this.now() + 60_000,
      timer: setTimeout(() => this.remove(sessionId, session), 60_000).unref(),
    };
    this.active.set(sessionId, session);
    return this.advance(sessionId, session, []);
  }

  next(binding: SetupBinding, sessionId: string, round: number, responses: string[]): SetupResult {
    const session = this.active.get(sessionId);
    if (!session) return { status: 'session_unavailable' };
    if (session.expires <= this.now()) {
      this.remove(sessionId, session);
      return { status: 'session_unavailable' };
    }
    if (binding.organizationId !== session.binding.organizationId || binding.membershipId !== session.binding.membershipId
      || binding.nfcTagId !== session.binding.nfcTagId || binding.uid !== session.binding.uid || round !== session.round) {
      return { status: 'session_unavailable' };
    }
    if (responses.some(value => value.length < 4 || value.length > 256 || value.length % 2 !== 0 || /[^0-9a-f]/i.test(value))) {
      this.remove(sessionId, session);
      return { status: 'card_not_supported' };
    }
    return this.advance(sessionId, session, responses.map(value => Buffer.from(value, 'hex')));
  }

  private advance(id: string, session: ActiveSession, answers: Buffer[]): SetupResult {
    try {
      const result = session.protocol.next(answers);
      if (result.done) {
        this.remove(id, session);
        return { status: 'verified', counter: result.value };
      }
      if (++session.round > 40) {
        this.remove(id, session);
        return { status: 'session_unavailable' };
      }
      return { status: 'commands', sessionId: id, round: session.round,
        commands: result.value.map(command => command.toString('hex').toUpperCase()) };
    } catch (error) {
      this.remove(id, session);
      return { status: error instanceof Error && error.message === 'sun_not_configured' ? 'sun_not_configured' : 'card_not_supported' };
    }
  }

  private remove(id: string, session: ActiveSession) {
    clearTimeout(session.timer);
    this.active.delete(id);
  }
}
