// Tests for check-supply-chain.mjs (#265, after ttl-editor#305): path-qualified actions, and the
// branch-history exception for linked-data-explorer's stack action. Network
// calls go to a fake api. Self-contained, like lockfile-diff.test.mjs: no
// runner, prints a PASS count, exits 1 on failure.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { checkBranchPin, repoOf, verifyOnBranch } from './check-supply-chain.mjs';

let passed = 0;
const failures = [];
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`);
}

check(
  'a uses: with a path belongs to owner/repo',
  repoOf('open-regels/linked-data-explorer/.github/actions/lde-stack'),
  'open-regels/linked-data-explorer'
);
check('a plain owner/repo is unchanged', repoOf('actions/checkout'), 'actions/checkout');

const SHA = 'a'.repeat(40);
/** A fake api: the branch exists unless told otherwise; compare answers `status`. */
const fakeApi =
  ({ branch = true, status = null } = {}) =>
  async (path) => {
    if (path === '/repos/o/r/git/ref/heads/acc')
      return branch ? { object: { sha: 'b'.repeat(40) } } : null;
    if (path === `/repos/o/r/compare/${SHA}...acc`) return status ? { status } : null;
    throw new Error(`unexpected path ${path}`);
  };

check(
  'a missing branch is null',
  await verifyOnBranch('o/r', 'acc', SHA, fakeApi({ branch: false })),
  null
);
check(
  'the branch head itself is on the branch',
  await verifyOnBranch('o/r', 'acc', SHA, fakeApi({ status: 'identical' })),
  true
);
check(
  'a commit the branch has moved past is on it (the branch is ahead)',
  await verifyOnBranch('o/r', 'acc', SHA, fakeApi({ status: 'ahead' })),
  true
);
check(
  'a commit newer than the branch is not on it (the branch is behind)',
  await verifyOnBranch('o/r', 'acc', SHA, fakeApi({ status: 'behind' })),
  false
);
check(
  'a diverged commit is not on it',
  await verifyOnBranch('o/r', 'acc', SHA, fakeApi({ status: 'diverged' })),
  false
);
check(
  'an unknown commit is not on it',
  await verifyOnBranch('o/r', 'acc', SHA, fakeApi({})),
  false
);

// The exception names its branch: a pin commented with any other branch is
// refused before the API is asked, however that branch's history looks.
const EXC = { resolveAs: 'ancestor-of-branch', branch: 'acc', reason: 'r' };
const pin = (comment) => ({ action: 'o/r', uses: 'o/r/path', ref: SHA, comment });
const noApi = async (path) => {
  throw new Error(`the API was asked for ${path}`);
};
let res = await checkBranchPin(pin('some-branch'), EXC, noApi);
check(
  'a pin commented with another branch is refused, naming acc',
  Boolean(res.problem && /acc/.test(res.problem) && /some-branch/.test(res.problem)),
  true
);
res = await checkBranchPin(pin('acc'), EXC, fakeApi({ status: 'ahead' }));
check(
  "a pin in acc's history is noted, not refused",
  [Boolean(res.note), res.problem],
  [true, undefined]
);
res = await checkBranchPin(pin('acc'), EXC, fakeApi({ status: 'diverged' }));
check(
  "a pin off acc's history is refused",
  Boolean(res.problem && /history/.test(res.problem)),
  true
);
res = await checkBranchPin(pin('acc'), EXC, fakeApi({ branch: false }));
check('a missing acc is refused', Boolean(res.problem && /does not exist/.test(res.problem)), true);

// Importing must not run the check: the import above printed nothing, and a
// child that only imports it exits 0 without the report.
const mod = fileURLToPath(new URL('./check-supply-chain.mjs', import.meta.url));
const child = spawnSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `await import(${JSON.stringify('file:///' + mod.replace(/\\/g, '/'))})`,
  ],
  { encoding: 'utf8' }
);
check(
  'importing the module runs nothing',
  { status: child.status, out: child.stdout + child.stderr },
  { status: 0, out: '' }
);

if (failures.length) {
  console.error(`${failures.length} FAILED, ${passed} passed:\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check-supply-chain.test: ${passed} PASS`);
