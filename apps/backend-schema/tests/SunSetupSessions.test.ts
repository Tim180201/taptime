import { afterEach, expect, it, vi } from 'vitest';
import { SunSetupSessions } from '../src/sunSetupSessions.js';
import { setupSunCard } from '../src/sunCardSetup.js';
import { config, fixtureOrganization, uid } from './support/SetupTestCard.js';

const binding = { organizationId: fixtureOrganization, membershipId: 'admin', nfcTagId: 'card', uid };
const factory = (org: string, uid: string) => setupSunCard(org, uid, config);
afterEach(() => vi.useRealTimers());

it.each(['organizationId','membershipId','nfcTagId','uid','round'])('binds each command round to its %s', field => {
  vi.useFakeTimers();
  const sessions = new SunSetupSessions(factory);
  const started = sessions.start(binding);
  if (started.status !== 'commands') throw new Error('Missing commands');
  const next = sessions.next({ ...binding, [field]: 'other' }, started.sessionId,
    started.round + Number(field === 'round'), ['9000']);
  expect(next).toEqual({status:'session_unavailable'});
  expect(sessions.next(binding, started.sessionId, started.round, ['9000']).status).toBe('commands');
  expect(sessions.next(binding, started.sessionId, started.round, ['9000']).status).toBe('session_unavailable');
});

it('expires before accepting a reply at 60 seconds, including when the event loop delays timer cleanup', () => {
  vi.useFakeTimers();
  let time = 0;
  const sessions = new SunSetupSessions(factory, () => time);
  const start = sessions.start(binding);
  if (start.status !== 'commands') throw new Error('Missing commands');
  time = 60_000;
  expect(sessions.next(binding, start.sessionId, start.round, ['9000'])).toEqual({status:'session_unavailable'});
});

it('removes idle sessions and releases the card for a new administrator', () => {
  vi.useFakeTimers();
  const sessions = new SunSetupSessions(factory, () => 0);
  expect(sessions.start(binding).status).toBe('commands');
  const other = { ...binding, membershipId:'second' };
  expect(sessions.start(other).status).toBe('session_unavailable');
  vi.advanceTimersByTime(60_000);
  expect(sessions.start(other).status).toBe('commands');
});

it('permits 40 command rounds and discards a protocol needing another round', () => {
  vi.useFakeTimers();
  function* longProtocol(): ReturnType<typeof setupSunCard> {
    for (let i=0; i<=40; i++) yield [Buffer.from([i])];
    return 1;
  }
  const sessions = new SunSetupSessions(longProtocol);
  let result = sessions.start(binding);
  for (let round = 1; round <= 40; round++) {
    if (result.status !== 'commands') throw new Error('Premature expiry');
    expect(result.round).toBe(round);
    result = sessions.next(binding, result.sessionId, round, ['9000']);
  }
  expect(result).toEqual({status:'session_unavailable'});
});

it('returns only fixed error codes for faulty card replies and missing configuration', () => {
  vi.useFakeTimers();
  const sessions = new SunSetupSessions(factory);
  const result = sessions.start(binding);
  if (result.status !== 'commands') throw new Error('Missing commands');
  expect(sessions.next(binding, result.sessionId, result.round, ['deadbeef'])).toEqual({status:'card_not_supported'});
  expect(new SunSetupSessions((org, id) => setupSunCard(org, id, {})).start(binding)).toEqual({status:'sun_not_configured'});
});

it.each(['9', '00900', '9000zz', '00'.repeat(129)])('rejects invalid reply framing without exposing the input', value => {
  vi.useFakeTimers();
  const sessions = new SunSetupSessions(factory);
  const started = sessions.start(binding);
  if (started.status !== 'commands') throw new Error('Missing commands');
  expect(sessions.next(binding, started.sessionId, started.round,[value])).toEqual({status:'card_not_supported'});
  expect(sessions.next(binding, started.sessionId, started.round,['9000'])).toEqual({status:'session_unavailable'});
});
