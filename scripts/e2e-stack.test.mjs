// Tests for scripts/e2e-stack.sh: the RBA side of the E2E gate's stack (#265).
// They read the commands the script would run (--print), so they need no
// Docker. Run: node --test scripts/e2e-stack.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./e2e-stack.sh', import.meta.url));
const run = (...args) => spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8' });

const printed = () => {
  const result = run('--print', 'be:img', 'fe:img');
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('\n').filter(Boolean);
};
const line = (name) => {
  const found = printed().find((l) => l.includes(`--name ${name} `));
  assert.ok(found, `a docker run for ${name}`);
  return found;
};

test('the backend runs on the host network with every integration stubbed', () => {
  const backend = line('rba-e2e-backend');
  for (const part of [
    '--network host',
    '-e VALIDSIGN_STUB_MODE=true',
    '-e EDOCS_STUB_MODE=true',
    '-e DOCCLE_STUB_MODE=true',
    '-e LLM_STUB_ENABLED=true',
    '-e MCP_ENABLED=true',
    '-e RATE_LIMIT_MAX_REQUESTS=5000',
    '-e PORT=3002',
    '-e LDE_API_URL=http://localhost:3001/v1',
  ]) {
    assert.ok(backend.includes(part), part);
  }
  assert.ok(backend.trimEnd().endsWith(' be:img'), 'the image last, its own command');
});

// The backend falls back to public sources when these are unset: curation at
// start-up (Tweede Kamer, European Parliament, Officiële Bekendmakingen),
// ValidSign. GitLab is the stand-in on the runner (below). Each is
// named here so the check below covers it. MCP is on for the assistant spec;
// its only source then is Operaton on the runner (every other provider is off
// by default).
test('the backend overrides every public default with the runner or .invalid', () => {
  const backend = line('rba-e2e-backend');
  for (const part of [
    '-e EU_SOURCE_ENABLED=false',
    '-e TK_API_BASE=https://tk.e2e.invalid/OData/v5',
    '-e EU_API_BASE=https://eu.e2e.invalid/api/v2',
    '-e OB_SRU_BASE=https://ob.e2e.invalid/sru',
    '-e VALIDSIGN_BASE_URL=https://validsign.e2e.invalid/api',
  ]) {
    assert.ok(backend.includes(part), part);
  }
  for (const off of [
    'EDOCS_MCP_ENABLED',
    'TRIPLYDB_MCP_ENABLED',
    'CPRMV_MCP_ENABLED',
    'LDE_MCP_ENABLED',
  ]) {
    assert.ok(!backend.includes(`${off}=true`), off);
  }
});

test('the backend names no host outside the runner', () => {
  const urls = [...line('rba-e2e-backend').matchAll(/[a-z]+:\/\/[^\s'"]+/g)].map((m) => m[0]);
  assert.ok(urls.length >= 5, `URLs found: ${urls.join(' ')}`);
  for (const url of urls) {
    const { hostname } = new URL(url);
    assert.ok(
      hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.invalid'),
      url
    );
  }
});

test('the frontend serves on 5173 with its four addresses', () => {
  const frontend = line('rba-e2e-frontend');
  for (const part of [
    '--network host',
    '-e API_URL=http://localhost:3002/v1',
    '-e KEYCLOAK_URL=http://localhost:8080',
    '-e LDE_API_URL=http://localhost:3001/v1',
    '-e OPERATON_URL=http://localhost:8081 ',
  ]) {
    assert.ok(frontend.includes(part), part);
  }
  assert.ok(
    frontend
      .trimEnd()
      .endsWith('fe:img node serve.mjs --root dist --app runtime-config.json --port 5173')
  );
});

// As docker-compose.yml: the init script creates audit_logs, its user and
// table; the backend creates only its own pa_* and dossier tables.
test('Postgres is initialised as in local development', () => {
  const postgres = line('rba-e2e-postgres');
  assert.match(
    postgres,
    /-v \S+\/config\/postgres\/init-databases\.sql:\/docker-entrypoint-initdb\.d\/init-databases\.sql:ro/
  );
  assert.ok(postgres.includes('-e POSTGRES_USER=postgres'));
  assert.ok(!postgres.includes('POSTGRES_DB='), 'the init script creates audit_logs itself');
  assert.ok(
    line('rba-e2e-backend').includes(
      '-e DATABASE_URL=postgres://audit_user:audit_password@localhost:5433/audit_logs'
    )
  );
});

test('Postgres and Redis are pinned by digest', () => {
  const postgres = line('rba-e2e-postgres');
  assert.ok(postgres.includes('-p 127.0.0.1:5433:5432'));
  assert.ok(
    postgres.includes(
      'ghcr.io/open-regels/postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea'
    )
  );
  const redis = line('rba-e2e-redis');
  assert.ok(redis.includes('-p 127.0.0.1:6379:6379'));
  assert.ok(
    redis.includes(
      'mirror.gcr.io/library/redis:7.2-alpine@sha256:2f66de68111e64c3927859f158f8e666066dae2b97d9f82770a6f37a5aa1c335'
    )
  );
});

test('missing arguments are refused', () => {
  for (const args of [['start', 'be:img'], ['--print'], [], ['nonsense']]) {
    const result = run(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.match(result.stderr, /usage/i);
  }
});

// The infra board's "Actieve zaken" lists GitLab issues: a stand-in on the
// runner answers for git.open-regels.nl, so the route's own request runs.
test('the backend asks the GitLab stand-in on the runner', () => {
  const backend = line('rba-e2e-backend');
  for (const part of [
    '-e GITLAB_BASE_URL=http://127.0.0.1:3999',
    '-e GITLAB_TOKEN=e2e-not-a-token',
    '-e GITLAB_PROJECT_PATH=showcases%2Fiou-architectuur',
  ]) {
    assert.ok(backend.includes(part), part);
  }
});

test('the GitLab stand-in runs on the backend image, before the backend', () => {
  const stub = line('rba-e2e-gitlab');
  assert.ok(stub.includes('--network host'));
  assert.match(stub, /-v \S+\/scripts\/e2e-gitlab-stub\.mjs:\/stub\.mjs:ro/);
  assert.ok(stub.includes('--entrypoint node'));
  assert.ok(stub.trimEnd().endsWith(' be:img /stub.mjs'));
  const lines = printed();
  const at = (name) => lines.findIndex((l) => l.includes(`--name ${name} `));
  assert.ok(at('rba-e2e-gitlab') < at('rba-e2e-backend'));
});

// The accessibility specs scan RBA's own login pages: the realm the gate
// imports must select them, and the themes folder the gate mounts must hold them.
test('the realm selects the ronl login theme, which keycloak-themes holds', () => {
  const realm = JSON.parse(
    readFileSync(new URL('../config/keycloak/ronl-realm.json', import.meta.url), 'utf8')
  );
  assert.equal(realm.loginTheme, 'ronl');
  // As ACC: Keycloak's base template writes <html lang> only when the realm
  // has internationalization on; Dutch is the one language, so no picker shows.
  assert.equal(realm.internationalizationEnabled, true);
  assert.deepEqual(realm.supportedLocales, ['nl']);
  assert.equal(realm.defaultLocale, 'nl');
  assert.ok(existsSync(new URL('../keycloak-themes/ronl/login/login.ftl', import.meta.url)));
});
