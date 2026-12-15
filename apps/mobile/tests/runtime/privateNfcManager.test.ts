import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const plugin = require('../../plugins/withPrivateNfcManager');

it('builds the autolinked Android NFC manager from log-free sources for every variant', async () => {
  expect(require('../../app.config.js').plugins).toContain('./plugins/withPrivateNfcManager');
  const root = mkdtempSync(join(tmpdir(), 'taptura-nfc-'));
  try {
    const template = join(dirname(require.resolve('expo/package.json')), 'template.tgz');
    const contents = execFileSync('tar', ['-xOf',template,'package/android/settings.gradle'], {encoding:'utf8'});
    const config = plugin({name:'Test', slug:'test'});
    const modRequest = {platformProjectRoot:root, platform:'android'};
    let modResults = {contents,language:'groovy'};
    for (let i=0; i<2; i++) {
      ({modResults} = await config.mods.android.settingsGradle({...config,modRequest,modResults}));
    }
    const redirect = "project(':react-native-nfc-manager').projectDir = new File(rootDir, 'taptura-nfc-manager')";
    expect(modResults.contents.split(redirect)).toHaveLength(2);
    expect(modResults.contents.indexOf(redirect)).toBeGreaterThan(modResults.contents.lastIndexOf('autolinkLibrariesFromCommand'));
    const output = join(root,'taptura-nfc-manager');
    const input = join(dirname(require.resolve('react-native-nfc-manager/package.json')), 'android');
    for (const file of ['build.gradle','src/main/AndroidManifest.xml']) {
      expect(readFileSync(join(output,file),'utf8')).toBe(readFileSync(join(input,file),'utf8'));
    }
    const dir = 'src/main/java/community/revteltech/nfc';
    expect(readdirSync(join(output,dir)).sort()).toEqual(readdirSync(join(input,dir)).sort());
    for (const file of readdirSync(join(output,dir))) {
      const source = readFileSync(join(output,dir,file),'utf8');
      expect(source).not.toMatch(/android\.util\.Log|\bLog\s*\.|printStackTrace|System\.(out|err)|callback\.invoke\([^;]*\b(?:e|ex)\b/);
    }
    const manager = readFileSync(join(output,dir,'NfcManager.java'),'utf8');
    expect(manager).toContain('IsoDep techHandle');
    expect(manager).toContain('techHandle.transceive(bytes)');
    expect(manager).toContain('callback.invoke(ERR_TRANSCEIVE_FAIL)');
    expect(manager).toContain('callback.invoke("NFC operation failed")');
    expect(readFileSync(join(output,dir,'Util.java'),'utf8')).toMatch(/catch \(SecurityException e\)\s*\{\s*json\.put\("canMakeReadOnly", JSONObject.NULL\)/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

it.each(['ex.printStackTrace();','System.err.println(tag);','Log.e(TAG,\n "error", e);','callback.invoke(ex.getMessage());'])(
  'stops prebuild if a new native diagnostic path is not handled (%#)', source => {
    expect(() => plugin.privateSource(source)).toThrow('Review native NFC diagnostics');
  });
