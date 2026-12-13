import { describe, expect, it } from 'vitest';
import { setupSunCard } from '../src/sunCardSetup.js';
import { SetupTestCard, config, fixtureOrganization, uid } from './support/SetupTestCard.js';

function run(card: SetupTestCard, stop = Infinity, requestedUid = uid, organization = fixtureOrganization) {
  card.reset();
  const setup = setupSunCard(organization, requestedUid, config);
  let frame = 0;
  let step = setup.next();
  while (!step.done) {
    const replies = [];
    for (const command of step.value) {
      if (frame++ === stop) return null;
      replies.push(card.transceive(command));
    }
    step = setup.next(replies);
  }
  return step.value;
}

describe('server personalisation with a synthetic NTAG 424 DNA', () => {
  it('writes the External Type followed by the URI, enables SDM and changes AppMasterKey last', () => {
    const card = new SetupTestCard();
    expect(run(card)).toBe(1);
    expect(card.writes.at(-1)).toBe('key0');
    expect(card.versions).toEqual([1,1,1,1,1]);
    const file = card.storage.subarray(2, 2 + card.storage.readUInt16BE());
    expect(file.subarray(0, 3 + 12)).toEqual(Buffer.concat([Buffer.from([0x94,12,0]), Buffer.from('taptura.de:t')]));
    expect(file.subarray(15, 20)).toEqual(Buffer.from([0x51,1,file.length - 19,0x55,4]));
    expect(file.subarray(20).toString()).toBe('taptura.de/tag?k=1&e=' + '0'.repeat(32) + '&c=' + '0'.repeat(16));
    expect(card.trace.slice(card.trace.lastIndexOf(0xc4) + 1, -3)).toContain(0x71);
  });
  it('recovers after loss of each individual APDU or its reply, without repeating a completed write', () => {
    const reference = new SetupTestCard();
    run(reference);
    for (let stop = 0; stop <= reference.trace.length; stop++) {
      const card = new SetupTestCard();
      run(card, stop);
      expect(run(card)).toBeGreaterThan(0);
      expect(card.writes).toEqual(reference.writes);
    }
  });
  it.each([
    ['manufacturer', 0x60, 0], ['hardware family', 0x60, 1], ['hardware generation', 0x60, 3],
    ['hardware size', 0x60, 5], ['hardware protocol', 0x60, 6], ['file settings', 0xf5, 1],
    ['key version', 0x64, 0],
  ] as const)('rejects an unsupported %s before the first write', (_, ins, index) => {
    const card = new SetupTestCard();
    const flow = setupSunCard(fixtureOrganization, uid, config);
    let step = flow.next();
    expect(() => {
      while (!step.done) {
        step = flow.next(step.value.map(command => {
          const value = Buffer.from(card.transceive(command));
          if (command[1] === ins) value[index] = 0xff;
          return value;
        }));
      }
    }).toThrow(/^card_not_supported$/);
    expect(card.trace.filter(ins => [0xc4,0x8d,0x5f].includes(ins))).toEqual([]);
  });
  it('refuses inconsistent final version, preserving all card memory', () => {
    const card = new SetupTestCard();
    run(card);
    card.storage[3] = 0xff;
    card.writes.length = 0;
    expect(() => run(card)).toThrow(/^card_not_supported$/);
    expect(card.writes).toEqual([]);
  });
  it('only verifies an already personalised card and obtains a fresh counter', () => {
    const card = new SetupTestCard();
    run(card);
    card.writes.length = 0;
    expect(run(card)).toBe(2);
    expect(card.writes).toEqual([]);
  });
  it.each([0,1,2,3,4])('refuses a foreign key in slot %i before any write', slot => {
    const card = new SetupTestCard();
    card.keys[slot] = Buffer.alloc(16, 0x66);
    expect(() => run(card)).toThrow('card_not_supported');
    expect(card.trace.filter(ins => [0xc4,0x8d,0x5f].includes(ins))).toEqual([]);
    expect(card.writes).toEqual([]);
  });
  it('rejects a different physical UID before changing the card', () => {
    const card = new SetupTestCard();
    expect(() => run(card, Infinity, '04DE5F1EACC041')).toThrow('card_not_supported');
    expect(card.trace.filter(ins => [0xc4,0x8d,0x5f].includes(ins))).toEqual([]);
    expect(card.writes).toEqual([]);
  });
  it('refuses RandomID when GetVersion conceals the physical UID', () => {
    const card = new SetupTestCard();
    const flow = setupSunCard(fixtureOrganization, '00000000000000', config);
    let step = flow.next();
    expect(() => {
      while (!step.done) step = flow.next(step.value.map(command => {
        const reply = card.transceive(command);
        if (command[1] === 0xaf && reply.length === 16) reply.fill(0, 0, 7);
        return reply;
      }));
    }).toThrow('card_not_supported');
    expect(card.trace.filter(ins => [0xc4,0x8d,0x5f].includes(ins))).toEqual([]);
  });
  it('rejects an otherwise valid sample from a different card', () => {
    const card = new SetupTestCard();
    card.otherCardProof = true;
    expect(() => run(card)).toThrow('card_not_supported');
  });
  it('rejects a bad proof on the final unauthenticated read', () => {
    const card = new SetupTestCard();
    card.damageMac = true;
    expect(() => run(card)).toThrow('card_not_supported');
  });
});
