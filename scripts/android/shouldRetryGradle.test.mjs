import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { shouldRetryGradle } from './shouldRetryGradle.mjs';

const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
const steps = workflow.jobs['android-native'].steps;
const assemble = steps.find(step => step.run?.includes(':app:assembleRelease'));
const rateLimit = 'Failed to get resource: GET. [HTTP HTTP/1.1 429 Too Many Requests: https://repo.maven.apache.org/maven2/example.pom]';
const kotlin = 'e: file:///src/CompileProbe.kt:4:33 Initializer type mismatch: expected Int, actual String.';

test('retry failed artifact and network resolution, including the default Gradle plugin report', () => {
  for (const log of [
    rateLimit, '429 Too Many Requests', 'Received status code 429 from server', 'HTTP/1.1 429',
    '* What went wrong:\nPlugin not found\n- Plugin Repositories (could not resolve plugin artifact example:plugin:1.0)',
    "Could not resolve all files for configuration ':app:releaseRuntimeClasspath'.",
    "Could not GET 'https://repo.maven.apache.org/maven2/example.pom'.",
    "Could not HEAD 'https://repo.maven.apache.org/maven2/example.pom'.",
    'Could not download example.jar',
    'Read timed out', 'connect timed out', 'java.net.SocketTimeoutException',
    'Connection reset by peer', 'Connection aborted', 'Connection refused', 'Connection closed', 'Timeout connecting to repository',
  ]) assert.equal(shouldRetryGradle(log), true, log);
});

test('compiler, lint and verification failures take precedence over network messages in either order', () => {
  for (const error of [
    kotlin, 'Compilation error. See log for more details', 'Example.java:8: error: cannot find symbol',
    '> Task :taptime-nfc-ingress:compileReleaseKotlin FAILED', "Execution failed for task ':app:lintVitalRelease'.",
    'Lint found 1 error, 2 warnings.', '> Task :test FAILED', 'There were failing tests.',
    '> Task :app:verifyReleaseResources FAILED', 'Dependency verification failed', 'java.lang.AssertionError',
  ]) {
    assert.equal(shouldRetryGradle(error), false, error);
    assert.equal(shouldRetryGradle(`${rateLimit}\n${error}`), false, error);
    assert.equal(shouldRetryGradle(`${error}\nCould not resolve example`), false, error);
  }
});

test('unknown failures and timeouts unrelated to downloads stop immediately', () => {
  for (const log of [
    'Could not get unknown property android', '* What went wrong:\nCould not resolve example\n* What went wrong:\nOther error',
    '', 'Gradle build daemon disappeared unexpectedly', 'Timeout waiting to lock task history cache',
    `${rateLimit}\n* What went wrong:\nAndroid resource linking failed`,
  ]) assert.equal(shouldRetryGradle(log), false, log);
});

test('only dependency files, metadata and the wrapper can be restored across Android builds', () => {
  const cache = steps.find(step => step.uses?.startsWith('actions/cache@'));
  assert.match(cache.uses, /^actions\/cache@[0-9a-f]{40}$/);
  assert.equal(cache.if, assemble.if);
  assert.deepEqual(cache.with.path.trim().split('\n'), [
    '~/.gradle/caches/modules-2/files-*', '~/.gradle/caches/modules-2/metadata-*', '~/.gradle/wrapper',
  ]);
  assert.match(cache.with['restore-keys'], /runner\.os/);
  assert.ok(cache.with.key.startsWith(cache.with['restore-keys'].trim()));
  for (const path of ['package-lock.json', 'apps/mobile/app.config.js', 'apps/mobile/app.json',
    'apps/mobile/plugins/**', 'apps/mobile/modules/**/build.gradle*']) {
    assert.ok(cache.with.key.includes(`'${path}'`), path);
  }
  assert.match(assemble.run, /--no-build-cache/);
});

// Run the actual workflow loop. Each fixture supplies the exit status and stderr of one Gradle invocation.
function runStep(t, results) {
  const cwd = mkdtempSync(join(process.cwd(), '.android-ci-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'gradlew'), `#!/bin/bash
    echo run >> trace
    n=$(grep -c '^run$' trace)
    cat "output-$n" >&2 || exit 2
    grep -qx 'BUILD SUCCESSFUL' "output-$n"
  `, { mode: 0o755 });
  results.forEach((result, index) => writeFileSync(join(cwd, `output-${index + 1}`), result + '\n'));
  assert.equal(assemble.shell, 'bash');
  const run = spawnSync('bash', ['-eo', 'pipefail', '-c', `
    java() { :; }
    sleep() { echo "sleep $1" >> trace; }
    ${assemble.run}
  `], { cwd, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: cwd, GITHUB_WORKSPACE: process.cwd() } });
  assert.ok(run.stdout.includes(results[0]), run.stderr);
  return [run.status, readFileSync(join(cwd, 'trace'), 'utf8').trim().split('\n')];
}

test('the workflow preserves failures through tee and retries at most twice, after 60 and 120 seconds', t => {
  const trace = ['run', 'sleep 60', 'run', 'sleep 120', 'run'];
  assert.deepEqual(runStep(t, [rateLimit, rateLimit, rateLimit]), [1, trace]);
  assert.deepEqual(runStep(t, [rateLimit, rateLimit, 'BUILD SUCCESSFUL']), [0, trace]);
});

test('the workflow stops on success or a code failure and never reuses a previous failure log', t => {
  assert.deepEqual(runStep(t, ['BUILD SUCCESSFUL']), [0, ['run']]);
  assert.deepEqual(runStep(t, [kotlin]), [1, ['run']]);
  assert.deepEqual(runStep(t, [rateLimit, 'Out of memory']), [1, ['run', 'sleep 60', 'run']]);
  assert.deepEqual(runStep(t, [rateLimit, 'BUILD SUCCESSFUL']), [0, ['run', 'sleep 60', 'run']]);
});
