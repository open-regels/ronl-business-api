// Tests for ../compose.yml (#578): the compose project that runs ACC Keycloak
// on vm-cprmv-acc. Reads what Docker Compose itself resolves
// (`docker compose config --format json`), so a test fails on what the VM
// would run, not on how the file happens to be written. Needs Docker; nothing
// is started. Run with `node --test deployment/keycloak-acc/test/compose.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPOSE = fileURLToPath(new URL('../compose.yml', import.meta.url));
const KEYCLOAK = 'keycloak-acc';
const POSTGRES = 'keycloak-acc-postgres';

function config(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-acc-compose-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(
    envFile,
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n')
  );
  const r = spawnSync(
    'docker',
    ['compose', '-f', COMPOSE, '--env-file', envFile, 'config', '--format', 'json'],
    // Only what the test sets: a KC_DB_PASSWORD in the caller's shell must not
    // make the "unset" case pass.
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } }
  );
  fs.rmSync(dir, { recursive: true, force: true });
  return r;
}

const ok = config({ KEYCLOAK_ADMIN_PASSWORD: 'x', KC_DB_PASSWORD: 'y' });
const project = ok.status === 0 ? JSON.parse(ok.stdout) : null;
const svc = (name) => {
  assert.ok(project, `docker compose config failed:\n${ok.stderr}`);
  const s = project.services[name];
  assert.ok(s, `no service ${name}`);
  return s;
};

test('the project is keycloak-acc', () => {
  assert.ok(project, `docker compose config failed:\n${ok.stderr}`);
  assert.equal(project.name, 'keycloak-acc');
  assert.deepEqual(Object.keys(project.services).sort(), [KEYCLOAK, POSTGRES]);
});

test('both images are pinned by digest; Keycloak is the 23.0 the old VM runs', () => {
  for (const name of [KEYCLOAK, POSTGRES]) {
    assert.match(svc(name).image, /@sha256:[0-9a-f]{64}$/, name);
  }
  assert.equal(
    svc(KEYCLOAK).image,
    'quay.io/keycloak/keycloak:23.0@sha256:14e99d6f5dd0516a5bdc82537b732cb85469ecdb15ad7fe5f11ff67521544db8'
  );
  assert.equal(
    svc(POSTGRES).image,
    'postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea'
  );
});

test('the Keycloak container is named keycloak-acc, which the site file proxies to', () => {
  assert.equal(svc(KEYCLOAK).container_name, 'keycloak-acc');
});

test('no realm import: the realm comes from the dump', () => {
  assert.deepEqual(svc(KEYCLOAK).command, ['start-dev']);
  for (const v of svc(KEYCLOAK).volumes ?? []) {
    assert.ok(!v.target.startsWith('/opt/keycloak/data/import'), `import mount ${v.source}`);
  }
});

test('Keycloak is on default and edge; PostgreSQL only on default', () => {
  assert.deepEqual(Object.keys(svc(KEYCLOAK).networks).sort(), ['default', 'edge']);
  assert.deepEqual(Object.keys(svc(POSTGRES).networks ?? { default: null }), ['default']);
  assert.equal(project.networks.edge.external, true);
  assert.equal(project.networks.edge.name, 'edge');
});

test('only Keycloak publishes a port, 8081 on loopback', () => {
  const ports = svc(KEYCLOAK).ports ?? [];
  assert.equal(ports.length, 1);
  assert.equal(ports[0].host_ip, '127.0.0.1');
  assert.equal(String(ports[0].published), '8081');
  assert.equal(ports[0].target, 8080);
  assert.equal((svc(POSTGRES).ports ?? []).length, 0);
});

test('the database password comes from .env, on both sides', () => {
  assert.equal(svc(KEYCLOAK).environment.KC_DB_PASSWORD, 'y');
  assert.equal(svc(POSTGRES).environment.POSTGRES_PASSWORD, 'y');
  assert.equal(svc(KEYCLOAK).environment.KEYCLOAK_ADMIN_PASSWORD, 'x');
});

test('the Keycloak settings stay as on the old VM', () => {
  const e = svc(KEYCLOAK).environment;
  assert.equal(e.KC_HOSTNAME, 'acc.keycloak.open-regels.nl');
  assert.equal(e.KC_PROXY, 'edge');
  assert.equal(e.KC_HOSTNAME_STRICT, 'false');
  assert.equal(e.KC_HTTP_ENABLED, 'true');
  assert.equal(e.KC_HTTP_RELATIVE_PATH, '/');
  assert.equal(e.KC_LOG_LEVEL, 'info');
  assert.equal(e.KC_DB, 'postgres');
  assert.equal(e.KC_DB_URL, `jdbc:postgresql://${POSTGRES}:5432/keycloak`);
});

test('the theme is mounted read-only from /opt/keycloak-acc/themes', () => {
  const m = svc(KEYCLOAK).volumes.find((v) => v.target === '/opt/keycloak/themes');
  assert.ok(m, 'no themes mount');
  assert.equal(m.type, 'bind');
  assert.equal(m.source, '/opt/keycloak-acc/themes');
  assert.equal(m.read_only, true);
});

test('the data live in named volumes on the OS disk', () => {
  assert.equal(project.volumes['keycloak-acc-db-data'].name, 'keycloak-acc-db-data');
  assert.equal(project.volumes['keycloak-acc-data'].name, 'keycloak-acc-data');
  for (const v of Object.values(project.volumes)) assert.equal(v.driver_opts, undefined);
});

test('both services rotate their logs as CPRMV does', () => {
  for (const name of [KEYCLOAK, POSTGRES]) {
    assert.deepEqual(svc(name).logging, {
      driver: 'json-file',
      options: { 'max-size': '10m', 'max-file': '3' },
    });
  }
});

test('compose refuses to run without a database password', () => {
  const r = config({ KEYCLOAK_ADMIN_PASSWORD: 'x' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /KC_DB_PASSWORD/);
});
