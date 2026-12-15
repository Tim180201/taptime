import { describe, expect, it, vi } from 'vitest';
import { relayCardSetup, type Round } from '../../src/administration/SunCardSetup';
import { TapTimeAdministrationApiClient } from '../../src/administration/TapTimeAdministrationApiClient';
import { AuthenticatedHttpRequestExecutor, type AuthenticatedHttpResult } from '../../src/transport/AuthenticatedHttpRequestExecutor';

const binding = { expectedMembershipId: '10000000-0000-4000-8000-000000000001',
  nfcTagId: '20000000-0000-4000-8000-000000000001', uid: '04000000000001' };
const sessionId = '30000000-0000-4000-8000-000000000001';
const packet = { status: 'commands', sessionId, round: 1, commands: ['9060000000', '90AF000000', '90AF000000'] };
const success = { status: 'succeeded' };
const json = (body: unknown, statusCode = 200): AuthenticatedHttpResult =>
  ({ status: 'response', contentType: 'application/json', statusCode, body: JSON.stringify(body) });
function fixture() {
  const post = vi.fn<Round>().mockResolvedValueOnce(json(packet)).mockResolvedValue(json(success));
  const card = { connect: vi.fn(async () => {}), close: vi.fn(async () => {}),
    transceive: vi.fn(async (_bytes: number[]) => [0x91, 0]) };
  const report = vi.fn();
  const run = (current = () => true) => relayCardSetup(binding, card, post, current, report);
  return { card, post, report, run };
}

describe('one connected card per server session', () => {
  it('waits for each reply and posts all bytes including status words and repeated server commands in order', async () => {
    const { card, post, run } = fixture();
    let release!: (v: number[]) => void;
    card.transceive.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
      .mockResolvedValueOnce([0, 0xff, 0x91, 0xaf]);
    const pending = run();
    await vi.waitFor(() => expect(card.transceive).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledExactlyOnceWith(binding);
    release([0x0a, 0x91, 0xaf]);
    expect(await pending).toBe('done');
    expect(card.transceive.mock.calls).toEqual([[[144,96,0,0,0]], [[144,175,0,0,0]], [[144,175,0,0,0]]]);
    expect(post.mock.calls).toEqual([[binding], [{ ...binding, sessionId, round: 1, responses: ['0A91AF','00FF91AF','9100'] }]]);
    expect(card.connect).toHaveBeenCalledOnce();
    expect(card.close).toHaveBeenCalledOnce();
  });

  it.each([0, 1, 2])('stops at a lost reply in round %i, then starts a new session on the next tap', async lost => {
    const { card, post, run } = fixture();
    const rounds = [['9060000000'], ['90AF000000', '90AF000000'], ['90AD000000']];
    let attempt = 0, index = 0;
    post.mockReset().mockImplementation(async request => {
      if (!('round' in request)) { attempt++; index = 0; }
      else index++;
      return json(index === rounds.length ? success : { ...packet, sessionId: sessionId.slice(0,-1) + attempt,
        round: index + 1, commands: rounds[index] });
    });
    card.transceive.mockImplementation(async () => {
      if (attempt === 1 && index === lost) throw new Error('native transport details');
      return [0x91, 0];
    });
    expect(await run()).toBe('removed');
    expect(card.transceive).toHaveBeenCalledTimes(rounds.slice(0,lost).flat().length + 1);
    expect(post).toHaveBeenCalledTimes(lost + 1);
    expect(card.close).toHaveBeenCalledOnce();
    expect(await run()).toBe('done');
    expect(post.mock.calls[lost + 1]).toEqual([binding]);
    expect(card.close).toHaveBeenCalledTimes(2);
  });

  it.each([
    { sessionId: 'not-an-id' }, { round: 0 }, { round: '1' }, { extra: 'unexpected' }, { status: 'other' },
    { commands: [] }, { commands: Array(7).fill('9060000000') }, { commands: '9060000000' },
    { commands: ['9060000000', 'gg60000000'] }, { commands: ['906000000'] }, { commands: ['00'.repeat(56)] },
    { commands: ['90000000'] }, { commands: [1234567890] },
  ])('rejects a malformed batch before any I/O (%#)', patch => {
    const { post, card, run } = fixture();
    post.mockReset().mockResolvedValueOnce(json({ ...packet, ...patch })).mockResolvedValue(json(success));
    return run().then(result => {
      expect(result).toBe('interrupted');
      expect(card.connect).not.toHaveBeenCalled();
      expect(card.transceive).not.toHaveBeenCalled();
    });
  });
  it.each([{round:1}, {round:3}, {round:2, sessionId:binding.nfcTagId}])('stops a replay, gap or different session (%#)', async patch => {
    const { post, card, run } = fixture();
    post.mockResolvedValueOnce(json({ ...packet, ...patch }));
    expect(await run()).toBe('interrupted');
    expect(card.transceive).toHaveBeenCalledTimes(packet.commands.length);
  });
  it('limits even sequential batches to the server round budget', async () => {
    const { post, run } = fixture();
    post.mockReset().mockImplementation(async request => json('round' in request && request.round > 40
      ? success : { ...packet, round: 'round' in request ? request.round + 1 : 1 }));
    expect(await run()).toBe('interrupted');
    expect(post).toHaveBeenCalledTimes(41);
  });
  it.each([[], [0x91], [1.5, 0], [-1, 1], [1, 256], Array(129).fill(0)])('drops incomplete or invalid responses (%#)', async (...answer) => {
    const { post, card, run } = fixture();
    card.transceive.mockResolvedValueOnce(answer);
    expect(await run()).toBe('interrupted');
    expect(post).toHaveBeenCalledOnce();
    expect(card.transceive).toHaveBeenCalledOnce();
  });
  it.each(['before', 'network', 'connect', 'command', 'last'] as const)('checks ownership after each await (%s)', async when => {
    const { post, card, run } = fixture();
    let live = when !== 'before';
    if (when === 'network') post.mockReset().mockImplementation(async () => { live = false; return json(packet); });
    if (when === 'connect') card.connect.mockImplementation(async () => { live = false; });
    card.transceive.mockImplementation(async () => {
      if (when === 'command' || when === 'last' && card.transceive.mock.calls.length === 3) live = false;
      return [0x91, 0];
    });
    expect(await run(() => live)).toBe('interrupted');
    expect(post).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
    expect(card.connect).toHaveBeenCalledTimes(['network','before'].includes(when) ? 0 : 1);
    expect(card.transceive).toHaveBeenCalledTimes(when === 'last' ? 3 : when === 'command' ? 1 : 0);
  });
  it.each([
    json({error:{code:'card_not_supported'}},503), json({error:{code:'sun_not_configured'}},409),
    json({error:{code:'session_unavailable'}},409), json({error:{code:'sun_not_configured',data:'private'}},503),
    json({error:{code:'sun_not_configured'},data:'private'},503), json({error:null},503), json(packet,500),
    { ...json(packet), contentType:'text/plain' }, { ...json(packet), body:'{' }, json(success),
    {status:'transient_failure' as const},
  ])('never presents other failures or malformed responses as a successful setup (%#)', async response => {
    const { post, run, report, card } = fixture();
    post.mockReset().mockResolvedValueOnce(response).mockResolvedValue(json(success));
    expect(await run()).toBe('interrupted');
    expect(report).not.toHaveBeenCalled();
    expect(card.transceive).not.toHaveBeenCalled();
  });
  it('stops on rejected access, forbidden booking and lost contact during connect', async () => {
    const { card, post, run } = fixture();
    post.mockReset().mockResolvedValueOnce({status:'authority_rejected'}).mockResolvedValueOnce(json({},403))
      .mockResolvedValue(json(packet));
    expect(await run()).toBe('session_rejected');
    expect(await run()).toBe('forbidden');
    card.connect.mockRejectedValueOnce(new Error('unavailable'));
    expect(await run()).toBe('removed');
    expect(card.transceive).not.toHaveBeenCalled();
  });
  it('requires a clean final receipt', async () => {
    const { post, run } = fixture();
    post.mockResolvedValue(json({ ...success, sessionId }));
    expect(await run()).toBe('interrupted');
  });
  it.each(['start','step'])('preserves the configuration code through authenticated HTTP on %s only', async at => {
    const { card, report } = fixture();
    const fetch = vi.fn(async (url: string) => url.endsWith('/start') && at === 'step' ? Response.json(packet)
      : Response.json({error:{code:'sun_not_configured'}}, {status:503}));
    const executor = new AuthenticatedHttpRequestExecutor({executeAuthenticatedRequest: attempt => attempt(() => 'test')}, fetch);
    const api = new TapTimeAdministrationApiClient('https://test.invalid/', executor);
    expect(await relayCardSetup(binding, card, api.sunRound, () => true, report)).toBe('done');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual((at === 'start' ? ['start'] : ['start','step'])
      .map(route => 'https://test.invalid/v1/administration/nfc-tags/sun/' + route));
    expect(report).toHaveBeenCalledExactlyOnceWith();
    expect((await executor.post(new URL('https://test.invalid/v1/administration/nfc-tags/provision'), '{}')).status)
      .toBe('transient_failure');
  });
  it.each([429,500,502])('preserves the usual transient handling of HTTP %i during setup',async status=>{
    const executor = new AuthenticatedHttpRequestExecutor({executeAuthenticatedRequest: attempt => attempt(() => 'test')},
      async () => Response.json({error:{code:'unavailable'}}, {status}));
    expect(await executor.post(new URL('https://test.invalid/v1/administration/nfc-tags/sun/start'), '{}'))
      .toEqual({status:'transient_failure'});
  });
});
