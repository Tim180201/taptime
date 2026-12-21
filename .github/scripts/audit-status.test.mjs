import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { auditStatus } from './audit-status.mjs';

const packages = { 'node_modules/demo': { version: '1.0.0' } };
const advisory = { url: 'https://github.com/advisories/GHSA-demo', source: 10, severity: 'high' };
const demo = { nodes: Object.keys(packages), via: [advisory], severity: 'high', isDirect: false };
const entry = {
  reason: 'Gerätetest erforderlich', expires: '2027-01-05',
  finding: { severity: 'high', direct: false, nodes: ['node_modules/demo@1.0.0'], via: ['GHSA-demo #10 high'] },
};
const report = vulnerabilities => ({
  auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: { total: Object.keys(vulnerabilities).length } },
});
const check = (vulnerabilities, decision = entry, day = '2027-01-04') =>
  auditStatus(report(vulnerabilities), 1, packages, { demo: decision }, day);

test('a deferred package remains visible once, with its reason and deadline', () => {
  assert.deepEqual(check({ demo }), { failed: false, lines: [
    'ZURÜCKGESTELLT demo (high) bis 2027-01-05 – Gerätetest erforderlich',
  ] });
  const clean = auditStatus(report({}), 0, packages, { demo: entry }, '2027-01-06');
  assert.equal(clean.failed, false);
  assert.match(clean.lines[0], /^ENTFALLEN/);
});

test('new packages, advisories, changed versions and escalation stay red', () => {
  const mixed = check({ newPackage: demo, demo });
  assert.equal(mixed.failed, true);
  assert.match(mixed.lines[0], /^NEU.*newPackage/);
  assert.match(mixed.lines[1], /^ZURÜCKGESTELLT/);
  for (const change of [
    { via: [...demo.via, { ...advisory, source: 11 }] },
    { via: [{ ...advisory, source: 11 }] },
    { via: [{ ...advisory, url: 'https://github.com/advisories/GHSA-other' }] },
    { via: [{ ...advisory, severity: 'critical' }] },
    { via: ['other'] }, { severity: 'critical' }, { isDirect: true },
  ]) assert.equal(check({ demo: { ...demo, ...change } }).failed, true);
  const updated = { 'node_modules/demo': { version: '1.0.1' } };
  assert.equal(auditStatus(report({ demo }), 1, updated, { demo: entry }, '2027-01-04').failed, true);
});

test('expiration starts at the UTC date boundary and cannot be masked by a later match', () => {
  for (const day of ['2027-01-05', '2027-01-06']) {
    const result = auditStatus(report({ demo, other: demo }), 1, packages,
      { demo: entry, other: { ...entry, expires: '2027-01-07' } }, day);
    assert.equal(result.failed, true);
    assert.match(result.lines[0], /^ABGELAUFEN/);
  }
  for (const invalid of [{ reason: '  ' }, { expires: '2027-02-29' }, { expires: '20270105' }]) {
    assert.throws(() => check({ demo }, { ...entry, ...invalid }), /Invalid deferral/);
  }
});

test('a failed or inconsistent npm report never passes as empty or deferred', () => {
  const valid = report({ demo });
  for (const [data, status] of [
    [report({}), 1], [valid, 2], [{ ...valid, error: {} }, 1], [{ ...valid, auditReportVersion: 3 }, 1],
    [{ ...valid, vulnerabilities: {} }, 0], [report([]), 0], [report(''), 0],
  ]) assert.throws(() => auditStatus(data, status, packages, { demo: entry }, '2027-01-04'), /npm audit failed/);
});

test('workflow passes npm JSON and exit status to the gate and keeps image failures blocking', () => {
  const job = parse(readFileSync('.github/workflows/audit.yml', 'utf8')).jobs.audit;
  const step = job.steps.find(s => s.run?.includes('npm audit'));
  assert.notEqual(step['continue-on-error'], true);
  const images = job.steps.find(s => s.run?.includes('trivy'));
  assert.match(images.if, /!cancelled\(\)/);
  assert.notEqual(images['continue-on-error'], true);
  assert.match(images.run, /--exit-code 1 .*\|\| result=1/);
  assert.match(images.run, /exit "\$result"/);
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  try {
    const run = (input, status) => spawnSync('bash', ['-eo', 'pipefail', '-c', `
      npm() { [[ "$*" == "audit --package-lock-only --json" ]] || return 2; cat; return ${status}; }
      ${step.run}`], { input, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: dir } });
    assert.equal(run(JSON.stringify(report({})), 0).status, 0);
    assert.notEqual(run(JSON.stringify(report({})), 1).status, 0);
    assert.notEqual(run('invalid', 1).status, 0);
    const fresh = run(JSON.stringify(report({ demo: { ...demo, nodes: ['node_modules/yaml'] } })), 1);
    assert.match(fresh.stdout, /^NEU/);
    assert.equal(fresh.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
