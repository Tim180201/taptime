import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { APP_NAME } from '../../../../shared/product';

const eas = JSON.parse(readFileSync(new URL('../../eas.json', import.meta.url), 'utf8'));
function profile(name: string): any {
  const value = eas.build[name];
  if (!value) throw new Error(`Missing profile ${name}`);
  const parent = value.extends ? profile(value.extends) : {};
  return { ...parent, ...value, env: { ...parent.env, ...value.env }, ios: { ...parent.ios, ...value.ios }, android: { ...parent.android, ...value.android } };
}

function resolveAppConfig(env: Record<string, string>) {
  const result = spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(require("./app.config.js")))'], {
    cwd: new URL('../..', import.meta.url), encoding: 'utf8', env: { ...process.env, ...env },
  });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}

it('builds the store identity with production endpoints, AAB and automatic native versions', () => {
  const store = profile('store');
  expect(store.distribution).toBe('store');
  expect(store.ios).toMatchObject({ distribution: 'store', simulator: false });
  expect(store.android.buildType).toBe('app-bundle');
  expect(store.autoIncrement).toBe(true);
  expect(eas.cli.appVersionSource).toBe('remote');
  const publicValues = (env: Record<string, string>) => Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith('EXPO_PUBLIC_')));
  expect(publicValues(store.env)).toEqual(publicValues(profile('production-validation').env));
  const config = resolveAppConfig(store.env);
  expect(config.scheme).toBe('taptime');
  expect(config.name).toBe(APP_NAME);
});

it.each([
  ['store', 'de.taptura.app', 'https://api.taptura.de'],
  ['production-validation', 'de.taptura.app.productionvalidation', 'https://api.taptura.de'],
  ['physical-validation', 'de.taptura.app.validation', undefined],
] as const)('resolves the Android and iOS identities and addresses for %s', (name, androidPackage, apiUrl) => {
  const { env } = profile(name);
  const config = resolveAppConfig(env);
  expect(config.android.package).toBe(androidPackage);
  expect(config.ios.bundleIdentifier).toBe('com.tim180201.mobile');
  expect(env.EXPO_PUBLIC_TAPTIME_API_BASE_URL).toBe(apiUrl);
  expect(config.extra.nfcTagHosts).toEqual(['taptura.de', 'tb-infra.de']);
});
