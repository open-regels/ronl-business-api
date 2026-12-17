// Tests for scripts/e2e-plan.mjs: which side of the E2E gate (#265) a pull
// request's changed files build, and which it takes from its acc image.
// Run: node --test scripts/e2e-plan.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { planE2e } from './e2e-plan.mjs';

const CLI = fileURLToPath(new URL('./e2e-plan.mjs', import.meta.url));
const cli = (input) => spawnSync(process.execPath, [CLI], { input, encoding: 'utf8' });

const NOTHING = { run: false, frontend: 'acc', backend: 'acc' };
const FRONTEND = { run: true, frontend: 'build', backend: 'acc' };
const BACKEND = { run: true, frontend: 'acc', backend: 'build' };
const BOTH = { run: true, frontend: 'build', backend: 'build' };

test('docs only runs nothing', () => {
  assert.deepEqual(planE2e(['README.md', 'docs/x.md', 'packages/pa-demo/src/a.ts']), NOTHING);
  assert.deepEqual(planE2e([]), NOTHING);
});

test('frontend only builds the frontend', () => {
  for (const file of [
    'packages/frontend/src/a.tsx',
    'packages/pa-cockpit/src/a.ts',
    'packages/frontend/e2e/smoke.spec.ts',
  ]) {
    assert.deepEqual(planE2e([file]), FRONTEND, file);
  }
});

test('backend only builds the backend', () => {
  assert.deepEqual(planE2e(['packages/backend/src/a.ts']), BACKEND);
});

test('both sides build both', () => {
  assert.deepEqual(planE2e(['packages/frontend/a', 'packages/backend/b']), BOTH);
});

test('shared and stack files build both', () => {
  for (const file of [
    'packages/shared/src/a.ts',
    'package.json',
    'package-lock.json',
    '.dockerignore',
    'config/keycloak/ronl-realm.json',
    'keycloak-themes/ronl/login/login.ftl',
    'config/postgres/init-databases.sql',
    '.github/workflows/e2e.yml',
    'scripts/e2e-stack.sh',
    'scripts/e2e-plan.mjs',
  ]) {
    assert.deepEqual(planE2e([file]), BOTH, file);
  }
});

test('a nested package.json is not the root', () => {
  assert.deepEqual(planE2e(['packages/pa-demo/package.json']), NOTHING);
});

// git diff --no-renames lists a move as its old and its new path.
test('a rename counts both paths', () => {
  const run = cli('packages/frontend/a.ts\npackages/shared/a.ts\n');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'run=true\nfrontend=build\nbackend=build\n');
});

test('the CLI prints the three outputs', () => {
  const run = cli('packages/backend/x\n\n');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'run=true\nfrontend=acc\nbackend=build\n');
});
