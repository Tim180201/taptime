const { withSettingsGradle } = require('expo/config-plugins');
const { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

// Android can include the UID of an expired Tag in a SecurityException. The
// manager logs it before JS can catch it. Compile only a quiet copy, in every
// variant. Keep the installed package and React Native autolinking intact.
function privateSource(source) {
  const clean = source
    .replace(/^import android\.util\.Log;\r?$/gm, '')
    .replace(/^[ \t]*Log\.\w+\([^\r\n]*\);[ \t]*\r?$/gm, '')
    .replace(/callback\.invoke\((?:e[x]?\.toString\(\)|"[^"]*" \+ ex)\);/g, 'callback.invoke("NFC operation failed");');
  if (/\bLog\s*\.|printStackTrace|System\.(out|err)|callback\.invoke\([^;]*\b(?:e|ex)\b/.test(clean)) {
    throw new Error('Review native NFC diagnostics before building');
  }
  return clean;
}

module.exports = config => withSettingsGradle(config, mod => {
  const root = mod.modRequest.platformProjectRoot;
  const input = join(dirname(require.resolve('react-native-nfc-manager/package.json')), 'android');
  const output = join(root, 'taptura-nfc-manager');
  // Owned by Expo prebuild. Replace its sources on regeneration, including removed classes.
  rmSync(join(output, 'src'), { recursive: true, force: true });
  const dir = 'src/main/java/community/revteltech/nfc';
  mkdirSync(join(output, dir), { recursive: true });
  for (const file of ['build.gradle', 'src/main/AndroidManifest.xml']) {
    copyFileSync(join(input, file), join(output, file));
  }
  for (const file of readdirSync(join(input, dir))) {
    const source = readFileSync(join(input, dir, file), 'utf8');
    writeFileSync(join(output, dir, file), privateSource(source));
  }
  const redirect = "project(':react-native-nfc-manager').projectDir = new File(rootDir, 'taptura-nfc-manager')";
  if (!mod.modResults.contents.includes(redirect)) mod.modResults.contents += '\n' + redirect + '\n';
  return mod;
});

module.exports.privateSource = privateSource;
