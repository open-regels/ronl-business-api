// Tests for .github/workflows/operaton-acc-site.yml (#547): its validation
// step must fail when validate-with-cprmv.sh fails. Runs the step's own `run:`
// block under the shell GitHub would use for it, against a CPRMV checkout
// whose Caddyfile no longer imports sites.d (the script stops before Docker).
// A step piping the script into `tee` under GitHub's default `bash -e` passed
// whatever the script said. Run with
// `node --test deployment/operaton-acc/test/workflow.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WORKFLOW = path.join(ROOT, '.github/workflows/operaton-acc-site.yml');

// Git's own bash and sh on Windows, where `bash` in PATH may be WSL's.
const WINDOWS = process.platform === 'win32';
const GIT_BIN =
  WINDOWS &&
  path.join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin');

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
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'opacc-wf-'));
  try {
    // A workspace like the runner's: this repository's deployment/, and cprmv/.
    // A junction on Windows: a symbolic link needs extra rights there.
    fs.symlinkSync(path.join(ROOT, 'deployment'), path.join(work, 'deployment'), 'junction');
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
    const r = spawnSync(WINDOWS ? path.join(GIT_BIN, `${cmd}.exe`) : cmd, [...args, script], {
      cwd: work,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME ?? os.homedir(),
        SYSTEMROOT: process.env.SYSTEMROOT,
        GITHUB_OUTPUT: path.join(work, 'output'),
        GITHUB_STEP_SUMMARY: path.join(work, 'summary'),
      },
    });
    assert.notEqual(r.status, 0, `the step passed:\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout + r.stderr, /no longer imports/);
  } finally {
    // The link first, by itself: nothing may follow it into this repository.
    fs.rmSync(path.join(work, 'deployment'), { force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('the workflow runs every bats file and shellchecks every shell script', () => {
  const text = fs.readFileSync(WORKFLOW, 'utf8');
  const top = path.join(ROOT, 'deployment/operaton-acc');
  const files = fs
    .readdirSync(top, { recursive: true })
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => fs.statSync(path.join(top, f)).isFile());
  // The arguments of the commands: files or directories for bats, globs for shellcheck.
  const runs = text.split('\n').filter((l) => l.includes('/bin/bats" '));
  const batsArgs = runs
    .flatMap((l) => l.trim().split(/\s+/))
    .map((a) => a.replace('deployment/operaton-acc/', ''));
  const globs = (/shellcheck (.+)/.exec(text)?.[1] ?? '').split(/\s+/);
  const covered = (f) =>
    globs.some(
      (g) => path.posix.dirname(g) === path.posix.dirname(f) && path.posix.matchesGlob(f, g)
    );

  const bats = files.filter((f) => f.endsWith('.bats'));
  assert.ok(bats.length >= 4, bats.join(' '));
  for (const f of bats)
    assert.ok(batsArgs.includes(f) || batsArgs.includes(path.posix.dirname(f)), `bats: ${f}`);

  const shell = files.filter(
    (f) =>
      !f.endsWith('.bats') && /^#!.*\b(ba)?sh\b/.test(fs.readFileSync(path.join(top, f), 'utf8'))
  );
  assert.ok(shell.length >= 8, shell.join(' '));
  for (const f of shell) assert.ok(covered(f), `shellcheck: ${f}`);
});

// docker-compose.yml refuses to load without CADDY_IMAGE, whatever the compose
// command, and check-site.sh runs compose itself. GitHub passes a step only its
// own `env:`, so a step without it fails there while a shell that exports the
// variable hides that.
test('every step that uses the harness gets CADDY_IMAGE', () => {
  const steps = fs
    .readFileSync(WORKFLOW, 'utf8')
    .split(/^ {6}- /m)
    .slice(1)
    .filter((s) => /run:[^#]*(test\/docker-compose\.yml|check-site\.sh)/.test(s));
  assert.equal(steps.length, 4, 'start, check, logs and stop');
  for (const step of steps)
    assert.match(
      step,
      /^ {8}env:\n(?: {10}.*\n)* {10}CADDY_IMAGE: \$\{\{ steps\.validate\.outputs\.caddy_image \}\}$/m,
      step.split('\n')[0]
    );
});
