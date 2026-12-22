// Tests that keycloak-add-entra-idp.sh sends the Flevoland provider hidden from
// the Keycloak login form (#497). Self-contained, like the other
// scripts/*.test.mjs: no test runner, prints a PASS count, exits 1 on any
// failure. Run with `node scripts/keycloak-add-entra-idp.test.mjs`.
//
// The script replaces the whole provider, so a key it does not send is a
// setting it removes. Keycloak 23 reads "hide on login page" from the config
// key hideOnLoginPage; hideOnLogin is the name of the top-level field in later
// versions and has no effect on 23. The case runs the real script with
// --dry-run, which prints the provider it would send and stops before the
// network.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./keycloak-add-entra-idp.sh', import.meta.url));
const TENANT = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';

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

const r = spawnSync('bash', [SCRIPT, '--dry-run'], {
  env: {
    PATH: process.env.PATH,
    KEYCLOAK_URL: 'https://keycloak.example',
    ENTRA_TENANT_ID: TENANT,
    ENTRA_CLIENT_ID: CLIENT,
  },
  encoding: 'utf8',
});
expect('the dry run succeeds', r.status === 0, `exit ${r.status}: ${r.stderr}`);

// The provider is printed by `jq .` between the "identity provider" line and the
// "mappers" line.
const out = r.stdout ?? '';
const start = out.indexOf('{');
const end = out.indexOf('\n→', start);
let provider = null;
try {
  provider = JSON.parse(out.slice(start, end));
} catch (e) {
  expect('the dry run prints the provider as JSON', false, `${e.message}\n${out}`);
}

if (provider) {
  expect(
    'the provider is entra-flevoland',
    provider.alias === 'entra-flevoland',
    `alias ${provider.alias}`
  );
  expect(
    'the provider is hidden on the login page (config.hideOnLoginPage)',
    provider.config?.hideOnLoginPage === 'true',
    `config.hideOnLoginPage is ${JSON.stringify(provider.config?.hideOnLoginPage)}`
  );
  expect(
    'no config.hideOnLogin, which Keycloak 23 ignores',
    !('hideOnLogin' in (provider.config ?? {})),
    `config.hideOnLogin is ${JSON.stringify(provider.config?.hideOnLogin)}`
  );
  expect(
    'the secret is redacted in the dry run',
    provider.config?.clientSecret === '<redacted>',
    `config.clientSecret is ${JSON.stringify(provider.config?.clientSecret)}`
  );
}

console.log(`keycloak-add-entra-idp: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
