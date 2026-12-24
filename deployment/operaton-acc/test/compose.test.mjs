// Tests for ../compose.yml (#547): the compose project that runs ACC's own
// Operaton engine on vm-cprmv-acc. Reads what Docker Compose itself resolves
// (`docker compose config --format json`), so a test fails on what the VM
// would run, not on how the file happens to be written. Needs Docker; nothing
// is started. Run with `node --test deployment/operaton-acc/test/compose.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPOSE = fileURLToPath(new URL('../compose.yml', import.meta.url));
const HARNESS = fileURLToPath(new URL('./docker-compose.yml', import.meta.url));
const OPERATON = 'operaton-acc';
const POSTGRES = 'operaton-acc-postgres';

const pick = (names) => Object.fromEntries(names.map((n) => [n, process.env[n]]));

function config(env, file = COMPOSE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'operaton-acc-compose-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(
    envFile,
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n')
  );
  const r = spawnSync(
    'docker',
    ['compose', '-f', file, '--env-file', envFile, 'config', '--format', 'json'],
    // Only what Docker needs to run: a password in the caller's shell must not
    // make the "unset" cases pass. USERPROFILE and ProgramFiles are how Docker
    // finds its compose plugin on Windows.
    { encoding: 'utf8', env: pick(['PATH', 'HOME', 'USERPROFILE', 'ProgramFiles']) }
  );
  fs.rmSync(dir, { recursive: true, force: true });
  return r;
}

const ok = config({ OPERATON_ADMIN_PASSWORD: 'x', OPERATON_DB_PASSWORD: 'y' });
const project = ok.status === 0 ? JSON.parse(ok.stdout) : null;
const svc = (name) => {
  assert.ok(project, `docker compose config failed:\n${ok.stderr}`);
  const s = project.services[name];
  assert.ok(s, `no service ${name}`);
  return s;
};
// CADDY_IMAGE: the harness refuses to resolve without it; nothing is pulled.
const harness = config({ CADDY_IMAGE: 'unused' }, HARNESS);
const harnessSvc = (name) => {
  assert.equal(harness.status, 0, harness.stderr);
  return JSON.parse(harness.stdout).services[name];
};

test('the project, its two services and their pinned images', () => {
  assert.ok(project, `docker compose config failed:\n${ok.stderr}`);
  assert.equal(project.name, 'operaton-acc');
  assert.deepEqual(Object.keys(project.services).sort(), [OPERATON, POSTGRES]);
  // Pinned, not which version: Renovate updates patches and digests.
  assert.match(svc(OPERATON).image, /^operaton\/operaton:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
  // The major version is literal on purpose: PostgreSQL does not start on the
  // data of another major, so a new one needs a dump and a restore
  // (../README.md, "A new PostgreSQL major version").
  assert.match(svc(POSTGRES).image, /^postgres:16-alpine@sha256:[0-9a-f]{64}$/);
});

test('the harness runs the same two images', () => {
  for (const name of [OPERATON, POSTGRES]) assert.equal(harnessSvc(name).image, svc(name).image);
});

test('the containers are named after their services', () => {
  assert.equal(svc(OPERATON).container_name, OPERATON);
  assert.equal(svc(POSTGRES).container_name, POSTGRES);
});

// The VM has 2 vCPU and 8 GB, and runs Keycloak and CPRMV too.
const limits = (service) => ({
  cpus: Number(service.cpus),
  memory: Number(service.mem_limit),
  memoryAndSwap: Number(service.memswap_limit),
});

test('the engine may use 1.5 CPU and 2 GB, PostgreSQL 512 MB, and neither swaps', () => {
  const [gb2, mb512] = [2 * 1024 ** 3, 512 * 1024 ** 2];
  assert.deepEqual(limits(svc(OPERATON)), { cpus: 1.5, memory: gb2, memoryAndSwap: gb2 });
  const { memory, memoryAndSwap } = limits(svc(POSTGRES));
  assert.deepEqual({ memory, memoryAndSwap }, { memory: mb512, memoryAndSwap: mb512 });
});

test('the harness runs with the same limits', () => {
  for (const name of [OPERATON, POSTGRES])
    assert.deepEqual(limits(harnessSvc(name)), limits(svc(name)), name);
});

test('the engine uses its own PostgreSQL', () => {
  const e = svc(OPERATON).environment;
  assert.equal(e.DB_DRIVER, 'org.postgresql.Driver');
  assert.equal(e.DB_URL, 'jdbc:postgresql://operaton-acc-postgres:5432/operaton');
  assert.equal(e.DB_USERNAME, 'operaton');
  assert.equal(e.DB_PASSWORD, 'y');
  assert.equal(svc(POSTGRES).environment.POSTGRES_USER, 'operaton');
  assert.equal(svc(POSTGRES).environment.POSTGRES_DB, 'operaton');
  assert.equal(svc(POSTGRES).environment.POSTGRES_PASSWORD, 'y');
  assert.equal(svc(OPERATON).depends_on[POSTGRES].condition, 'service_healthy');
});

test('login and authorization on, own CORS and the invoice example off', () => {
  const e = svc(OPERATON).environment;
  for (const o of [
    'run.auth.enabled=true',
    'authorization.enabled=true',
    'run.cors.enabled=false',
    'run.example.enabled=false',
  ])
    assert.ok(e.JAVA_OPTS.includes(`-Doperaton.bpm.${o}`), o);
  assert.ok(e.JAVA_OPTS.includes('-XX:MaxRAMPercentage=70.0'));
  assert.equal(e.OPERATON_BPM_ADMINUSER_PASSWORD, 'x');
  assert.equal(e.TZ, 'Europe/Amsterdam');
  assert.equal(e.DEBUG, 'false');
});

// The engine's security settings. The login lock is off (#425): the account
// names are public, so with it anyone could keep the backends out.
const SECURITY = [
  'run.auth.enabled=true',
  'authorization.enabled=true',
  'run.cors.enabled=false',
  'run.example.enabled=false',
  'generic-properties.properties.loginMaxAttempts=2147483647',
  'generic-properties.properties.loginDelayBase=0',
].map((o) => `-Doperaton.bpm.${o}`);
const bpmOptions = (service) =>
  service.environment.JAVA_OPTS.split(/\s+/)
    .filter((o) => o.startsWith('-Doperaton.'))
    .sort();

test('the login lock is off', () => {
  for (const o of SECURITY.filter((s) => s.includes('.login')))
    assert.ok(bpmOptions(svc(OPERATON)).includes(o), o);
});

test("the harness's engine has the security settings of the real one", () => {
  const engine = harnessSvc(OPERATON);
  assert.deepEqual(bpmOptions(svc(OPERATON)), [...SECURITY].sort());
  assert.deepEqual(bpmOptions(engine), bpmOptions(svc(OPERATON)));
});

test('Operaton is on default and edge; PostgreSQL only on default', () => {
  assert.deepEqual(Object.keys(svc(OPERATON).networks).sort(), ['default', 'edge']);
  assert.deepEqual(Object.keys(svc(POSTGRES).networks ?? { default: null }), ['default']);
  assert.equal(project.networks.edge.external, true);
  assert.equal(project.networks.edge.name, 'edge');
});

test('only Operaton publishes a port, 8082 on loopback', () => {
  const ports = svc(OPERATON).ports ?? [];
  assert.equal(ports.length, 1);
  assert.equal(ports[0].host_ip, '127.0.0.1');
  assert.equal(String(ports[0].published), '8082');
  assert.equal(ports[0].target, 8080);
  assert.equal((svc(POSTGRES).ports ?? []).length, 0);
});

test('the data live in a named volume on the OS disk', () => {
  assert.deepEqual(Object.keys(project.volumes), ['operaton-acc-db-data']);
  assert.equal(project.volumes['operaton-acc-db-data'].name, 'operaton-acc-db-data');
  assert.equal(project.volumes['operaton-acc-db-data'].driver_opts, undefined);
  const [m, ...rest] = svc(POSTGRES).volumes;
  assert.equal(rest.length, 0);
  assert.equal(m.type, 'volume');
  assert.equal(m.source, 'operaton-acc-db-data');
  assert.equal(m.target, '/var/lib/postgresql/data');
  assert.equal((svc(OPERATON).volumes ?? []).length, 0);
});

test('both services rotate their logs as CPRMV does', () => {
  for (const name of [OPERATON, POSTGRES]) {
    assert.deepEqual(svc(name).logging, {
      driver: 'json-file',
      options: { 'max-size': '10m', 'max-file': '3' },
    });
  }
});

test('compose refuses a missing or empty password', () => {
  for (const [env, variable] of [
    [{ OPERATON_DB_PASSWORD: 'y' }, /OPERATON_ADMIN_PASSWORD/],
    [{ OPERATON_ADMIN_PASSWORD: '', OPERATON_DB_PASSWORD: 'y' }, /OPERATON_ADMIN_PASSWORD/],
    [{ OPERATON_ADMIN_PASSWORD: 'x' }, /OPERATON_DB_PASSWORD/],
  ]) {
    const r = config(env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, variable);
  }
});
