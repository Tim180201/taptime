import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { siteBlock } from '../caddy/tests/localCaddy.mts';

const infrastructure = new URL('../', import.meta.url);
const caddy = readFileSync(new URL('caddy/Caddyfile', infrastructure), 'utf8');
const health = 'https://api.taptura.de/health';
const portalVersion = 'https://portal.taptura.de/version.txt';
const landing = 'https://taptura.de';

const defaults = {
  deploy: {
    TAPTIME_DEPLOY_HEALTH_URL: health,
    TAPTIME_DEPLOY_ADMIN_WEB_VERSION_URL: portalVersion,
    TAPTIME_DEPLOY_OPERATOR_WEB_VERSION_URL: 'https://betreiber.tb-infra.de/version.txt',
    TAPTIME_DEPLOY_LANDING_WEB_ORIGIN: landing,
  },
  'monitoring/taptime-immediate-monitor': { TAPTIME_API_HEALTH_URL: health },
  'operations/taptime-runtime-rotate': {
    TAPTIME_RUNTIME_HEALTH_URL: health,
    TAPTIME_RUNTIME_ADMIN_VERSION_URL: portalVersion,
  },
  'operations/taptime-landing-password': { TAPTIME_LANDING_ORIGIN: landing },
};

for (const [script, expected] of Object.entries(defaults)) {
  test(`${script} uses the public endpoints served by Caddy and keeps their overrides`, () => {
    const source = readFileSync(new URL(script, infrastructure), 'utf8');
    const actual = {};
    for (const [, variable, url] of source.matchAll(/\$\{(\w+):-(https?:\/\/[^}]+)\}/g)) {
      siteBlock(caddy, new URL(url).hostname);
      actual[variable] = url;
    }
    assert.deepEqual(actual, expected);
  });
}
