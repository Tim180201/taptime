import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { aesCmac, truncatedMac } from './sunProof.js';

const zero = Buffer.alloc(16);
const join = Buffer.concat;

export function unsupported(): never {
  throw new Error('card_not_supported');
}

export function le(value: number, bytes: number): Buffer {
  const buffer = Buffer.alloc(bytes);
  buffer.writeUIntLE(value, 0, bytes);
  return buffer;
}

export function command(ins: number, data: Buffer = Buffer.alloc(0)): Buffer {
  const header = Buffer.from([0x90, ins, 0, 0, data.length]);
  return data.length ? join([header, data, Buffer.from([0])]) : header;
}

export function response(bytes: Buffer, expectedStatus = 0x9100): Buffer {
  if (bytes.length < 2 || bytes.readUInt16BE(bytes.length - 2) !== expectedStatus) unsupported();
  return bytes.subarray(0, -2);
}

function aes(key: Buffer, iv: Buffer, data: Buffer, encrypt: boolean): Buffer {
  const cipher = encrypt ? createCipheriv('aes-128-cbc', key, iv) : createDecipheriv('aes-128-cbc', key, iv);
  cipher.setAutoPadding(false);
  return join([cipher.update(data), cipher.final()]);
}

function rotate(data: Buffer): Buffer {
  return join([data.subarray(1), data.subarray(0, 1)]);
}

function xor(a: Buffer, b: Buffer): Buffer {
  return Buffer.from(a.map((value, index) => value ^ b[index]!));
}

export interface Session {
  enc: Buffer;
  mac: Buffer;
  ti: Buffer;
  counter: number;
}

// NT4H2421Gx 9.1.5 and 9.1.7. Every First authentication starts a new TI and counter.
export function authentication(key: Buffer, challenge: Buffer, rndA: Buffer = randomBytes(16)) {
  const encrypted = response(challenge, 0x91af);
  if (encrypted.length !== 16) unsupported();
  const rndB = aes(key, zero, encrypted, false);
  return {
    next: command(0xaf, aes(key, zero, join([rndA, rotate(rndB)]), true)),
    finish(reply: Buffer): Session {
      const encryptedAnswer = response(reply);
      if (encryptedAnswer.length !== 32) unsupported();
      const answer = aes(key, zero, encryptedAnswer, false);
      if (!timingSafeEqual(answer.subarray(4, 20), rotate(rndA))) unsupported();
      const context = join([rndA.subarray(0, 2), xor(rndA.subarray(2, 8), rndB.subarray(0, 6)),
        rndB.subarray(6), rndA.subarray(8)]);
      const derive = (label: string) => aesCmac(key, join([Buffer.from(label, 'hex'), context]));
      return { ti: answer.subarray(0, 4), counter: 0, enc: derive('a55a00010080'), mac: derive('5aa500010080') };
    },
  };
}

export function fullCommand(session: Session, ins: number, header: Buffer, data: Buffer): Buffer {
  const counter = le(session.counter, 2);
  const iv = aes(session.enc, zero, join([Buffer.from([0xa5, 0x5a]), session.ti, counter, Buffer.alloc(8)]), true);
  const padding = Buffer.alloc(16 - data.length % 16);
  padding[0] = 0x80;
  const ciphertext = aes(session.enc, iv, join([data, padding]), true);
  const mac = truncatedMac(session.mac, join([Buffer.from([ins]), counter, session.ti, header, ciphertext]));
  return command(ins, join([header, ciphertext, mac]));
}

export function verifyWrite(session: Session, reply: Buffer): void {
  const received = response(reply);
  const next = session.counter + 1;
  const actual = truncatedMac(session.mac, join([Buffer.from([0]), le(next, 2), session.ti]));
  if (received.length !== actual.length || !timingSafeEqual(received, actual)) unsupported();
  session.counter = next;
}

// NXP CRC32 (reflected IEEE polynomial, initial FFFFFFFFh, no final complement).
function crc32(data: Buffer): Buffer {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) * 0xedb88320);
  }
  return le(crc >>> 0, 4);
}

export function changeKey(session: Session, slot: number, desired: Buffer, old: Buffer): Buffer {
  const version = Buffer.from([1]);
  // The writer is always authenticated with AppMasterKey (slot zero).
  const keyData = slot === 0 ? join([desired, version]) : join([xor(desired, old), version, crc32(desired)]);
  return fullCommand(session, 0xc4, Buffer.from([slot]), keyData);
}
