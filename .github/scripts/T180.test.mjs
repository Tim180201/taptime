import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

const read = file => readFileSync(file, 'utf8');
const compose = parse(read('infrastructure/docker-compose.server.yml')).services;

// VORPRUEFUNG T-180 F1
test('F1 alle externen Basis- und Dienstimages sind per Digest reproduzierbar', () => {
  const sources = [...globSync('infrastructure/*/Dockerfile'), ...globSync('infrastructure/caddy/tests/*.Dockerfile')];
  const images = sources.flatMap(file => [...read(file).matchAll(/^FROM\s+(\S+)/gm)].map(m => m[1]));
  images.push(compose.database.image, compose.caddy.image);
  for (const job of Object.values(parse(read('.github/workflows/ci.yml')).jobs)) {
    if (job.services?.postgres) images.push(job.services.postgres.image);
  }
  const external = [...new Set(images)].filter(name => name !== 'scratch');
  assert.ok(external.length);
  assert.deepEqual(external.filter(name => !/@sha256:[a-f0-9]{64}$/.test(name)), []);
});

// VORPRUEFUNG T-180 F2
test('F2 offene Altlasten bestimmen nicht allein den Wochenstatus', () => {
  const steps = parse(read('.github/workflows/audit.yml')).jobs.audit.steps;
  const raw = steps.filter(s => /^npm audit --package-lock-only$/.test(s.run?.trim()) && !s['continue-on-error']);
  // Ein direkt fehlschlagender Schritt macht den Job bereits bei bekannten Meldungen rot.
  // Entfällt der Rückstand, ist eine solche strenge Prüfung wieder sinnvoll.
  const backlog = /T-180[^\n]*npm audit[^\n]*meldet noch [1-9]/.test(read('ADO/BEKANNTE_KLEINIGKEITEN.md'));
  assert.ok(!backlog || !raw.length, 'Dokumentierter Rückstand und ungefilterter npm-Exit im selben Job');
});

test('Monitor zählt abgeschlossene Fehler pro Route und meldet erst ab der Schwelle', () => {
  const source = read('infrastructure/monitoring/taptime-immediate-monitor');
  const program = source.match(/check_server_errors\(\)[\s\S]*?awk -F '"' '([^']+)'/);
  assert.ok(program);
  const event = route => JSON.stringify({error_class:'http_5xx', route}) + '\n';
  const count = input => execFileSync('awk', ['-F', '"', program[1]], {input, encoding:'utf8'}).trim();
  const below = event('session').repeat(4) + event('offline_lifecycle_v4').repeat(4);
  assert.equal(count(below), '');
  assert.equal(count(below + event('session')), 'session 5');
  assert.equal(count(below + event('offline_lifecycle_v4').repeat(2)), 'offline_lifecycle_v4 6');
});
