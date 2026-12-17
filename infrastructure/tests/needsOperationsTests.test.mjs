import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { needsOperationsTests } from './needsOperationsTests.mjs';

test('operations selection covers the full push and PR, falling back to testing on uncertainty', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'operations-ci-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=CI', '-c', 'user.email=ci@example.invalid', '-c', 'commit.gpgSign=false', ...args,
  ], { cwd, encoding: 'utf8' }).trim();
  const commit = path => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), 'fixture');
    git('add', path);
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const push = (before, after) => needsOperationsTests('push', { before, after }, cwd);
  const pr = (base, head) => needsOperationsTests('pull_request', {
    pull_request: { base: { sha: base }, head: { sha: head } },
  }, cwd);

  git('init', '-q', '-b', 'main');
  const fork = commit('README.md');
  const base = commit('infrastructure/deploy');
  assert.equal(push(fork, base), true);
  git('checkout', '-qb', 'topic', fork);
  const unrelated = commit('apps/mobile/index.js');
  assert.equal(push(fork, unrelated), false);
  assert.equal(pr(base, unrelated), false);
  let before = unrelated;
  for (const path of ['infrastructure/tests/run-operations-tests.sh', 'scripts/changedInputs.mjs', '.github/workflows/ci.yml']) {
    const after = commit(path);
    assert.equal(push(before, after), true, path);
    before = after;
  }
  const head = commit('CHANGELOG.md');
  assert.equal(pr(base, head), true);
  assert.equal(push(unrelated, head), true);
  assert.equal(push(before, head), false);
  assert.equal(push(undefined, head), true);
  assert.equal(pr('f'.repeat(40), head), true);
  assert.equal(needsOperationsTests('unknown', {}, cwd), true);
});
