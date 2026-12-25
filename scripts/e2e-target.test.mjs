// Tests for the production guard in packages/frontend/e2e/helpers/target.ts
// (#547): which addresses the E2E suite refuses without CONFIRM_PROD=1, and what
// it advises. The module reads its addresses on import, so each case is a
// process of its own. Run: node --test scripts/e2e-target.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const TARGET = new URL('../packages/frontend/e2e/helpers/target.ts', import.meta.url).href;
const HINT = 'OPERATON_URL=https://acc.operaton.open-regels.nl/engine-rest';

const ACC = {
  FRONTEND_URL: 'https://acc.mijn.open-regels.nl',
  BACKEND_URL: 'https://acc.api.open-regels.nl',
  KEYCLOAK_URL: 'https://acc.keycloak.open-regels.nl',
};
const ACC_ENGINE = 'https://acc.operaton.open-regels.nl/engine-rest';
const PROD_ENGINE = 'https://operaton.open-regels.nl/engine-rest';

/** The refusal for these addresses, or null when the suite may run. */
function refusal(addresses) {
  const env = { ...process.env, ...addresses };
  for (const name of [
    'FRONTEND_URL',
    'BACKEND_URL',
    'KEYCLOAK_URL',
    'OPERATON_URL',
    'LDE_URL',
    'CONFIRM_PROD',
  ])
    if (!(name in addresses)) delete env[name];
  const script = `
    const { assertTargetAllowed } = await import(${JSON.stringify(TARGET)});
    let message = null;
    try { assertTargetAllowed(); } catch (e) { message = e.message; }
    process.stdout.write(JSON.stringify({ message }));`;
  const args = ['--experimental-strip-types', '--input-type=module', '-e', script];
  const r = spawnSync(process.execPath, args, { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).message;
}

test('the local stack is allowed', () => {
  assert.equal(refusal({}), null);
});

test('ACC with its own engine is allowed', () => {
  assert.equal(refusal({ ...ACC, OPERATON_URL: ACC_ENGINE }), null);
});

test("ACC with PROD's engine is refused, and told which engine to use", () => {
  const message = refusal({ ...ACC, OPERATON_URL: PROD_ENGINE });
  assert.match(message ?? '', /against production \(operaton\.open-regels\.nl\)/);
  assert.ok(message.includes(HINT), message);
});

test("PROD's frontend is refused, without that advice", () => {
  for (const addresses of [
    { FRONTEND_URL: 'https://mijn.open-regels.nl' },
    { FRONTEND_URL: 'https://mijn.open-regels.nl', OPERATON_URL: PROD_ENGINE },
  ]) {
    const message = refusal(addresses);
    assert.match(message ?? '', /against production \(mijn\.open-regels\.nl/);
    assert.ok(!message.includes(HINT), message);
  }
});

test('CONFIRM_PROD=1 allows production', () => {
  assert.equal(refusal({ FRONTEND_URL: 'https://mijn.open-regels.nl', CONFIRM_PROD: '1' }), null);
});
