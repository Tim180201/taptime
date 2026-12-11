import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptPiccData, deriveFileKey, sessionMacKey, truncatedMac, verifySunProof } from '../src/sunProof.js';

const hex = (s: string) => Buffer.from(s, 'hex');
const zero = Buffer.alloc(16);
const uid = hex('04DE5F1EACC040');
const env = { TAPTIME_SUN_V1_META_KEY: '00'.repeat(16), TAPTIME_SUN_V1_MASTER_SECRET: '00'.repeat(32) };
const proof = {k: 1, e: '0AD754AD1B2F7F26BB8C3009BE17EEEE', c: '857D4768219CC428'};

describe('NXP AN12196 Rev. 2.0', () => {
  it('Table 1 – derives the session MAC key with the wire-order counter', () => {
    expect(sessionMacKey(hex('5ACE7E50AB65D5D51FD5BF5A16B8205B'), hex('04C767F2066180'), hex('010000')))
      .toEqual(hex('3A3E8110E05311F7A3FCF0D969BF2B48'));
  });
  it('Table 2 – decrypts the entire PICCData block without padding', () => {
    expect(decryptPiccData(zero, hex('EF963FF7828658A599F3041510671E88')))
      .toEqual(hex('C704DE5F1EACC0403D0000DA5CF60941'));
  });
  it('Table 4 – computes the empty-input truncated SDMMAC', () => {
    const key = sessionMacKey(zero, uid, hex('3D0000'));
    expect(key).toEqual(hex('3FB5F6E3A807A03D5E3570ACE393776F'));
    expect(truncatedMac(key, Buffer.alloc(0))).toEqual(hex('94EED9EE65337086'));
  });
  it('Table 5 – computes the nonempty, multiple-block SDMMAC', () => {
    expect(truncatedMac(hex('3ED0920E5E6A0320D823D5987FEAFBB1'), Buffer.from('CEE9A53E3E463EF1F459635736738962&cmac=')))
      .toEqual(hex('ECC1E7F6C6C73BF6'));
  });
});

describe('SUN capture verification with synthetic all-zero inputs', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('binds the raw UID and decimal version to key 1', () => {
    expect(deriveFileKey(Buffer.alloc(32), 1, uid)).toEqual(hex('e6b29ad4ab8f4d22e227c7943842c30d'));
    expect(deriveFileKey(Buffer.alloc(32), 2, uid)).toEqual(hex('28d041c6c99c36b9822178c57e619ac4'));
  });
  it('uses the constant-time primitive for both matching and mismatching signatures', () => {
    const compare = vi.spyOn(crypto, 'timingSafeEqual');
    expect(verifySunProof(proof, 1, env)).toEqual({uid: '04DE5F1EACC040', counter: 66051});
    expect(verifySunProof({...proof, c: '00'.repeat(8)}, 1, env)).toEqual({reason:'sun_proof_invalid'});
    expect(compare).toHaveBeenCalledTimes(2);
  });
  it.each([
    ['wrong proof version', {...proof, k: 2}],
    ['other PICC tag', {k: 1, e: '16EB2B1D088FF967DB11B990224422A1', c: '857D4768219CC428'}],
    ['short ciphertext', {...proof, e: proof.e.slice(2)}],
    ['long signature', {...proof, c: proof.c + '00'}],
    ['lowercase ciphertext', {...proof, e: proof.e.toLowerCase()}],
    ['lowercase signature', {...proof, c: proof.c.toLowerCase()}],
    ['nonhex', {...proof, e: 'Z' + proof.e.slice(1)}],
    ['extra field', {...proof, extra: true}],
    ['null', null],
  ])('reviews %s', (_, input) => {
    expect(verifySunProof(input, 1, env)).toEqual({reason:'sun_proof_invalid'});
  });
  it('rejects a matching but unsupported card and proof version', () => {
    expect(verifySunProof({...proof,k:2,c:'139A7275E3362303'}, 2, env)).toEqual({reason:'sun_proof_invalid'});
  });
  it('treats missing proof or incomplete or malformed keys as missing evidence', () => {
    expect(verifySunProof(undefined, 1, env)).toEqual({reason:'sun_proof_missing'});
    for (const disabled of [{}, {...env,TAPTIME_SUN_V1_META_KEY:undefined}, {...env,TAPTIME_SUN_V1_MASTER_SECRET:undefined},
      {...env,TAPTIME_SUN_V1_META_KEY:'ff'}, {...env,TAPTIME_SUN_V1_MASTER_SECRET:'xx'.repeat(32)}]) {
      expect(verifySunProof(proof, 1, disabled)).toEqual({reason:'sun_proof_missing'});
    }
  });
});
