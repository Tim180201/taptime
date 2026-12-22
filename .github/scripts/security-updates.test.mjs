import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, matchesGlob } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

const read = path => readFileSync(path, 'utf8');
const { database, caddy } = parse(read('infrastructure/docker-compose.server.yml')).services;

test('restore, local PostgreSQL and CI use the server minor release', () => {
  const image = database.image;
  assert.ok(read('infrastructure/backup/backup.conf.example').includes(`RESTORE_IMAGE='${image}'`));
  assert.ok(read('infrastructure/postgres/Dockerfile').startsWith(`FROM ${image}\n`));
  const ci = read('.github/workflows/ci.yml');
  assert.ok(ci.includes(`run: docker pull ${image}\n`));
  const services = Object.values(parse(ci).jobs).flatMap(job => job.services?.postgres?.image ?? []);
  const [alpine] = services;
  assert.match(alpine, /^postgres:[\d.]+-alpine@sha256:[a-f0-9]{64}$/);
  assert.equal(alpine.split('@')[0], image.split('@')[0].replace('-bookworm', '-alpine'));
  assert.notEqual(alpine.split('@')[1], image.split('@')[1]);
  for (const service of services) assert.equal(service, alpine);
});

test('local Node, EAS, CI and build stages agree', () => {
  const node = read('.nvmrc').trim();
  assert.equal(JSON.parse(read('apps/mobile/eas.json')).build.base.node, node);
  for (const file of globSync('.github/workflows/*.yml')) {
    for (const [, version] of read(file).matchAll(/node-version: (\S+)/g)) assert.equal(version, node, file);
  }
  for (const file of globSync('infrastructure/*/Dockerfile')) {
    for (const [, version] of read(file).matchAll(/^FROM node:([^-]+)/gm)) assert.equal(version, node, file);
  }
});

test('Caddy helpers use the server image', () => {
  const deploy = read('infrastructure/deploy');
  assert.ok(deploy.includes(`readonly CADDY_IMAGE='${caddy.image}'`));
  for (const [, image] of deploy.matchAll(/\b(caddy:[\d.]+-alpine[^\s'"]*)/g)) assert.equal(image, caddy.image);
  assert.match(deploy, /docker create .*"\$CADDY_IMAGE"/);
  assert.match(deploy, /docker run .*"\$CADDY_IMAGE" caddy hash-password/);
  assert.ok(read('infrastructure/caddy/tests/landing-tools.Dockerfile').includes(`FROM ${caddy.image}\n`));
});

test('all external stages and fixed services keep a single digest per tag', () => {
  const images = new Map();
  function check(image) {
    assert.match(image, /:[^@\s]+@sha256:[a-f0-9]{64}$/);
    const [tag] = image.split('@');
    if (images.has(tag)) assert.equal(image, images.get(tag));
    images.set(tag, image);
  }
  for (const file of globSync('infrastructure/**/*Dockerfile')) {
    for (const [, image] of read(file).matchAll(/^FROM\s+(\S+)/gm)) if (image !== 'scratch') check(image);
  }
  for (const file of globSync('infrastructure/docker-compose.*.yml')) {
    for (const { image } of Object.values(parse(read(file)).services)) {
      if (image && !image.startsWith('ghcr.io/tim180201/taptime-backend-api:${TAPTIME_VERSION:?')) check(image);
    }
  }
});

test('weekly update groups cover the workspaces, Actions and container definitions', () => {
  const updates = parse(read('.github/dependabot.yml')).updates;
  for (const ecosystem of ['github-actions', 'npm', 'docker', 'docker-compose']) {
    const update = updates.find(entry => entry['package-ecosystem'] === ecosystem);
    assert.equal(update?.schedule.interval, 'weekly', ecosystem);
    assert.ok(Object.values(update.groups ?? {}).some(group => group.patterns.includes('*')), ecosystem);
  }
  for (const [ecosystem, pattern] of [
    ['docker', 'infrastructure/**/*Dockerfile'],
    ['docker-compose', 'infrastructure/docker-compose.*.yml'],
  ]) {
    const update = updates.find(entry => entry['package-ecosystem'] === ecosystem);
    const paths = update.directories ?? [update.directory];
    for (const file of globSync(pattern)) {
      assert.ok(paths.some(path => matchesGlob('/' + dirname(file), path)), file);
    }
  }
});

test('weekly proposals leave major upgrades and the Expo release set to manual updates', () => {
  const { updates } = parse(read('.github/dependabot.yml'));
  for (const ecosystem of ['npm', 'docker', 'docker-compose']) {
    const { ignore } = updates.find(entry => entry['package-ecosystem'] === ecosystem);
    assert.deepEqual(ignore.find(rule => rule['dependency-name'] === '*')?.['update-types'],
      ['version-update:semver-major'], ecosystem);
    if (ecosystem === 'npm') {
      const excluded = ignore.filter(rule => !rule.versions && !rule['update-types']);
      assert.deepEqual(excluded.map(rule => rule['dependency-name']).sort(),
        ['expo', 'expo-*', 'react', 'react-dom', 'react-native*']);
    }
  }
});

test('the weekly audit is separate from delivery and checks npm and images', () => {
  const workflow = parse(read('.github/workflows/audit.yml'));
  assert.ok(workflow.on.schedule[0].cron);
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  const commands = workflow.jobs.audit.steps.map(step => step.run).join('\n');
  assert.match(commands, /npm audit/);
  assert.match(commands, /trivy/);
  assert.match(commands, /docker-compose.server.yml/);
  assert.match(commands, /Dockerfile/);
});

test('compression stays inside static file handlers', () => {
  const lines = read('infrastructure/caddy/Caddyfile').split('\n').map(line => line.trim());
  assert.ok(lines.includes('file_server'));
  for (const [i, line] of lines.entries()) {
    if (line === 'file_server') assert.equal(lines[i-1], 'encode zstd gzip');
    if (line.startsWith('encode ')) assert.equal(lines[i+1], 'file_server');
  }
});

test('TCP listeners only advertise HTTP/1.1 and HTTP/2', () => {
  assert.match(read('infrastructure/caddy/Caddyfile'), /^\{\s+servers\s*\{\s+protocols h1 h2\s+\}/);
  assert.ok(caddy.ports.every(port => !port.endsWith('/udp')));
});
