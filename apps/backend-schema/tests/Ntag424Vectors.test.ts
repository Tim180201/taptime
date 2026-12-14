import { describe, expect, it } from 'vitest';
import { authentication, changeKey, fullCommand, verifyWrite, type Session } from '../src/ntag424.js';

const hex = (bytes: string) => Buffer.from(bytes, 'hex');
function session(enc: string, mac: string, ti: string, counter: number): Session {
  return { enc: hex(enc), mac: hex(mac), ti: hex(ti), counter };
}

describe('NXP AN12196 Rev. 2.0, published AES examples', () => {
  it('Table 14 – AuthenticateEV2First part 2, its response and both session keys', () => {
    const auth = authentication(Buffer.alloc(16), hex('A04C124213C186F22399D33AC2A3021591AF'),
      hex('13C5DB8A5930439FC3DEF9A4C675360F'));
    expect(auth.next).toEqual(hex('90AF00002035C3E05A752E0144BAC0DE51C1F22C56B34408A23D8AEA266CAB947EA8E0118D00'));
    expect(auth.finish(hex('3FA64DB5446D1F34CD6EA311167F5E4985B89690C04A05F17FA7AB2F081206639100')))
      .toEqual(session('1309C877509E5A215007FF0ED19CA564','4C6626F5E72EA694202139295C7A7FC7','9D00C4DF',0));
  });
  it('Table 18 – ChangeFileSettings and response MAC', () => {
    const s = session('1309C877509E5A215007FF0ED19CA564','4C6626F5E72EA694202139295C7A7FC7','9D00C4DF',1);
    expect(fullCommand(s, 0x5f, hex('02'), hex('4000E0C1F121200000430000430000')))
      .toEqual(hex('905F0000190261B6D97903566E84C3AE5274467E89EAD799B7C1A0EF7A0400'));
    verifyWrite(s, hex('57BFF87B1241E93D9100'));
    expect(s.counter).toBe(2);
  });
  it('Table 21 – WriteData and response MAC', () => {
    const s = session('7A93D6571E4B180FCA6AC90C9A7488D4','FC4AF159B62E549B5812394CAB1918CC','7614281A',0);
    expect(fullCommand(s, 0x8d, hex('030000000A0000'), hex('0102030405060708090A')))
      .toEqual(hex('908D00001F030000000A00006B5E6804909962FC4E3FF5522CF0F8436C0C53315B9C73AA00'));
    verifyWrite(s, hex('C26D236E4A7C046D9100'));
    expect(s.counter).toBe(1);
  });
  it('Table 25 – ChangeKey for another key with CRC and verified response', () => {
    const s = session('4CF3CB41A22583A61E89B158D252FC53','5529860B2FC5FB6154B7F28361D30BF9','7614281A',2);
    expect(changeKey(s, 2, hex('F3847D627727ED3BC9C4CC050489B966'), Buffer.alloc(16)))
      .toEqual(hex('90C4000029022CF362B7BF4311FF3BE1DAA295E8C68DE09050560D19B9E16C2393AE9CD1FAC75D0CE20BCD1D06E600'));
    verifyWrite(s, hex('203BB55D1089D5879100'));
  });
  it('Table 26 – ChangeKey for AppMasterKey terminates the authenticated session', () => {
    const s = session('4CF3CB41A22583A61E89B158D252FC53','5529860B2FC5FB6154B7F28361D30BF9','7614281A',3);
    expect(changeKey(s, 0, hex('5004BF991F408672B1EF00F08F9E8647'), Buffer.alloc(16)))
      .toEqual(hex('90C400002900C0EB4DEEFEDDF0B513A03A95A75491818580503190D4D05053FF75668A01D6FDA6610234BDED643200'));
  });
});

it('rejects malformed or unauthenticated responses with a fixed message', () => {
  const challenge = hex('A04C124213C186F22399D33AC2A3021591AF');
  const auth = authentication(Buffer.alloc(16),challenge,hex('13C5DB8A5930439FC3DEF9A4C675360F'));
  for (const bad of [Buffer.alloc(1), hex('9100'), Buffer.concat([Buffer.alloc(32),hex('9100')])]) {
    expect(() => auth.finish(bad)).toThrow(/^card_not_supported$/);
  }
  expect(() => authentication(Buffer.alloc(16),hex('deadbeef91af'))).toThrow(/^card_not_supported$/);
  const s = session('1309C877509E5A215007FF0ED19CA564','4C6626F5E72EA694202139295C7A7FC7','9D00C4DF',1);
  for (const bad of [hex('9100'), hex('57BFF87B1241E93E9100'), hex('57BFF87B1241E93D91AE')]) {
    expect(() => verifyWrite(s,bad)).toThrow(/^card_not_supported$/);
    expect(s.counter).toBe(1);
  }
});
