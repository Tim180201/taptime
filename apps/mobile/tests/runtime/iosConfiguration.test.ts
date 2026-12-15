import { APP_NAME } from '../../../../shared/product';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const config = require('../../app.config.js');
const eas = require('../../eas.json');

describe('T-072 iOS configuration', () => {
  it('uses the chosen bundle ID and a TestFlight store profile without changing Android distribution', () => {
    expect(config.android.package).toBe('de.taptura.app');
    expect(config.ios.associatedDomains).toEqual(['applinks:taptura.de']);
    expect(config.ios.bundleIdentifier).toBe('com.tim180201.mobile');
    expect(eas.build['production-validation'].ios).toMatchObject({ distribution: 'store', simulator: false });
    expect(eas.build['production-validation'].distribution).toBe('internal');
    expect(eas.build['production-validation'].android).toEqual({ buildType: 'apk' });
  });
  it('generates TAG permission and German purpose text for the tag-reader path', async () => {
    const [, options] = config.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'react-native-nfc-manager');
    const plugin = require('react-native-nfc-manager/app.plugin.js');
    const result = plugin({ name: 'NFC test', slug: 'nfc-test' }, options);
    const entitlements = await result.mods.ios.entitlements({ ...result, modRequest: {}, modResults: {} });
    expect(entitlements.modResults['com.apple.developer.nfc.readersession.formats']).toEqual(['TAG']);
    const plist = await result.mods.ios.infoPlist({ ...result, modRequest: {}, modResults: {} });
    expect(plist.modResults.NFCReaderUsageDescription).toBe(`${APP_NAME} liest NFC-Karten zur Zeiterfassung und beschreibt sie beim Zuordnen.`);
    expect(plist.modResults['com.apple.developer.nfc.readersession.iso7816.select-identifiers']).toEqual(['D2760000850101']);
    expect(plist.modResults['com.apple.developer.nfc.readersession.felica.systemcodes']).toBeUndefined();
  });
  it('includes the same SystemBootTime declaration in the app and native pod manifests', () => {
    const manifest = require('@expo/plist').default.parse(readFileSync(new URL('../../modules/taptime-monotonic-clock/ios/PrivacyInfo.xcprivacy', import.meta.url), 'utf8'));
    expect(config.ios.privacyManifests.NSPrivacyAccessedAPITypes).toContainEqual(manifest.NSPrivacyAccessedAPITypes[0]);
    expect(manifest.NSPrivacyAccessedAPITypes[0]).toEqual({
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
      NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
    });
  });
});

it('includes the MiFare ISO 7816 extension once in the Expo iOS app and writes its reader settings', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const template = join(require.resolve('expo/package.json'), '../template.tgz');
  const source = (name:string) => execFileSync('tar',['-xOf',template,'package/ios/' + name],{encoding:'utf8'});
  const dir = mkdtempSync(join(tmpdir(), 'taptura-nfc-'));
  try {
    const path = join(dir, 'project.pbxproj');
    writeFileSync(path, source('HelloWorld.xcodeproj/project.pbxproj'));
    const project = require('xcode').project(path);
    project.parseSync();
    const modRequest = {platformProjectRoot: dir, platform:'ios'};
    expect(config.plugins).toContain('./plugins/withTapturaMiFare');
    const plugin = require('../../plugins/withTapturaMiFare')({name:'Test', slug:'test'});
    for (let i=0; i<2; i++) await plugin.mods.ios.xcodeproj({...plugin,modRequest,modResults:project});
    const files = project.pbxSourcesBuildPhaseObj(project.getFirstTarget().uuid).files;
    expect(files.filter((file:{comment:string}) => file.comment === 'TapturaMiFare.m in Sources')).toHaveLength(1);
    const bridge = readFileSync(join(dir,'TapturaMiFare.m'),'utf8');
    expect(bridge).toContain('sendMiFareISO7816Command:apdu');
    expect(bridge).toContain('arrayByAddingObjectsFromArray:@[@(sw1), @(sw2)]');
    expect(bridge).not.toMatch(/NSLog|os_log|sendMiFareCommand:/);
    const plist = require('@expo/plist').default;
    const [, options] = config.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'react-native-nfc-manager');
    const nfc = require('react-native-nfc-manager/app.plugin.js')({name:'Test',slug:'test'},options);
    const info = await nfc.mods.ios.infoPlist({...nfc,modRequest,modResults:plist.parse(source('HelloWorld/Info.plist'))});
    const rights = await nfc.mods.ios.entitlements({...nfc,modRequest,modResults:{}});
    expect(plist.parse(plist.build(info.modResults))).toMatchObject({
      'com.apple.developer.nfc.readersession.iso7816.select-identifiers':['D2760000850101'],
      NFCReaderUsageDescription:expect.stringContaining('NFC-Karten'),
    });
    expect(plist.parse(plist.build(rights.modResults))['com.apple.developer.nfc.readersession.formats']).toEqual(['TAG']);
  } finally { rmSync(dir, {recursive:true, force:true}); }
});
