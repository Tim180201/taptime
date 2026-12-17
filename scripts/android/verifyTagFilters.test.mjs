import assert from 'node:assert/strict';
import test from 'node:test';
import { mutateAndroidManifest } from '../../apps/mobile/plugins/withNfcTagDispatch.js';
import hosts from '../../apps/mobile/src/nfc/tagHosts.json' with { type: 'json' };
import { verifyTagFilters } from './verifyTagFilters.mjs';

function fixture() {
  const activity = {
    $: { 'android:name': 'example.MainActivity' },
    'intent-filter': [{
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    }],
  };
  const manifest = mutateAndroidManifest({
    manifest: { $: { package: 'example' }, application: [{ activity: [activity] }] },
  }, hosts);
  return { manifest, filters: activity['intent-filter'] };
}

test('each NFC and verified link filter must still exist on the launcher after merging', () => {
  const { manifest, filters } = fixture();
  verifyTagFilters(manifest);
  for (const filter of filters.filter(entry => entry.data)) {
    const index = filters.indexOf(filter);
    filters.splice(index, 1);
    manifest.manifest.application[0].activity.push({ $: { 'android:name': 'Other' }, 'intent-filter': [filter] });
    assert.throws(() => verifyTagFilters(manifest), /Missing MainActivity filter/);
    filters.splice(index, 0, filter);
  }
});

test('the exact URI, action and categories must belong to the same filter', () => {
  for (const change of [
    filter => { filter.data[0].$['android:path'] = '/tags'; },
    filter => { filter.data[0].$['android:scheme'] = 'http'; },
    filter => { filter.data[0].$['android:host'] = 'other.example'; },
    filter => { filter.$['android:autoVerify'] = 'false'; },
    filter => { filter.category.shift(); },
    filter => { filter.category.pop(); },
  ]) {
    const { manifest, filters } = fixture();
    change(filters.find(filter => filter.$?.['android:autoVerify']));
    assert.throws(() => verifyTagFilters(manifest), /Missing MainActivity filter/);
  }
});
