import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({platform:{OS:'ios'},lookup:vi.fn(),settings:vi.fn(async()=>{})}));
vi.mock('react-native',()=>({Platform:mocks.platform,Linking:{openSettings:mocks.settings}}));
vi.mock('expo-modules-core',()=>({requireOptionalNativeModule:mocks.lookup}));
import { createIosLockScreen, createIosStampControl } from '../../src/lockScreen/IosLockScreen';
const profiles = createRequire(import.meta.url)('../../eas.json').build;
it.each(Object.keys(profiles))('accepts only the installed Stempeln address for %s', name => {
  const profile = profiles[name];
  const config = JSON.parse(execFileSync(process.execPath, ['-e', `
    const config = require('./app.config.js');
    config.mods.ios.infoPlist({...config, modRequest:{platform:'ios'}, modResults:{}}).then(info => {
      process.stdout.write(JSON.stringify({scheme:config.scheme, native:info.modResults.TapTimeLockScreenScheme}));
    });
  `], {cwd:new URL('../../', import.meta.url), encoding:'utf8',
    env:{...process.env, ...profiles[profile.extends]?.env, ...profile.env}}));
  mocks.platform.OS = 'ios';
  mocks.lookup.mockReturnValue({takeStampRequest: () => null});
  const control = createIosStampControl(config.scheme, () => false)!;
  expect(config.native).toBeTruthy();
  expect(control.matches(config.native + '://lock-screen/stempeln')).toBe(true);
  for (const url of ['other://lock-screen/stempeln', config.scheme + '://lock-screen/capture',
    config.scheme + '://lock-screen/stempeln?data=extra', config.scheme + '://lock-screen/stempeln/']) {
    expect(control.matches(url)).toBe(false);
  }
});
it('uses the iOS module, allowlists bridge data, never prompts and uses the variant link',async()=>{
  const native={read:()=>JSON.stringify({permissionGranted:false,permissionAsked:true,capability:'hidden',keyID:'hidden'}),issue:vi.fn(async()=> 'unauthorized')};
  mocks.lookup.mockReturnValue(native);
  const port=createIosLockScreen('https://example.invalid','ios-version','taptime-production-validation')!;
  expect(mocks.lookup).toHaveBeenCalledWith('TapTimeIosLockScreen');
  expect(port.foregroundOnly).toBe(true);expect(port.read()).not.toHaveProperty('capability');expect(port.read()).not.toHaveProperty('keyID');
  expect(port.read()?.permissionGranted).toBe(false);
  expect(port.isCaptureUrl?.('taptime-production-validation://lock-screen/capture')).toBe(true);
  expect(port.isCaptureUrl?.('taptime://lock-screen/capture')).toBe(false);
  await expect(port.ensurePermission()).resolves.toBeUndefined();
  port.openSettings();expect(mocks.settings).toHaveBeenCalledOnce();
});
it('never loads an iOS module on Android',()=>{
  mocks.lookup.mockClear();mocks.platform.OS='android';
  expect(createIosLockScreen('https://example.invalid','ios-version','taptime')).toBeNull();expect(mocks.lookup).not.toHaveBeenCalled();
  expect(createIosStampControl('taptime', () => false)).toBeUndefined();
  expect(mocks.lookup).not.toHaveBeenCalled();
});
it('keeps the existing app usable if the native control bridge is unavailable', () => {
  mocks.platform.OS = 'ios';
  mocks.lookup.mockReturnValue({});
  expect(createIosStampControl('taptime', () => false)).toBeUndefined();
});
it('drains cold and warm stamp requests once even if startup and a signal overlap', () => {
  mocks.platform.OS = 'ios';
  const url = 'taptime://lock-screen/stempeln';
  let pending: string | null = url;
  let notify!: () => void;
  const remove = vi.fn();
  mocks.lookup.mockReturnValue({
    takeStampRequest() { const request = pending; pending = null; return request; },
    addListener(event: string, listener: () => void) {
      expect(event).toBe('onStampRequest');
      notify = listener;
      return {remove};
    },
  });
  const receive = vi.fn();
  const unsubscribe = createIosStampControl('taptime', () => false)!.subscribe(receive);
  expect(receive).toHaveBeenCalledExactlyOnceWith(url);
  notify();
  expect(receive).toHaveBeenCalledOnce();
  pending = url;
  notify();
  expect(receive.mock.calls).toEqual([[url], [url]]);
  unsubscribe();
  expect(remove).toHaveBeenCalledOnce();
});
it('only bridges the fixed last-tap shape and outcome codes',()=>{
  mocks.platform.OS='ios';
  const lastTap={at:'2026-11-10T07:00:00.000Z',performRan:true,appState:'background',protectedDataAvailable:false,result:'nonce_changed'};
  let raw:unknown=lastTap;
  mocks.lookup.mockReturnValue({read:()=>JSON.stringify({permissionGranted:true,permissionAsked:true,lastTap:raw})});
  const port=createIosLockScreen('https://example.invalid','test','taptime')!;
  expect(port.read()?.lastTap).toEqual(lastTap);
  for(const invalid of [{...lastTap,capability:'secret'},{...lastTap,result:'server response body'},
    {...lastTap,appState:'owner'},{...lastTap,at:'invalid'},{...lastTap,protectedDataAvailable:'yes'}]){
    raw=invalid;expect(port.read()?.lastTap).toBeUndefined();
  }
});
