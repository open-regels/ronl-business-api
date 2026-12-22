// Tests for keycloak-compare-realms.sh (#578): it compares realm ronl on two
// Keycloak instances before DNS moves, so it must find a difference wherever
// there is one, and must never report "no differences" for a side it could not
// read. Self-contained, like the other scripts/*.test.mjs: no test runner,
// prints a PASS count, exits 1 on any failure. Run with
// `node scripts/keycloak-compare-realms.test.mjs`.
//
// Each case puts a stub `curl` first on PATH. It answers from a routes table
// per host (old.test, new.test), keyed by "METHOD path?query", honours -o and
// -w '%{http_code}', and can exit like curl does when a host is unreachable.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./keycloak-compare-realms.sh', import.meta.url));

let passed = 0;
let failed = 0;

function expect(name, ok, detail) {
  if (ok) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL ${name}\n  ${detail}`);
  }
}

const STUB = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
let out = null, method = 'GET', fmt = null, url = null, auth = '';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-o') out = args[++i];
  else if (a === '-X') method = args[++i];
  else if (a === '-w') fmt = args[++i];
  else if (a === '-H') {
    const h = args[++i];
    auth = h.startsWith('@') ? fs.readFileSync(h.slice(1), 'utf8') : h;
  }
  else if (['-d', '--data-urlencode', '--max-time', '-m'].includes(a)) i++;
  else if (/^https?:\\/\\//.test(a)) url = a;
}
if (args.some((a) => a.startsWith('--data-urlencode') || a === '-d')) method = method === 'GET' ? 'POST' : method;
const u = new URL(url);
const routes = JSON.parse(fs.readFileSync(process.env.STUB_ROUTES, 'utf8'))[u.host] || {};
if (routes.__exit) process.exit(routes.__exit);
// Tokens are numbered per host. With __expireAfter N, the first token is
// refused (401) once N admin calls have been made: a 60-second token running
// out partway through a long comparison.
const state = process.env.STUB_ROUTES + '.' + u.host;
const count = (k) => { const f = state + '.' + k; const n = (fs.existsSync(f) ? +fs.readFileSync(f, 'utf8') : 0) + 1; fs.writeFileSync(f, String(n)); return n; };
let r = routes[method + ' ' + u.pathname + u.search] || { status: 404, body: { error: 'no route' } };
if (u.pathname.endsWith('/openid-connect/token') && r.status === 200) {
  r = { status: 200, body: { access_token: 'tok' + count('tokens') } };
} else if (u.pathname.startsWith('/admin/') && routes.__expireAfter) {
  if (count('calls') > routes.__expireAfter && /Bearer tok1\\b/.test(auth)) r = { status: 401, body: '' };
}
const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
if (out) fs.writeFileSync(out, body); else process.stdout.write(body);
if (fmt) process.stdout.write(fmt.replace('%{http_code}', String(r.status)));
`;

// One instance's admin API: a key, a realm export, an identity provider with a
// mapper, and 101 users, so the users come in two pages of 100.
function instance() {
  const users = Array.from({ length: 101 }, (_, i) => ({
    id: `u${i}`,
    username: `user-${String(i).padStart(3, '0')}`,
    enabled: true,
  }));
  const r = {
    'POST /realms/master/protocol/openid-connect/token': {
      status: 200,
      body: { access_token: 'tok' },
    },
    'GET /admin/realms/ronl/keys': {
      status: 200,
      body: {
        active: { RS256: 'k1' },
        keys: [
          {
            kid: 'k1',
            algorithm: 'RS256',
            type: 'RSA',
            publicKey: 'PUB1',
            certificate: 'CERT1',
            providerId: 'p',
          },
        ],
      },
    },
    'POST /admin/realms/ronl/partial-export?exportClients=true&exportGroupsAndRoles=true': {
      status: 200,
      body: {
        realm: 'ronl',
        clients: [
          { clientId: 'ronl-business-api', redirectUris: ['https://acc.mijn.open-regels.nl/*'] },
          { clientId: 'account', redirectUris: [] },
        ],
        roles: { realm: [{ name: 'caseworker' }, { name: 'citizen' }] },
      },
    },
    'GET /admin/realms/ronl/identity-provider/instances': {
      status: 200,
      body: [{ alias: 'entra-flevoland', config: { hideOnLoginPage: 'true' } }],
    },
    'GET /admin/realms/ronl/identity-provider/instances/entra-flevoland/mappers': {
      status: 200,
      body: [{ name: 'municipality' }],
    },
    'GET /admin/realms/ronl/users?first=0&max=100&briefRepresentation=true': {
      status: 200,
      body: users.slice(0, 100),
    },
    'GET /admin/realms/ronl/users?first=100&max=100&briefRepresentation=true': {
      status: 200,
      body: users.slice(100),
    },
  };
  for (const u of users) {
    r[`GET /admin/realms/ronl/users/${u.id}/role-mappings/realm`] = {
      status: 200,
      body: [{ name: 'citizen' }, { name: 'default-roles-ronl' }],
    };
    r[`GET /admin/realms/ronl/users/${u.id}/federated-identity`] = { status: 200, body: [] };
  }
  return r;
}

// Runs the script against the stub; resolves to { name, status, out }. The
// cases run in parallel: each makes some 800 stub calls.
function run(name, change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-compare-'));
  fs.writeFileSync(path.join(dir, 'curl'), STUB, { mode: 0o755 });
  const routes = { 'old.test': instance(), 'new.test': instance() };
  change?.(routes);
  fs.writeFileSync(path.join(dir, 'routes.json'), JSON.stringify(routes));
  const child = spawn('bash', [SCRIPT], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      STUB_ROUTES: path.join(dir, 'routes.json'),
      OLD_URL: 'http://old.test',
      NEW_URL: 'http://new.test',
      OLD_ADMIN_PASSWORD: 'old-secret',
      NEW_ADMIN_PASSWORD: 'new-secret',
    },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise((resolve) => {
    child.on('close', (status) => {
      fs.rmSync(dir, { recursive: true, force: true });
      resolve({ name, status, out });
    });
  });
}

const SECTIONS = ['keys', 'realm', 'users'];

// A difference in exactly one section: the diff names that section and no other.
function only(section) {
  return (out) =>
    out.includes(`--- OLD ${section}`) &&
    SECTIONS.filter((s) => s !== section).every((s) => !out.includes(`--- OLD ${s}`));
}

function check(res, status, test) {
  expect(`${res.name}: exit ${status}`, res.status === status, `exit ${res.status}\n${res.out}`);
  if (test) {
    const ok = typeof test === 'function' ? test(res.out) : test.test(res.out);
    expect(`${res.name}: output`, ok, res.out);
  }
}

const [
  identical,
  keyDiffers,
  roleDiffers,
  clientDiffers,
  pageMissing,
  wrongPassword,
  gate,
  down,
  argv,
  expires,
] = await Promise.all([
  run('identical'),
  run('key differs', (r) => {
    r['new.test']['GET /admin/realms/ronl/keys'].body.keys[0].publicKey = 'PUB2';
  }),
  run('user role differs', (r) => {
    r['new.test']['GET /admin/realms/ronl/users/u7/role-mappings/realm'].body = [
      { name: 'default-roles-ronl' },
    ];
  }),
  run('client differs', (r) => {
    r['new.test'][
      'POST /admin/realms/ronl/partial-export?exportClients=true&exportGroupsAndRoles=true'
    ].body.clients[0].redirectUris = ['https://elsewhere.example/*'];
  }),
  run('second page missing', (r) => {
    r['new.test']['GET /admin/realms/ronl/users?first=100&max=100&briefRepresentation=true'].body =
      [];
  }),
  run('wrong password', (r) => {
    r['new.test']['POST /realms/master/protocol/openid-connect/token'] = {
      status: 401,
      body: { error: 'invalid_grant' },
    };
  }),
  run('gate', (r) => {
    r['old.test']['GET /admin/realms/ronl/keys'] = { status: 403, body: '' };
  }),
  run('unreachable', (r) => {
    r['new.test'] = { __exit: 7 };
  }),
  run('passwords stay out of argv'),
  run('token expires partway', (r) => {
    r['old.test'].__expireAfter = 50;
  }),
]);

check(identical, 0, /no differences/);
check(keyDiffers, 1, only('keys'));
check(roleDiffers, 1, only('users'));
check(clientDiffers, 1, only('realm'));
check(pageMissing, 1, only('users'));
check(wrongPassword, 2, /cannot read NEW/);
check(gate, 2, /cannot read OLD/);
expect('gate: never says no differences', !/no differences/.test(gate.out), gate.out);
check(down, 2, /cannot read NEW/);
expect('unreachable: never says no differences', !/no differences/.test(down.out), down.out);

// A 60-second admin token runs out during a long comparison: the script gets
// a new one and goes on, rather than stopping with exit 2 mid cut-over.
check(expires, 0, /no differences/);

// The passwords reach curl on stdin, never in its arguments.
expect('passwords stay out of argv: run succeeds', argv.status === 0, argv.out);
const src = fs.existsSync(SCRIPT) ? fs.readFileSync(SCRIPT, 'utf8') : '';
expect(
  'the script passes the password with --data-urlencode password@-',
  /--data-urlencode\s+['"]?password@-/.test(src),
  'no `--data-urlencode password@-` in the script'
);

console.log(`keycloak-compare-realms: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
