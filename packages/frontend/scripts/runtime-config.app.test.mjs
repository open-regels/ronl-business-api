// App-level checks for the shared runtime-config generator. Self-contained, like
// linked-data-explorer's copy of this file: no test runner, prints a PASS count,
// exits 1 on any failure. The generator's own tests live in ttl-editor, which
// owns it; this file checks that RBA's descriptor and its copy are right, and
// that the ACC and PROD .env files give the addresses each tier must ship.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import * as R from './runtime-config.mjs';

let passed = 0;
const failures = [];
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`);
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MODULE_FILE = fileURLToPath(new URL('./runtime-config.mjs', import.meta.url));
const FINGERPRINT_FILE = fileURLToPath(
  new URL('./runtime-config.fingerprint.json', import.meta.url)
);
const APP = R.loadDescriptor(fileURLToPath(new URL('../runtime-config.json', import.meta.url)));

// ── the descriptor ──────────────────────────────────────────────────────────

check(
  'the descriptor: global, keys in order, variables, types and defaults',
  [APP.global, APP.settings.map((s) => [s.key, s.variable, s.type, s.default ?? null])],
  [
    '__RBA_CONFIG__',
    [
      ['apiUrl', 'API_URL', 'url', null],
      ['keycloakUrl', 'KEYCLOAK_URL', 'url', null],
      ['keycloakRealm', 'KEYCLOAK_REALM', 'name', 'ronl'],
      ['keycloakClientId', 'KEYCLOAK_CLIENT_ID', 'name', 'ronl-business-api'],
      ['ldeApiUrl', 'LDE_API_URL', 'url', null],
      ['operatonUrl', 'OPERATON_URL', 'url', null],
      ['crmUrl', 'CRM_URL', 'url', 'https://crm.invalid'],
    ],
  ]
);

// ── the tiers' .env files ───────────────────────────────────────────────────

/** A mode's VITE_ values as the build reads them, without the shell's. */
function modeEnv(mode) {
  const inherited = Object.keys(process.env).filter((k) => k.startsWith('VITE_'));
  const saved = Object.fromEntries(inherited.map((k) => [k, process.env[k]]));
  for (const k of inherited) delete process.env[k];
  try {
    return loadEnv(mode, ROOT, 'VITE_');
  } finally {
    Object.assign(process.env, saved);
  }
}

check(
  'acceptance: config.js names the ACC addresses, with the realm and client defaults',
  R.configFromEnv(modeEnv('acceptance'), APP, { prefix: 'VITE_' }),
  {
    apiUrl: 'https://acc.api.open-regels.nl/v1',
    keycloakUrl: 'https://acc.keycloak.open-regels.nl',
    keycloakRealm: 'ronl',
    keycloakClientId: 'ronl-business-api',
    ldeApiUrl: 'https://acc.backend.linkeddata.open-regels.nl/v1',
    operatonUrl: 'https://acc.operaton.open-regels.nl',
    crmUrl: 'https://acc.crm.open-regels.nl',
  }
);

check(
  'production: config.js names the PROD addresses, with the realm and client defaults',
  R.configFromEnv(modeEnv('production'), APP, { prefix: 'VITE_' }),
  {
    apiUrl: 'https://api.open-regels.nl/v1',
    keycloakUrl: 'https://keycloak.open-regels.nl',
    keycloakRealm: 'ronl',
    keycloakClientId: 'ronl-business-api',
    ldeApiUrl: 'https://backend.linkeddata.open-regels.nl/v1',
    operatonUrl: 'https://operaton.open-regels.nl',
    crmUrl: 'https://crm.invalid',
  }
);

// ── refusals ────────────────────────────────────────────────────────────────

/** The problems configFromEnv reports for `env`, or null when it accepts it. */
function problemsFor(env) {
  try {
    R.configFromEnv(env, APP, { prefix: 'VITE_' });
    return null;
  } catch (e) {
    if (!(e instanceof R.RuntimeConfigError)) throw e;
    return e.problems;
  }
}

const complete = {
  VITE_API_URL: 'https://api.example.org/v1',
  VITE_KEYCLOAK_URL: 'https://keycloak.example.org',
  VITE_LDE_API_URL: 'https://lde.example.org/v1',
  VITE_OPERATON_URL: 'https://operaton.example.org',
};

const withoutLde = { ...complete };
delete withoutLde.VITE_LDE_API_URL;
const missingLde = problemsFor(withoutLde);
check(
  'a missing VITE_LDE_API_URL is refused by name',
  missingLde !== null && missingLde.some((p) => p.includes('VITE_LDE_API_URL')),
  true
);

const withoutOperaton = { ...complete };
delete withoutOperaton.VITE_OPERATON_URL;
check(
  'a missing VITE_OPERATON_URL is refused by name, and is the only problem',
  problemsFor(withoutOperaton),
  ['VITE_OPERATON_URL is required but not set']
);

const emptyApi = problemsFor({ ...complete, VITE_API_URL: '' });
check(
  'an empty VITE_API_URL is refused by name, not shipped as ""',
  emptyApi !== null && emptyApi.some((p) => p.includes('VITE_API_URL')),
  true
);

// ── the copy ────────────────────────────────────────────────────────────────

// The fingerprint is of the LF-normalised bytes, so a CRLF checkout on Windows
// still matches.
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const normalise = (text) => text.replace(/\r\n/g, '\n');
const fingerprint = JSON.parse(readFileSync(FINGERPRINT_FILE, 'utf8'));
function fingerprintProblem(text) {
  return sha256(normalise(text)) === fingerprint.sha256
    ? null
    : `${fingerprint.file} differs from the copy recorded in runtime-config.fingerprint.json`;
}
const copy = readFileSync(MODULE_FILE, 'utf8');
check('the generator is the shared copy, byte for byte', fingerprintProblem(copy), null);
check(
  'a CRLF checkout of the same file still matches',
  fingerprintProblem(normalise(copy).replace(/\n/g, '\r\n')),
  null
);
check(
  'a changed generator does not match',
  fingerprintProblem(`${copy}\n// edited here`) !== null,
  true
);

// ── report ──────────────────────────────────────────────────────────────────

if (failures.length > 0) {
  console.error(`runtime-config app: ${failures.length} FAILED, ${passed} passed`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`runtime-config app: ${passed} PASS`);
