// Which side the E2E gate (#265, .github/workflows/e2e.yml) builds from the
// pull request, and which it takes from its acc image by digest. Design:
// docs/superpowers/specs/2026-12-17-e2e-gate-design.md.
//
// Reads the changed files, one per line (git diff --no-renames --name-only,
// so a move lists both its paths), and prints run=, frontend= and backend=
// for $GITHUB_OUTPUT. run=false: nothing the suite tests changed, and the job
// passes without starting a stack.
//
// Usage: git diff --no-renames --name-only A...B | node scripts/e2e-plan.mjs
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Built into the frontend image. */
const FRONTEND = ['packages/frontend/', 'packages/pa-cockpit/'];
/** Built into the backend image. */
const BACKEND = ['packages/backend/'];
/** In both images, in the stack the gate starts, or the gate itself: both sides are built. */
const BOTH = [
  'packages/shared/',
  'package.json',
  'package-lock.json',
  '.dockerignore',
  'config/keycloak/',
  'keycloak-themes/',
  'config/postgres/init-databases.sql',
  '.github/workflows/e2e.yml',
  'scripts/e2e-',
];

/** A prefix ending in "/" or "-" matches a folder or a name start; else the exact path. */
const matches = (file, prefixes) =>
  prefixes.some((p) => (p.endsWith('/') || p.endsWith('-') ? file.startsWith(p) : file === p));

/**
 * @param {string[]} files the pull request's changed files
 * @returns {{ run: boolean, frontend: 'build' | 'acc', backend: 'build' | 'acc' }}
 */
export function planE2e(files) {
  const both = files.some((f) => matches(f, BOTH));
  const frontend = both || files.some((f) => matches(f, FRONTEND));
  const backend = both || files.some((f) => matches(f, BACKEND));
  return {
    run: frontend || backend,
    frontend: frontend ? 'build' : 'acc',
    backend: backend ? 'build' : 'acc',
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const files = readFileSync(0, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const plan = planE2e(files);
  process.stdout.write(`run=${plan.run}\nfrontend=${plan.frontend}\nbackend=${plan.backend}\n`);
}
