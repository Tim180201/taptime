import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TAG_HOSTS, TAG_URI } from '../../src/nfc/tagAddress';

const require = createRequire(import.meta.url);
const { AndroidConfig } = require('expo/config-plugins');
const {
  mutateAndroidManifest: mutate,
  patchMainActivityAtProjectRootAsync,
  patchMainActivitySource,
  techFilterXml,
} = require('../../plugins/withNfcTagDispatch');

function mutateAndroidManifest(manifest: object, hosts: readonly string[] = TAG_HOSTS) {
  return mutate(manifest, hosts);
}

describe('Android NFC Tag Dispatch configuration plugin', () => {
  it('shares the app host list through app.config extra and derives the write URI from its first host', () => {
    const config = require('../../app.config.js');
    const configSource = readFileSync(new URL('../../app.config.js', import.meta.url), 'utf8');
    expect(configSource).not.toMatch(/require\([^)]*\.ts['"]/u);
    expect(configSource).toContain("require('./src/nfc/tagHosts.json')");
    expect(config.extra.nfcTagHosts).toEqual(require('../../src/nfc/tagHosts.json'));
    expect(config.extra.nfcTagHosts).toEqual(TAG_HOSTS);
    expect(TAG_HOSTS).toEqual(['taptura.de', 'tb-infra.de']);
    expect(TAG_URI).toBe(`https://${TAG_HOSTS[0]}/tag`);
    const manifest = manifestFixture();
    mutateAndroidManifest(manifest, config.extra.nfcTagHosts);
    for (const host of TAG_HOSTS) expect(JSON.stringify(manifest)).toContain(`"android:host":"${host}"`);
  });

  it('adds exactly one HTTPS NDEF and VIEW filter per configured host alongside TECH', () => {
    const hosts = [...TAG_HOSTS, 'next.example.test'];
    const manifest = manifestFixture();
    mutateAndroidManifest(manifest, hosts);
    mutateAndroidManifest(manifest, hosts);
    expect((manifest.manifest.application[0].activity[0] as ReturnType<typeof activity>)['intent-filter']).toEqual([
      exactNfcFilter(),
      { ...nfcFilter('android.nfc.action.NDEF_DISCOVERED'),
        data: [{ $: { 'android:scheme': 'vnd.android.nfc', 'android:host': 'ext', 'android:path': '/taptura.de:t' } }] },
      ...hosts.flatMap((host) => [
        { ...nfcFilter('android.nfc.action.NDEF_DISCOVERED'),
          data: [{ $: { 'android:scheme': 'https', 'android:host': host, 'android:path': '/tag' } }] },
        { $: {'android:autoVerify':'true'}, action: [named('android.intent.action.VIEW')],
          category: [named('android.intent.category.DEFAULT'), named('android.intent.category.BROWSABLE')],
          data: [{ $: { 'android:scheme': 'https', 'android:host': host, 'android:path': '/tag' } }] },
      ]),
    ]);
    expect(JSON.stringify(manifest)).toContain('autoVerify');
  });

  it('canonicalizes only the exact NFC dispatch while preserving unrelated filters idempotently', () => {
    const launcherFilter = {
      action: [{
        $: { 'android:name': 'android.intent.action.MAIN' },
      }],
      category: [{
        $: { 'android:name': 'android.intent.category.LAUNCHER' },
      }],
    };
    const deepLinkFilter = {
      action: [{
        $: { 'android:name': 'android.intent.action.VIEW' },
      }],
      category: [
        { $: { 'android:name': 'android.intent.category.DEFAULT' } },
        { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
      ],
      data: [{ $: { 'android:scheme': 'taptime' } }],
    };
    const manifest = manifestFixture({
      mainFilters: [launcherFilter, deepLinkFilter],
    });
    mutateAndroidManifest(manifest);
    mutateAndroidManifest(manifest);
    const serialized = JSON.stringify(manifest);
    const mainActivity = (
      manifest.manifest.application[0].activity[0]
    ) as unknown as {
      'intent-filter': {
        action?: { $?: { 'android:name'?: string } }[];
      }[];
      'meta-data': {
        $?: {
          'android:name'?: string;
          'android:resource'?: string;
        };
      }[];
    };

    expect(serialized).toContain('android.permission.NFC');
    expect(serialized).toContain('android.nfc.action.TECH_DISCOVERED');
    expect(serialized).toContain('@xml/taptime_nfc_tech_filter');
    expect(serialized).not.toContain('android.nfc.action.TAG_DISCOVERED');
    expect(serialized).toContain('NDEF_DISCOVERED');
    expect(serialized.match(/android\.permission\.NFC/g)).toHaveLength(1);
    expect(mainActivity['intent-filter']).toContain(launcherFilter);
    expect(mainActivity['intent-filter']).toContain(deepLinkFilter);
    expect(
      mainActivity['intent-filter']
        .filter((filter: {
          action?: { $?: { 'android:name'?: string } }[];
        }) => filter.action?.some((action) =>
          action.$?.['android:name']
            === 'android.nfc.action.TECH_DISCOVERED')),
    ).toHaveLength(1);
    expect(
      mainActivity['meta-data']
        .filter((metadata: {
          $?: {
            'android:name'?: string;
            'android:resource'?: string;
          };
        }) => (
          metadata.$?.['android:name']
            === 'android.nfc.action.TECH_DISCOVERED'
          && metadata.$?.['android:resource']
            === '@xml/taptime_nfc_tech_filter'
        )),
    ).toHaveLength(1);
  });

  it.each([
    {
      create: () => manifestFixture({
        additionalActivities: [activity('.MainActivity')],
      }),
      name: 'duplicate MainActivity',
    },
    {
      create: () => manifestFixture({
        mainFilters: [exactNfcFilter(), exactNfcFilter()],
      }),
      name: 'duplicate NFC filters',
    },
    {
      create: () => manifestFixture({
        mainFilters: [{
          ...exactNfcFilter(),
          action: [
            named('android.nfc.action.TECH_DISCOVERED'),
            named('android.nfc.action.TECH_DISCOVERED'),
          ],
        }],
      }),
      name: 'duplicate TECH actions',
    },
    {
      create: () => manifestFixture({
        mainMetadata: [exactNfcMetadata(), exactNfcMetadata()],
      }),
      name: 'duplicate TECH metadata',
    },
    {
      create: () => manifestFixture({
        mainFilters: [{
          action: [named('android.nfc.action.TECH_DISCOVERED')],
        }],
      }),
      name: 'missing DEFAULT category',
    },
    {
      create: () => manifestFixture({
        mainFilters: [{
          ...exactNfcFilter(),
          category: [
            named('android.intent.category.DEFAULT'),
            named('android.intent.category.BROWSABLE'),
          ],
        }],
      }),
      name: 'additional category',
    },
    {
      create: () => manifestFixture({
        mainFilters: [{
          ...exactNfcFilter(),
          data: [{ $: { 'android:mimeType': 'text/plain' } }],
        }],
      }),
      name: 'data-constrained TECH filter',
    },
    {
      create: () => manifestFixture({
        mainFilters: [{
          ...exactNfcFilter(),
          action: [
            named('android.nfc.action.TECH_DISCOVERED'),
            named('android.nfc.action.TAG_DISCOVERED'),
          ],
        }],
      }),
      name: 'TECH plus TAG action',
    },
    {
      create: () => manifestFixture({
        mainFilters: [nfcFilter('android.nfc.action.TAG_DISCOVERED')],
      }),
      name: 'TAG action',
    },
    {
      create: () => manifestFixture({
        mainFilters: [nfcFilter('android.nfc.action.NDEF_DISCOVERED')],
      }),
      name: 'unconstrained NDEF action',
    },
    {
      create: () => manifestFixture({
        mainFilters: [nfcFilter('android.nfc.action.FOREIGN')],
      }),
      name: 'foreign NFC action',
    },
    {
      create: () => manifestFixture({
        mainMetadata: [{
          $: {
            'android:name': 'android.nfc.action.TECH_DISCOVERED',
            'android:resource': '@xml/broader_nfc_filter',
          },
        }],
      }),
      name: 'wrong TECH resource',
    },
    {
      create: () => manifestFixture({
        additionalActivities: [activity(
          '.ForeignActivity',
          [exactNfcFilter()],
        )],
      }),
      name: 'foreign activity NFC filter',
    },
    {
      create: () => manifestFixture({
        aliases: [activity(
          '.ForeignAlias',
          [exactNfcFilter()],
        )],
      }),
      name: 'foreign activity-alias NFC filter',
    },
    {
      create: () => manifestFixture({
        additionalActivities: [activity(
          '.ForeignActivity',
          [],
          [exactNfcMetadata()],
        )],
      }),
      name: 'foreign activity NFC metadata',
    },
  ])('fails closed without partial mutation for $name', ({ create }) => {
    const manifest = create();
    const before = JSON.stringify(manifest);

    expect(() => mutateAndroidManifest(manifest)).toThrow(/manifest entry mismatch/u);
    expect(JSON.stringify(manifest)).toBe(before);
  });

  it.each([
    { label: 'broadened external type', data: { 'android:scheme': 'vnd.android.nfc', 'android:host': 'ext' } },
    { label: 'foreign host', data: { 'android:scheme': 'https', 'android:host': 'foreign.example', 'android:path': '/tag' } },
    { label: 'wrong scheme', data: { 'android:scheme': 'http', 'android:host': TAG_HOSTS[0], 'android:path': '/tag' } },
    { label: 'missing path', data: { 'android:scheme': 'https', 'android:host': TAG_HOSTS[0] } },
  ])('rejects $label without modifying the manifest', ({ data }) => {
    const manifest = manifestFixture({ mainFilters: [{ ...nfcFilter('android.nfc.action.NDEF_DISCOVERED'), data: [{ $: data }] }] });
    const before = JSON.stringify(manifest);
    expect(() => mutateAndroidManifest(manifest)).toThrow(/manifest entry mismatch/);
    expect(JSON.stringify(manifest)).toBe(before);
  });

  it('patches cold and warm intents exactly once without a background service', () => {
    const source = `package com.taptime.mobile

import android.os.Bundle

class MainActivity {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
}
`;
    const once = patchMainActivitySource(source);
    const twice = patchMainActivitySource(once);

    expect(twice).toBe(once);
    expect(once).toContain(
      'TapTimeNfcIngress.captureActivityCreateIntent(intent, savedInstanceState != null)',
    );
    expect(once).toContain('TapTimeNfcIngress.captureActivityDeliveryIntent(intent)');
    expect(once).toContain('TapTimeNfcIngress.closeProcessStartIntentWindow()');
    expect(once).toContain('override fun onPostResume()');
    expect(once).toContain('override fun onNewIntent(intent: Intent)');
    expect(once).not.toContain('Service');
    expect(once).not.toContain('WakeLock');
  });

  it('keeps the supported filter UID-only and technology-bounded', () => {
    const xml = techFilterXml();
    expect(xml.match(/<tech-list>/g)).toHaveLength(1);
    expect(xml.match(/<tech>/g)).toHaveLength(1);
    expect(xml).toContain('android.nfc.tech.NfcA');
    expect(xml).not.toContain('android.nfc.tech.MifareUltralight');
    expect(xml).not.toContain('android.nfc.tech.NfcB');
    expect(xml).not.toContain('android.nfc.tech.NfcF');
    expect(xml).not.toContain('android.nfc.tech.NfcV');
    expect(xml).not.toContain('Ndef');
    expect(xml).not.toContain('IsoDep');
  });

  it('adds the warm capture to an existing onNewIntent override', () => {
    const source = `package com.taptime.mobile

import android.content.Intent
import android.os.Bundle

class MainActivity {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
  }
}
`;
    const patched = patchMainActivitySource(source);
    expect(patched.match(/TapTimeNfcIngress\.captureActivityCreateIntent\(/g))
      .toHaveLength(1);
    expect(patched.match(/TapTimeNfcIngress\.captureActivityDeliveryIntent\(/g))
      .toHaveLength(1);
    expect(patchMainActivitySource(patched)).toBe(patched);
  });

  it('keeps restored queued newIntent inside the process-start window until post-resume', () => {
    const source = `package com.taptime.mobile

import android.os.Bundle

class MainActivity {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
  override fun onPostResume() {
    super.onPostResume()
  }
}
`;
    const patched = patchMainActivitySource(source);
    const superResume = patched.indexOf('super.onPostResume()');
    const closeWindow = patched.indexOf(
      'TapTimeNfcIngress.closeProcessStartIntentWindow()',
    );

    expect(superResume).toBeGreaterThan(-1);
    expect(closeWindow).toBeGreaterThan(superResume);
    expect(patchMainActivitySource(patched)).toBe(patched);
  });

  it('uses the locked Expo path API to patch the exact Kotlin MainActivity idempotently', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'taptime-nfc-plugin-'));
    const mainActivityPath = join(
      projectRoot,
      'android',
      'app',
      'src',
      'main',
      'java',
      'com',
      'taptime',
      'mobile',
      'MainActivity.kt',
    );
    const source = `package com.taptime.mobile

import android.os.Bundle

class MainActivity {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
}
`;

    try {
      mkdirSync(dirname(mainActivityPath), { recursive: true });
      writeFileSync(mainActivityPath, source, 'utf8');

      const discovered = await AndroidConfig.Paths.getMainActivityAsync(projectRoot);
      expect(discovered.path).toBe(mainActivityPath);
      expect(discovered.language).toBe('kt');

      await patchMainActivityAtProjectRootAsync(projectRoot);
      const once = readFileSync(mainActivityPath, 'utf8');
      await patchMainActivityAtProjectRootAsync(projectRoot);
      const twice = readFileSync(mainActivityPath, 'utf8');

      expect(twice).toBe(once);
      expect(once).toContain(
        'override fun onCreate(savedInstanceState: Bundle?) {\n'
        + '    TapTimeNfcIngress.captureActivityCreateIntent('
        + 'intent, savedInstanceState != null)',
      );
      expect(once).toContain(
        'override fun onNewIntent(intent: Intent) {\n'
        + '    TapTimeNfcIngress.captureActivityDeliveryIntent(intent)\n'
        + '    super.onNewIntent(intent)\n'
        + '    setIntent(intent)',
      );
      expect(once).toContain(
        'override fun onPostResume() {\n'
        + '    super.onPostResume()\n'
        + '    TapTimeNfcIngress.closeProcessStartIntentWindow()',
      );
      expect(once.match(/TapTimeNfcIngress\.captureActivityCreateIntent\(/g))
        .toHaveLength(1);
      expect(once.match(/TapTimeNfcIngress\.captureActivityDeliveryIntent\(/g))
        .toHaveLength(1);
      expect(once.match(/TapTimeNfcIngress\.closeProcessStartIntentWindow\(\)/g))
        .toHaveLength(1);
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('fails closed when the locked Expo path API cannot find MainActivity', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'taptime-nfc-plugin-missing-'));

    try {
      await expect(
        patchMainActivityAtProjectRootAsync(projectRoot),
      ).rejects.toThrow('Project file "MainActivity" does not exist');
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });
});

function named(name: string) {
  return { $: { 'android:name': name } };
}

function exactNfcFilter() {
  return nfcFilter('android.nfc.action.TECH_DISCOVERED');
}

function nfcFilter(action: string) {
  return {
    action: [named(action)],
    category: [named('android.intent.category.DEFAULT')],
  };
}

function exactNfcMetadata() {
  return {
    $: {
      'android:name': 'android.nfc.action.TECH_DISCOVERED',
      'android:resource': '@xml/taptime_nfc_tech_filter',
    },
  };
}

function activity(
  name: string,
  filters: readonly object[] = [],
  metadata: readonly object[] = [],
) {
  return {
    $: { 'android:name': name },
    'intent-filter': [...filters],
    'meta-data': [...metadata],
  };
}

function manifestFixture(options: Readonly<{
  additionalActivities?: readonly object[];
  aliases?: readonly object[];
  mainFilters?: readonly object[];
  mainMetadata?: readonly object[];
}> = {}) {
  return {
    manifest: {
      'uses-permission': [] as object[],
      application: [{
        $: {},
        activity: [
          activity(
            '.MainActivity',
            options.mainFilters,
            options.mainMetadata,
          ),
          ...(options.additionalActivities ?? []),
        ],
        'activity-alias': [...(options.aliases ?? [])],
      }],
    },
  };
}
