import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import hosts from '../../apps/mobile/src/nfc/tagHosts.json' with { type: 'json' };

const mobile = new URL('../../apps/mobile/', import.meta.url);
const require = createRequire(new URL('package.json', mobile));
const { AndroidConfig } = require('expo/config-plugins');

export function verifyTagFilters(manifest) {
  const activity = AndroidConfig.Manifest.getRunnableActivity(manifest);
  const name = activity?.$['android:name'];
  if (!activity || (name !== '.MainActivity' && name !== `${manifest.manifest.$.package}.MainActivity`)) {
    throw new Error('Missing launchable MainActivity');
  }
  const filters = activity['intent-filter'] ?? [];
  const hasName = (entries, value) => entries?.some(entry => entry.$['android:name'] === value);

  function requireFilter(action, scheme, host, path) {
    const found = filters.some(filter =>
      hasName(filter.action, action)
      && hasName(filter.category, 'android.intent.category.DEFAULT')
      && (action !== 'android.intent.action.VIEW' || (
        filter.$?.['android:autoVerify'] === 'true'
        && hasName(filter.category, 'android.intent.category.BROWSABLE')
      ))
      && filter.data?.some(({ $: data }) =>
        data['android:scheme'] === scheme && data['android:host'] === host && data['android:path'] === path));
    if (!found) throw new Error(`Missing MainActivity filter: ${action} ${scheme}://${host}${path}`);
  }

  requireFilter('android.nfc.action.NDEF_DISCOVERED', 'vnd.android.nfc', 'ext', '/taptura.de:t');
  if (!hosts.length) throw new Error('Missing NFC tag hosts');
  for (const host of hosts) {
    requireFilter('android.nfc.action.NDEF_DISCOVERED', 'https', host, '/tag');
    requireFilter('android.intent.action.VIEW', 'https', host, '/tag');
  }
}

if (import.meta.main) {
  const path = fileURLToPath(new URL(
    'android/app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml', mobile,
  ));
  verifyTagFilters(await AndroidConfig.Manifest.readAndroidManifestAsync(path));
  console.log('Verified merged release NFC and HTTPS tag filters for MainActivity.');
}
