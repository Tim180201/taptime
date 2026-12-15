import { authentication, changeKey, command, fullCommand, le, response, unsupported, verifyWrite, type Session } from './ntag424.js';
import { deriveFileKey, sunKeys, verifySunProof } from './sunProof.js';

const join = Buffer.concat;
const slots = [1, 2, 3, 4, 0] as const;
const factoryKey = Buffer.alloc(16);
const fileNo = Buffer.from([2]);
// NT4H2421Gx 8.2.3.2: file 01, NDEF File Control TLV, last byte = write access.
const ccHeader = Buffer.from('010000000f0000', 'hex');
const ccWriteAccess = Buffer.from('010e0000010000ff', 'hex');
const ndefControl = Buffer.from('0406e104010000', 'hex');
const selectNdef = Buffer.from('00a4040c07d276000085010100', 'hex');
const factorySettings = Buffer.from('0000e0ee000100', 'hex');
const type = Buffer.from('taptura.de:t');
const uri = Buffer.from('taptura.de/tag?k=1&e=' + '0'.repeat(32) + '&c=' + '0'.repeat(16));
const message = join([Buffer.from([0x94, type.length, 0]), type,
  Buffer.from([0x51, 1, uri.length + 1, 0x55, 4]), uri]);
const ndef = join([Buffer.from([0, message.length]), message]);
const piccOffset = ndef.indexOf('&e=') + 3;
const macOffset = ndef.indexOf('&c=') + 3;
// Plain file, CAR=3, read=free, write/read-write=0; counter retrieval disabled.
const settings = join([Buffer.from('4003e0c1ff21', 'hex'), le(piccOffset, 3), le(macOffset, 3), le(macOffset, 3)]);
const configured = join([Buffer.from([0]), settings.subarray(0, 3), le(256, 3), settings.subarray(3)]);

// Each Read/WriteData fits a single short frame, including the APDU header.
// GetVersion has its own three-part application protocol (NT4H2421Gx 10.5.2).
const chunks = Array.from({ length: Math.ceil(ndef.length / 32) }, (_, index) => {
  const offset = index * 32;
  const bytes = ndef.subarray(offset, offset + 32);
  return { bytes, header: join([fileNo, le(offset, 3), le(bytes.length, 3)]) };
});

type Exchange<T> = Generator<Buffer[], T, Buffer[]>;
function* exchange(commands: Buffer[]): Exchange<Buffer[]> {
  const replies = yield commands;
  if (replies.length !== commands.length) unsupported();
  return replies;
}

function* send(apdu: Buffer, status = 0x9100): Exchange<Buffer> {
  const [reply] = yield* exchange([apdu]);
  return response(reply!, status);
}

function* authenticate(slot: number, key: Buffer): Exchange<Session> {
  const [challenge] = yield* exchange([command(0x71, Buffer.from([slot, 0]))]);
  const auth = authentication(key, challenge!);
  const [answer] = yield* exchange([auth.next]);
  return auth.finish(answer!);
}

function* readNdef(): Exchange<Buffer[]> {
  const replies = yield* exchange(chunks.map(chunk => command(0xad, chunk.header)));
  return replies.map((reply, i) => {
    const bytes = response(reply);
    if (bytes.length !== chunks[i]!.bytes.length) unsupported();
    return bytes;
  });
}

function proofFromRead(bytes: Buffer) {
  const e = bytes.subarray(piccOffset, piccOffset + 32).toString('latin1');
  const c = bytes.subarray(macOffset, macOffset + 16).toString('latin1');
  const staticContent = Buffer.from(bytes);
  staticContent.fill(0x30, piccOffset, piccOffset + 32);
  staticContent.fill(0x30, macOffset, macOffset + 16);
  if (!staticContent.equals(ndef)) unsupported();
  return { k: 1, e, c };
}

export function* setupSunCard(organizationId: string, uid: string, env: NodeJS.ProcessEnv = process.env): Exchange<number> {
  const keys = sunKeys(env);
  if (!keys) throw new Error('sun_not_configured');
  const cardUid = Buffer.from(uid, 'hex');
  yield* send(selectNdef, 0x9000);
  const version = yield* exchange([command(0x60), command(0xaf), command(0xaf)]);
  const hw = response(version[0]!, 0x91af);
  const sw = response(version[1]!, 0x91af);
  const production = response(version[2]!);
  if (hw.length !== 7 || sw.length !== 7 || hw[0] !== 4 || hw[1] !== 4 || hw[3] !== 0x30
    || hw[5] !== 0x11 || hw[6] !== 5 || sw[0] !== 4 || sw[1] !== 4 || sw[2] !== 2
    || sw[3] !== 1 || sw[5] !== 0x11 || sw[6] !== 5 || ![14, 15].includes(production.length)
    // NT4H2421Gx table 58: RandomID suppresses the physical UID in GetVersion.
    || cardUid.length !== 7 || uid === '00000000000000' || !production.subarray(0, 7).equals(cardUid)) unsupported();

  const state = yield* exchange([command(0xf5, fileNo), ...slots.map(slot => command(0x64, Buffer.from([slot])))]);
  const file = response(state[0]!);
  if (!file.equals(factorySettings) && !file.equals(configured)) unsupported();
  const plan = slots.map((slot, i) => {
    const version = response(state[i + 1]!);
    if (version.length !== 1 || (version[0] !== 0 && version[0] !== 1)) unsupported();
    return { slot, installed: version[0] === 1,
      key: slot === 2 ? keys.meta : deriveFileKey(keys.master, 1, organizationId, cardUid, slot) };
  });
  // Version bytes are hints. Authenticate every actual key before the first write.
  let session: Session | undefined;
  for (const item of plan) session = yield* authenticate(item.slot, item.installed ? item.key : factoryKey);
  const master = plan.at(-1)!;
  const cc = yield* send(command(0xad, ccHeader));
  session!.counter++;
  if (cc.length !== 15 || !cc.subarray(7, 14).equals(ndefControl)) unsupported();
  const raw = yield* readNdef();
  session!.counter += chunks.length;
  if (master.installed && (!file.equals(configured) || plan.some(item => !item.installed)
    || !join(raw).equals(ndef))) unsupported();

  for (const item of plan) {
    if (item.slot === 0 || item.installed) continue;
    const [reply] = yield* exchange([changeKey(session!, item.slot, item.key, factoryKey)]);
    verifyWrite(session!, reply!);
  }
  for (const [i, chunk] of chunks.entries()) {
    if (raw[i]!.equals(chunk.bytes)) continue;
    const ack = yield* send(command(0x8d, join([chunk.header, chunk.bytes])));
    if (ack.length) unsupported();
    session!.counter++;
  }
  if (!file.equals(configured)) {
    const [reply] = yield* exchange([fullCommand(session!, 0x5f, fileNo, settings)]);
    verifyWrite(session!, reply!);
  }
  if (cc[14] !== 0xff) {
    const ack = yield* send(command(0x8d, ccWriteAccess));
    if (ack.length) unsupported();
    session!.counter++;
  }
  if (!master.installed) {
    const ack = yield* send(changeKey(session!, 0, master.key, factoryKey));
    if (ack.length) unsupported();
    yield* authenticate(0, master.key);
  }

  // Leave the application before reading: SDM mirrors only in unauthenticated state.
  yield* send(Buffer.from('00a4000c023f0000', 'hex'), 0x9000);
  yield* send(selectNdef, 0x9000);
  const verified = verifySunProof(proofFromRead(join(yield* readNdef())), 1, organizationId, env);
  if ('reason' in verified || verified.uid !== uid) unsupported();
  return verified.counter;
}
