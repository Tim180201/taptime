import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSunUid, decryptPiccData, deriveFileKey, sessionMacKey, truncatedMac, verifySunProof } from '../src/sunProof.js';

const hex = (s: string) => Buffer.from(s, 'hex');
const zero = Buffer.alloc(16);
const uid = hex('04DE5F1EACC040');
const env = { TAPTIME_SUN_V1_META_KEY: '00'.repeat(16), TAPTIME_SUN_V1_MASTER_SECRET: '00'.repeat(32) };
const organizationId = '00000000-0000-0000-0000-000000000000';
const proof = {k: 1, e: '0AD754AD1B2F7F26BB8C3009BE17EEEE', c: 'E30D6F4495F8D964'};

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
  // D-205, independently computed with Python hmac and uuid.UUID.bytes.
  it.each([
    ['00000000-0000-0000-0000-000000000000', 1, 0, '3a97d8bb774e0d11d8ea4ffe322e6504'],
    ['00000000-0000-0000-0000-000000000000', 1, 1, '4ae8eaadbce2714a58f902026fc0f6e5'],
    ['00000000-0000-0000-0000-000000000000', 1, 3, '1eceb5b1c857d9571384d8b54266fc93'],
    ['00000000-0000-0000-0000-000000000000', 1, 4, 'f325daf496836bfc94a6613adecff091'],
    ['00000000-0000-0000-0000-000000000000', 2, 0, '707e46ff326394b5f20f6ab7cbe2af0b'],
    ['00000000-0000-0000-0000-000000000000', 2, 1, '03ed8b25ef39a0f8f4e9bb1ec8bf9e89'],
    ['00000000-0000-0000-0000-000000000000', 2, 3, 'e2302743313fdad5e6ec884829a35ce7'],
    ['00000000-0000-0000-0000-000000000000', 2, 4, '72c6ad4692342658f1e45774ec3cfb1a'],
    ['00112233-4455-6677-8899-aabbccddeeff', 1, 0, 'ca4be946e2c5c83597ade7993b3a4d24'],
    ['00112233-4455-6677-8899-aabbccddeeff', 1, 1, '23305f5ff24756def8d72821b351a8d2'],
    ['00112233-4455-6677-8899-aabbccddeeff', 1, 3, 'f75f68ff75d88a33dc3d2b421ed963d8'],
    ['00112233-4455-6677-8899-aabbccddeeff', 1, 4, '9d2d1ad00914fcafd4571d0e3f7cb2f2'],
    ['00112233-4455-6677-8899-aabbccddeeff', 2, 0, 'f2f9d74be5589c7506092a052af078fe'],
    ['00112233-4455-6677-8899-aabbccddeeff', 2, 1, '53905930b1da6d98fbd510370b75588c'],
    ['00112233-4455-6677-8899-aabbccddeeff', 2, 3, '454ee84a4e41b034337fe08eb70f250b'],
    ['00112233-4455-6677-8899-aabbccddeeff', 2, 4, 'b21749c1661c2e794ebf2daa9da45ff6'],
  ] as const)('binds organization %s, version %i and slot %i', (org, version, slot, expected) => {
    expect(deriveFileKey(Buffer.alloc(32), version, org, uid, slot)).toEqual(hex(expected));
  });
  it('rejects malformed organization IDs before HMAC', () => {
    expect(() => deriveFileKey(Buffer.alloc(32), 1, 'bad', uid)).toThrow('Invalid organization ID');
  });
  it('resolves only the supported PICC format without a signature or counter decision', () => {
    try {
      for (const [key,value] of Object.entries(env)) vi.stubEnv(key,value);
      expect(readSunUid(proof)).toEqual({status:'read',uid:'04DE5F1EACC040'});
      expect(readSunUid({...proof,e:'16EB2B1D088FF967DB11B990224422A1'})).toEqual({status:'not_resolved'});
      expect(readSunUid({...proof,k:2})).toEqual({status:'sun_version_unknown'});
      vi.stubEnv('TAPTIME_SUN_V1_MASTER_SECRET','');
      expect(readSunUid(proof)).toEqual({status:'sun_not_configured'});
    } finally { vi.unstubAllEnvs(); }
  });
  it('uses the constant-time primitive for both matching and mismatching signatures', () => {
    const compare = vi.spyOn(crypto, 'timingSafeEqual');
    expect(verifySunProof(proof, 1, organizationId, env)).toEqual({uid: '04DE5F1EACC040', counter: 66051});
    expect(verifySunProof({...proof, c: '00'.repeat(8)}, 1, organizationId, env)).toEqual({reason:'sun_proof_invalid'});
    expect(compare).toHaveBeenCalledTimes(2);
  });
  it.each([
    ['wrong proof version', {...proof, k: 2}],
    ['other PICC tag', {k: 1, e: '16EB2B1D088FF967DB11B990224422A1', c: 'E30D6F4495F8D964'}],
    ['short ciphertext', {...proof, e: proof.e.slice(2)}],
    ['long signature', {...proof, c: proof.c + '00'}],
    ['lowercase ciphertext', {...proof, e: proof.e.toLowerCase()}],
    ['lowercase signature', {...proof, c: proof.c.toLowerCase()}],
    ['nonhex', {...proof, e: 'Z' + proof.e.slice(1)}],
    ['extra field', {...proof, extra: true}],
    ['null', null],
  ])('reviews %s', (_, input) => {
    expect(verifySunProof(input, 1, organizationId, env)).toEqual({reason:'sun_proof_invalid'});
  });
  it('rejects a matching but unsupported card and proof version', () => {
    expect(verifySunProof({...proof,k:2,c:'87120A92C2A238F4'}, 2, organizationId, env)).toEqual({reason:'sun_proof_invalid'});
  });
  it('treats missing proof or incomplete or malformed keys as missing evidence', () => {
    expect(verifySunProof(undefined, 1, organizationId, env)).toEqual({reason:'sun_proof_missing'});
    for (const disabled of [{}, {...env,TAPTIME_SUN_V1_META_KEY:undefined}, {...env,TAPTIME_SUN_V1_MASTER_SECRET:undefined},
      {...env,TAPTIME_SUN_V1_META_KEY:'ff'}, {...env,TAPTIME_SUN_V1_MASTER_SECRET:'xx'.repeat(32)}]) {
      expect(verifySunProof(proof, 1, organizationId, disabled)).toEqual({reason:'sun_proof_missing'});
    }
  });
});
