// Tests for ../compose.yml (#615): the compose project that runs ACC's CRM on
// vm-cprmv-acc. Reads what Docker Compose itself resolves, so a test fails on what
// the VM would run, not on how the file happens to be written. Needs Docker;
// nothing is started. Run with
// `node --test deployment/crm-acc/test/compose.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPOSE = fileURLToPath(new URL('../compose.yml', import.meta.url));
const DOCKERFILE = fileURLToPath(new URL('../../../crm/Dockerfile', import.meta.url));
const CRM = 'crm-acc';
const JOBS = 'crm-acc-jobs';
const POSTGRES = 'crm-acc-postgres';
const SECRETS = {
  CRM_DB_PASSWORD: 'd',
  CRM_ADMIN_PASSWORD: 'a',
  CRM_OIDC_CLIENT_SECRET: 'c',
};

const pick = (names) => Object.fromEntries(names.map((n) => [n, process.env[n]]));

function config(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-acc-compose-'));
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
    // Only what Docker needs to run: a password in the caller's shell must not
    // make the "unset" cases pass. USERPROFILE and ProgramFiles are how Docker
    // finds its compose plugin on Windows.
    { encoding: 'utf8', env: pick(['PATH', 'HOME', 'USERPROFILE', 'ProgramFiles']) }
  );
  fs.rmSync(dir, { recursive: true, force: true });
  return r;
}

const ok = config(SECRETS);
assert.equal(ok.status, 0, ok.stderr);
const project = JSON.parse(ok.stdout);
const svc = (name) => project.services[name];

test('the project, its three services and their pinned images', () => {
  assert.equal(project.name, 'crm-acc');
  assert.deepEqual(Object.keys(project.services).sort(), [CRM, JOBS, POSTGRES]);
  for (const name of [CRM, JOBS, POSTGRES]) assert.equal(svc(name).container_name, name);
  // The major version is literal on purpose: PostgreSQL does not start on the
  // data of another major.
  assert.match(svc(POSTGRES).image, /^postgres:16-alpine@sha256:[0-9a-f]{64}$/);
});

test('the EspoCRM that runs is the one the image iou-crm is built on', () => {
  const from = /^FROM (\S+)$/m.exec(fs.readFileSync(DOCKERFILE, 'utf8'))[1];
  assert.match(from, /^espocrm:\d+\.\d+\.\d+-apache@sha256:[0-9a-f]{64}$/);
  assert.equal(svc(CRM).image, from);
  assert.equal(svc(JOBS).image, from);
});

// The VM has 2 vCPU and 8 GB, and runs Operaton, Keycloak and CPRMV too.
test('every service has a memory limit and no swap', () => {
  const mb = (name) => [svc(name).mem_limit, svc(name).memswap_limit].map((b) => b / 1024 ** 2);
  assert.deepEqual(mb(CRM), [768, 768]);
  assert.deepEqual(mb(JOBS), [384, 384]);
  assert.deepEqual(mb(POSTGRES), [384, 384]);
  assert.equal(Number(svc(CRM).cpus), 1);
  assert.equal(Number(svc(JOBS).cpus), 0.5);
  assert.equal(svc(CRM).environment.CRM_MAX_WORKERS, '10');
});

test('the CRM uses its own PostgreSQL and the three secrets', () => {
  const e = svc(CRM).environment;
  assert.equal(e.ESPOCRM_DATABASE_HOST, POSTGRES);
  assert.equal(e.ESPOCRM_DATABASE_PASSWORD, 'd');
  assert.equal(svc(POSTGRES).environment.POSTGRES_PASSWORD, 'd');
  assert.equal(e.ESPOCRM_ADMIN_PASSWORD, 'a');
  assert.equal(e.CRM_OIDC_CLIENT_SECRET, 'c');
  assert.equal(svc(CRM).depends_on[POSTGRES].condition, 'service_healthy');
});

test('the public addresses are ACC addresses over HTTPS', () => {
  const e = svc(CRM).environment;
  assert.equal(e.CRM_URL, 'https://acc.crm.open-regels.nl');
  assert.equal(e.ESPOCRM_SITE_URL, e.CRM_URL);
  for (const name of ['CRM_HOME_URL', 'CRM_KEYCLOAK_URL', 'CRM_KEYCLOAK_LOCALHOST_URL'])
    assert.match(e[name], /^https:\/\/acc\.[a-z]+\.open-regels\.nl(\/|$)/, name);
});

test('the CRM names Flevoland, and its link preview says acceptance', () => {
  const e = svc(CRM).environment;
  assert.equal(e.CRM_ORGANISATION, 'Provincie Flevoland');
  assert.equal(e.CRM_OG_TITLE_PREFIX, '[ACC] ');
  const image = new URL(`../../../crm/client/iou/img/${e.CRM_OG_IMAGE}`, import.meta.url);
  assert.ok(fs.existsSync(image), `${e.CRM_OG_IMAGE} is not in crm/client/iou/img`);
});

test('only the CRM is on edge and publishes a port, 8083 on loopback', () => {
  assert.deepEqual(Object.keys(svc(CRM).networks).sort(), ['default', 'edge']);
  assert.equal(project.networks.edge.external, true);
  const [port, ...rest] = svc(CRM).ports;
  assert.equal(rest.length, 0);
  assert.deepEqual([port.host_ip, String(port.published), port.target], ['127.0.0.1', '8083', 80]);
  for (const name of [JOBS, POSTGRES]) {
    assert.deepEqual(Object.keys(svc(name).networks), ['default']);
    assert.equal((svc(name).ports ?? []).length, 0);
  }
});

test('the data live in named volumes on the OS disk; the module is read-only', () => {
  const names = ['client-custom', 'custom', 'data', 'db-data'].map((n) => `crm-acc-${n}`);
  assert.deepEqual(Object.keys(project.volumes).sort(), names);
  for (const n of names) {
    assert.equal(project.volumes[n].name, n);
    assert.equal(project.volumes[n].driver_opts, undefined);
  }
  const named = (name) =>
    svc(name)
      .volumes.filter((v) => v.type === 'volume')
      .map((v) => `${v.source}:${v.target}`);
  assert.deepEqual(named(CRM), named(JOBS));
  const binds = svc(CRM).volumes.filter((v) => v.type === 'bind');
  assert.equal(binds.length, 1);
  assert.equal(binds[0].target, '/iou-crm');
  assert.equal(binds[0].read_only, true);
  // Beside compose.yml, where the reconciler exports crm/.
  assert.equal(path.basename(binds[0].source), 'crm');
});

test('every service restarts, reports its health and rotates its logs', () => {
  for (const name of [CRM, JOBS, POSTGRES]) {
    assert.equal(svc(name).restart, 'unless-stopped');
    assert.ok(svc(name).healthcheck?.test, name);
    assert.deepEqual(svc(name).logging, {
      driver: 'json-file',
      options: { 'max-size': '10m', 'max-file': '3' },
    });
  }
});

test('compose refuses a missing or empty secret', () => {
  for (const name of Object.keys(SECRETS))
    for (const env of [
      { ...SECRETS, [name]: '' },
      { ...SECRETS, [name]: undefined },
    ]) {
      if (env[name] === undefined) delete env[name];
      const r = config(env);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, new RegExp(name));
    }
});
