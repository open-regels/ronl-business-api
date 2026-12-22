// Tests for .github/workflows/keycloak-acc-site.yml (#578): its validation
// step must fail when validate-with-cprmv.sh fails. Runs the step's own `run:`
// block under the shell GitHub would use for it, against a CPRMV checkout
// whose Caddyfile no longer imports sites.d (the script stops before Docker).
// A step piping the script into `tee` under GitHub's default `bash -e` passed
// whatever the script said. Run with
// `node --test deployment/keycloak-acc/test/workflow.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WORKFLOW = path.join(ROOT, '.github/workflows/keycloak-acc-site.yml');

// GitHub's shells for a `run:` step on Linux
// (docs: "jobs.<job_id>.steps[*].shell").
function shellArgs(shell) {
  if (shell === undefined) return ['bash', '-e'];
  if (shell === 'bash') return ['bash', '--noprofile', '--norc', '-eo', 'pipefail'];
  if (shell === 'sh') return ['sh', '-e'];
  throw new Error(`no mapping for shell ${shell}`);
}

// The step with `id: validate`, read from the workflow's text: its `shell:` and
// its `run: |` block. No YAML package: the workflow runs this before any
// npm install. A workflow-level or job-level `defaults:` would change the shell,
// so the test refuses one rather than read it wrongly.
function validateStep() {
  const lines = fs.readFileSync(WORKFLOW, 'utf8').split('\n');
  assert.ok(!lines.some((l) => /^\s*defaults:/.test(l)), 'defaults: is not read by this test');
  const at = lines.findIndex((l) => /^\s+id: validate\s*$/.test(l));
  assert.ok(at > 0, 'no step with id validate');
  const indent = lines[at].search(/\S/);
  // The step ends at the next line indented less than its keys.
  let end = at + 1;
  while (end < lines.length && (lines[end].trim() === '' || lines[end].search(/\S/) >= indent))
    end++;
  const step = lines.slice(at - 1, end);
  const shell = step.map((l) => l.match(/^\s+shell:\s*(\S+)/)?.[1]).find(Boolean);
  const r = step.findIndex((l) => /^\s+run: \|\s*$/.test(l));
  assert.ok(r >= 0, 'the validate step has no `run: |` block');
  // `run:` is the step's last key, so the block runs to the end of the step.
  const body = step.slice(r + 1);
  const bodyIndent = Math.min(...body.filter((l) => l.trim()).map((l) => l.search(/\S/)));
  const run = body.map((l) => l.slice(bodyIndent)).join('\n');
  return { step: { run }, shell };
}

test('the validation step fails when CPRMV no longer imports sites.d', () => {
  const { step, shell } = validateStep();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcacc-wf-'));
  try {
    // A workspace like the runner's: this repository's deployment/, and cprmv/.
    fs.symlinkSync(path.join(ROOT, 'deployment'), path.join(work, 'deployment'));
    const acc = path.join(work, 'cprmv/deployment/vm/acc');
    fs.mkdirSync(acc, { recursive: true });
    fs.writeFileSync(
      path.join(acc, 'compose.yml'),
      'services:\n  caddy:\n    image: caddy:2.11.9-alpine@sha256:' + '0'.repeat(64) + '\n'
    );
    fs.writeFileSync(path.join(acc, 'Caddyfile'), ':80 {\n\trespond "no sites.d here"\n}\n');
    const script = path.join(work, 'step.sh');
    fs.writeFileSync(script, step.run);
    const [cmd, ...args] = shellArgs(shell);
    const r = spawnSync(cmd, [...args, script], {
      cwd: work,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GITHUB_OUTPUT: path.join(work, 'output'),
        GITHUB_STEP_SUMMARY: path.join(work, 'summary'),
      },
    });
    assert.notEqual(r.status, 0, `the step passed:\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout + r.stderr, /no longer imports/);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
