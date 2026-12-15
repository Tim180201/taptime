// Fixed synthetic fixture. ChangeKey can install only the predetermined test keys.
// No transport, external input or key export; clearing RF state preserves card memory.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { aesCmac } from '../../src/sunProof.js';

export const fixtureOrganization = '00112233-4455-6677-8899-aabbccddeeff';
export const uid = '04DE5F1EACC040';
export const config = { TAPTIME_SUN_V1_META_KEY: 'aa'.repeat(16), TAPTIME_SUN_V1_MASTER_SECRET: 'bb'.repeat(32) };
const hex = (s: string) => Buffer.from(s, 'hex');
const join = Buffer.concat;
const ok = hex('9100');
const zero = Buffer.alloc(16);
const keyFor = (org: string, slot: number, cardUid = uid) => slot === 2 ? hex(config.TAPTIME_SUN_V1_META_KEY) :
  createHmac('sha256', hex(config.TAPTIME_SUN_V1_MASTER_SECRET)).update('taptura/ntag424/v1/key' + slot)
    .update(hex(org.replaceAll('-', ''))).update(hex(cardUid)).digest().subarray(0, 16);
const u16 = (n: number) => Buffer.from([n & 255, n >>> 8]);
function crypt(data: Buffer, key: Buffer, iv = zero, decrypt = false) {
  const cipher = decrypt ? createDecipheriv('aes-128-cbc', key, iv) : createCipheriv('aes-128-cbc', key, iv);
  cipher.setAutoPadding(false);
  return join([cipher.update(data), cipher.final()]);
}
const rotate = (b: Buffer) => join([b.subarray(1), b.subarray(0, 1)]);
const mac = (k: Buffer, data: Buffer) => aesCmac(k, data).filter((_, i) => i % 2 === 1);
const target = Buffer.from('taptura.de:t');
const urlHead = Buffer.from('taptura.de/tag?k=1&e=');
const dynamicOffset = 2 + 3 + target.length + 5 + urlHead.length;
const signatureOffset = dynamicOffset + 32 + 3;
function fixedSettings() {
  return Buffer.from([0x40, 0x03, 0xe0, 0xc1, 0xff, 0x21, dynamicOffset, 0, 0, signatureOffset, 0, 0, signatureOffset, 0, 0]);
}

export class SetupTestCard {
  constructor(private readonly organization = fixtureOrganization) {}

  readonly versions = [0, 0, 0, 0, 0];
  readonly writes: string[] = [];
  readonly storage = Buffer.alloc(256);
  readonly cc = join([hex('001720010000ff0406e104010000000506e10500808283'), Buffer.alloc(9)]);
  readonly keys = Array.from({length: 5}, () => Buffer.alloc(16) as Buffer);
  readonly trace: number[] = [];
  counter = 0;
  settings = hex('0000e0ee000100');
  otherCardProof = false;
  lastProof: { k: number; e: string; c: string } | undefined;
  damageMac = false;
  private rndB: Buffer | undefined;
  private slot = 0;
  private part = 0;
  private previous = -1;
  private selected = false;
  private ti: Buffer = Buffer.alloc(4);
  private enc: Buffer | undefined;
  private smMac: Buffer = zero;
  private cmdCtr = 0;

  reset() {
    this.selected = false;
    this.previous = -1;
    this.enc = undefined;
    this.rndB = undefined;
    this.part = 0;
  }

  private authenticate(data: Buffer) {
    const key = this.keys[this.slot]!;
    const clear = crypt(data, key, zero, true);
    const b = this.rndB!;
    this.rndB = undefined;
    if (!clear.subarray(16).equals(rotate(b))) return hex('91ae');
    const a = clear.subarray(0, 16);
    const mixed = Buffer.from(a.subarray(2, 8).map((value, i) => value ^ b[i]!));
    const input = join([a.subarray(0, 2), mixed, b.subarray(6), a.subarray(8)]);
    this.enc = aesCmac(key, join([hex('a55a00010080'), input]));
    this.smMac = aesCmac(key, join([hex('5aa500010080'), input]));
    this.ti = randomBytes(4);
    this.cmdCtr = 0;
    return join([crypt(join([this.ti, rotate(a), Buffer.alloc(12)]), key), ok]);
  }

  private matchesFull(ins: number, header: Buffer, desired: Buffer, received: Buffer) {
    if (!this.enc) return false;
    const ctr = u16(this.cmdCtr);
    const iv = crypt(join([hex('a55a'), this.ti, ctr, Buffer.alloc(8)]), this.enc);
    const pad = Buffer.alloc(16 - desired.length % 16);
    pad[0] = 128;
    const ciphertext = crypt(join([desired, pad]), this.enc, iv);
    const tag = mac(this.smMac, join([Buffer.from([ins]), ctr, this.ti, header, ciphertext]));
    return received.equals(join([header, ciphertext, tag]));
  }

  private writeProtected(ins: number, data: Buffer) {
    if (!this.enc || this.slot !== 0) return hex('91ae');
    const index = data[0]!;
    const newKey = keyFor(this.organization, index);
    const check = Buffer.alloc(4);
    check.writeUInt32LE((~crc32(newKey)) >>> 0);
    const expected = ins === 0x5f ? fixedSettings() :
      index === 0 ? join([newKey, Buffer.from([1])]) :
        join([Buffer.from(newKey.map((value, i) => value ^ this.keys[index]![i]!)), Buffer.from([1]), check]);
    if (!this.matchesFull(ins, data.subarray(0, 1), expected, data)) return hex('911e');
    if (ins === 0x5f) {
      if (this.settings[1] !== 0 || index !== 2) return hex('919d');
      this.settings = join([hex('00'), expected.subarray(0, 3), hex('000100'), expected.subarray(3)]);
      this.counter = 0;
      this.writes.push('settings');
    } else {
      this.keys[index] = newKey;
      this.versions[index] = 1;
      this.writes.push('key' + index);
      if (index === 0) {
        this.enc = undefined;
        return ok;
      }
    }
    const tag = mac(this.smMac, join([Buffer.from([0]), u16(++this.cmdCtr), this.ti]));
    return join([tag, ok]);
  }

  private fileRead(previous: number) {
    const file = Buffer.from(this.storage);
    if (this.settings[1] !== 0x40 || this.enc) return file;
    if (previous !== 0xad) this.counter++;
    const count = Buffer.alloc(3);
    count.writeUIntLE(this.counter, 0, 3);
    const rawUid = hex(this.otherCardProof ? '04DE5F1EACC041' : uid);
    const encrypted = crypt(join([hex('c7'), rawUid, count, Buffer.alloc(5)]), this.keys[2]!);
    const signingKey = this.otherCardProof ? keyFor(this.organization, 1, '04DE5F1EACC041') : this.keys[1]!;
    const session = aesCmac(signingKey, join([hex('3cc300010080'), rawUid, count]));
    const signature = this.damageMac ? Buffer.alloc(8) : mac(session, Buffer.alloc(0));
    this.lastProof = { k: 1, e: encrypted.toString('hex').toUpperCase(), c: signature.toString('hex').toUpperCase() };
    file.write(this.lastProof.e, this.settings.readUIntLE(10, 3));
    file.write(this.lastProof.c, this.settings.readUIntLE(16, 3));
    return file;
  }

  transceive(apdu: Buffer): Buffer {
    const ins = apdu[1]!;
    const previous = this.previous;
    this.previous = ins;
    this.trace.push(ins);
    if (apdu.equals(hex('00a4000c023f0000'))) {
      this.reset();
      return hex('9000');
    }
    if (apdu.equals(hex('00a4040c07d276000085010100'))) {
      this.reset();
      this.selected = true;
      return hex('9000');
    }
    if (!this.selected || apdu[0] !== 0x90 || apdu.length > 55) return hex('917e');
    const data = apdu.subarray(5, 5 + apdu[4]!);
    switch (ins) {
      case 0x60: this.part = 1; return hex('0404083000110591af');
      case 0xaf:
        if (this.rndB) return this.authenticate(data);
        if (this.part === 1) { this.part++; return hex('0404020101110591af'); }
        if (this.part === 2) { this.part = 0; return join([hex(uid), hex('cd65935d4021189100')]); }
        return hex('91ca');
      case 0xf5: return join([this.settings, ok]);
      case 0x64: return join([Buffer.from([this.versions[data[0]!]!]), ok]);
      case 0x71:
        this.enc = undefined;
        this.slot = data[0]!;
        this.rndB = randomBytes(16);
        return join([crypt(this.rndB, this.keys[this.slot]!), hex('91af')]);
      case 0xc4: case 0x5f: return this.writeProtected(ins, data);
      case 0xad: case 0x8d: {
        const offset = data.readUIntLE(1, 3);
        const length = data.readUIntLE(4, 3);
        if (data[0] === 1) {
          if (offset + length > this.cc.length) return hex('91be');
          if (this.enc) this.cmdCtr++;
          if (ins === 0xad) return join([this.cc.subarray(offset, offset + length), ok]);
          if (!this.enc || this.slot !== 0) return hex('91ae');
          if (data.length !== 7 + length) return hex('917e');
          data.copy(this.cc, offset, 7);
          this.writes.push('cc');
          return ok;
        }
        if (data[0] !== 2 || offset + length > 256) return hex('91be');
        if (this.enc) this.cmdCtr++;
        if (ins === 0xad) return join([this.fileRead(previous).subarray(offset, offset + length), ok]);
        if (this.settings[1] === 0x40 && (!this.enc || this.slot !== 0)) return hex('91ae');
        data.copy(this.storage, offset, 7);
        this.writes.push('data' + offset);
        return ok;
      }
      default: return hex('911c');
    }
  }
}
