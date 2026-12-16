import crypto from 'node:crypto';

const zero = Buffer.alloc(16);
const sv2Prefix = Buffer.from('3CC300010080', 'hex');

function encryptBlock(key: Buffer, block: Buffer): Buffer {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(block), cipher.final()]);
}

function double(block: Buffer): Buffer {
  const result = Buffer.alloc(16);
  let carry = 0;
  for (let i = 15; i >= 0; i--) {
    const byte = block[i]!;
    result[i] = (byte << 1) | carry;
    carry = byte >>> 7;
  }
  result[15] = result[15]! ^ (carry * 0x87);
  return result;
}

function xor(left: Buffer, right: Buffer): Buffer {
  const result = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) result[i] = left[i]! ^ right[i]!;
  return result;
}

// NIST SP 800-38B, section 6.2. The empty message has one padded final block.
export function aesCmac(key: Buffer, message: Buffer): Buffer {
  const k1 = double(encryptBlock(key, zero));
  let chain: Buffer = zero;
  let offset = 0;
  while (offset + 16 < message.length) {
    chain = encryptBlock(key, xor(chain, message.subarray(offset, offset + 16)));
    offset += 16;
  }
  const last = Buffer.alloc(16);
  const bytes = message.copy(last, 0, offset);
  const complete = bytes === 16;
  if (!complete) last[bytes] = 0x80;
  return encryptBlock(key, xor(chain, xor(last, complete ? k1 : double(k1))));
}

export function decryptPiccData(metaKey: Buffer, encrypted: Buffer): Buffer {
  const cipher = crypto.createDecipheriv('aes-128-cbc', metaKey, zero);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(encrypted), cipher.final()]);
}

export function deriveFileKey(master: Buffer, version: number, organizationId: string, uid: Buffer, keyNumber: 0 | 1 | 3 | 4 = 1): Buffer {
  if (organizationId.length !== 36 || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(organizationId)) {
    throw new Error('Invalid organization ID');
  }
  return crypto.createHmac('sha256', master).update(`taptura/ntag424/v${version}/key${keyNumber}`)
    .update(Buffer.from(organizationId.replaceAll('-', ''), 'hex')).update(uid).digest().subarray(0, 16);
}

export function sessionMacKey(fileKey: Buffer, uid: Buffer, counter: Buffer): Buffer {
  return aesCmac(fileKey, Buffer.concat([sv2Prefix, uid, counter]));
}

export function truncatedMac(sessionKey: Buffer, input: Buffer): Buffer {
  return Buffer.from(aesCmac(sessionKey, input).filter((_, index) => index % 2 === 1));
}

type Verification = { reason: 'sun_proof_missing' | 'sun_proof_invalid' }
  | { uid: string; counter: number };

function cardHex(value: unknown, length: number): value is string {
  return typeof value === 'string' && value.length === length && !/[^0-9A-F]/.test(value);
}

export function sunKeys(env: NodeJS.ProcessEnv = process.env) {
  const meta = env.TAPTIME_SUN_V1_META_KEY;
  const master = env.TAPTIME_SUN_V1_MASTER_SECRET;
  if (!meta || meta.length !== 32 || !master || master.length !== 64
    || /[^0-9a-f]/i.test(meta) || /[^0-9a-f]/i.test(master)) return null;
  return { meta: Buffer.from(meta, 'hex'), master: Buffer.from(master, 'hex') };
}

export function sunKeysConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return sunKeys(env) !== null;
}

/** Read-only lookup for a validated URI. Never verifies a MAC or claims a counter. */
export function readSunUid(proof: { k: number; e: string }) {
  if (proof.k !== 1) return { status: 'sun_version_unknown' } as const;
  const keys = sunKeys();
  if (!keys) return { status: 'sun_not_configured' } as const;
  const data = decryptPiccData(keys.meta, Buffer.from(proof.e, 'hex'));
  if (data[0] !== 0xC7) return { status: 'not_resolved' } as const;
  return { status: 'read', uid: data.subarray(1, 8).toString('hex').toUpperCase() } as const;
}

export function verifySunProof(proof: unknown, cardVersion: number, organizationId: string,
  env: NodeJS.ProcessEnv = process.env): Verification {
  const keys = sunKeys(env);
  if (proof === undefined || !keys) return { reason: 'sun_proof_missing' };
  const invalid = { reason: 'sun_proof_invalid' } as const;
  if (cardVersion !== 1 || typeof proof !== 'object' || proof === null
    || !('k' in proof) || proof.k !== cardVersion || !('e' in proof) || !cardHex(proof.e, 32)
    || !('c' in proof) || !cardHex(proof.c, 16) || Object.keys(proof).length !== 3) return invalid;
  const data = decryptPiccData(keys.meta, Buffer.from(proof.e, 'hex'));
  if (data[0] !== 0xC7) return invalid;
  const uid = data.subarray(1, 8);
  const counter = data.subarray(8, 11);
  const fileKey = deriveFileKey(keys.master, cardVersion, organizationId, uid);
  const mac = truncatedMac(sessionMacKey(fileKey, uid, counter), Buffer.alloc(0));
  if (!crypto.timingSafeEqual(mac, Buffer.from(proof.c, 'hex'))) return invalid;
  return { uid: uid.toString('hex').toUpperCase(), counter: counter.readUIntLE(0, 3) };
}
