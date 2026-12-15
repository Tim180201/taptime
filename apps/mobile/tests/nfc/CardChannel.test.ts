import { beforeEach, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  setupNotConfigured: vi.fn(), record: vi.fn(),
  connect: vi.fn(), getTag: vi.fn(), cancelTechnologyRequest: vi.fn(), isoDepHandler: { transceive: vi.fn() },
  tapturaSupportsMiFareISO7816: vi.fn(), tapturaMiFareISO7816: vi.fn(),
}));
vi.mock('react-native', () => ({ NativeModules: { NfcManager: native } }));
vi.mock('expo-modules-core', () => ({requireOptionalNativeModule: () => native}));
vi.mock('react-native-nfc-manager', () => ({ default: native, NfcTech: { MifareIOS: 'mifare', IsoDep: 'IsoDep' } }));
import { androidChannel, iosChannel } from '../../src/nfc/CardChannel';
import { recordNfcDiagnostic as androidDiagnostic } from '../../src/nfc/IosNfcDiagnostics.android';
import { recordNfcDiagnostic as iosDiagnostic } from '../../src/nfc/IosNfcDiagnostics.ios';

const tag = { id: '04000000000001', techTypes: ['android.nfc.tech.IsoDep'], ndefMessage: [] };
const command = [144, 96, 0, 0, 0];
const response = [21, 145, 0];
beforeEach(() => {
  vi.resetAllMocks();
  native.getTag.mockResolvedValue(tag);
  native.isoDepHandler.transceive.mockResolvedValue(response);
});
it('emits only a content-free configuration marker to the native diagnostic modules', () => {
  androidDiagnostic('read', 20, 1);
  androidDiagnostic('sun_not_configured', 0, -1);
  iosDiagnostic('sun_not_configured', 0, -1);
  expect(native.setupNotConfigured).toHaveBeenCalledExactlyOnceWith();
  expect(native.record).toHaveBeenCalledExactlyOnceWith('sun_not_configured',0,-1);
});
it('connects Android IsoDep once to the discovery already held, then releases it', async () => {
  const link = androidChannel(tag)!;
  await link.connect();
  expect(native.connect).toHaveBeenCalledExactlyOnceWith(['IsoDep']);
  expect(await link.transceive(command)).toEqual(response);
  expect(native.isoDepHandler.transceive).toHaveBeenCalledExactlyOnceWith(command);
  await link.close();
  expect(native.cancelTechnologyRequest).toHaveBeenCalledOnce();
});
it('refuses another Android card and does not request ISO-DEP for a Type 2 tag', async () => {
  expect(androidChannel({ ...tag, techTypes:['android.nfc.tech.Ndef'] })).toBeUndefined();
  native.getTag.mockResolvedValueOnce({ ...tag, id:'04000000000002' });
  await expect(androidChannel(tag)!.connect()).rejects.toThrow('Card changed');
  expect(native.isoDepHandler.transceive).not.toHaveBeenCalled();
});
it('uses the existing iOS ISO 7816 session, retaining the status word exactly once', async () => {
  const link = (await iosChannel({ ...tag, tech:'IsoDep' }))!;
  await link.connect();
  expect(await link.transceive(command)).toEqual(response);
  await link.close();
  expect(native.connect).not.toHaveBeenCalled();
  expect(native.cancelTechnologyRequest).not.toHaveBeenCalled();
  expect(native.tapturaMiFareISO7816).not.toHaveBeenCalled();
});
it('uses Core NFC ISO 7816 only for capable MiFare families, with no raw retry', async () => {
  const mifare = { ...tag, tech:'mifare' };
  native.tapturaSupportsMiFareISO7816.mockImplementationOnce(done => done(false)).mockImplementation(done => done(true));
  expect(await iosChannel(mifare)).toBeUndefined();
  expect(await iosChannel({...tag,tech:'other'})).toBeUndefined();
  const link = (await iosChannel(mifare))!;
  native.tapturaMiFareISO7816.mockImplementationOnce((_, done) => done(response)).mockImplementationOnce((_, done) => done(null));
  expect(await link.transceive(command)).toEqual(response);
  await expect(link.transceive(command)).rejects.toThrow('Card unavailable');
  expect(native.tapturaMiFareISO7816).toHaveBeenCalledTimes(2);
  expect(native.isoDepHandler.transceive).not.toHaveBeenCalled();
});
