// Tests for check-crm-acc-status.mjs: node --test scripts/check-crm-acc-status.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PARTS, evaluate, releaseId, report, STATUS_URL } from './check-crm-acc-status.mjs';

const SCRIPT = fileURLToPath(new URL('./check-crm-acc-status.mjs', import.meta.url));
const RECONCILER = fileURLToPath(
  new URL('../deployment/crm-acc/reconciler/reconcile.sh', import.meta.url)
);
const REPO = fileURLToPath(new URL('..', import.meta.url));

const now = new Date('2026-12-23T06:17:00Z');
const ESPO = 'espocrm:10.0.11-apache@sha256:' + '1'.repeat(64);
const PG = 'postgres:16-alpine@sha256:' + '2'.repeat(64);
const expected = { release: 'abcdef012345', changedAt: new Date('2026-12-20T10:00:00Z') };

function status(over = {}) {
  return {
    checked_at: '2026-12-23T06:16:00Z',
    state: 'running',
    hold_reason: null,
    target: { release: 'abcdef012345', commit: 'c'.repeat(40) },
    running: {
      release: 'abcdef012345',
      commit: 'c'.repeat(40),
      since: '2026-12-20T10:03:00Z',
      images: {
        espocrm: { ref: ESPO, digest: 'espocrm@sha256:' + '1'.repeat(64) },
        postgres: { ref: PG, digest: 'postgres@sha256:' + '2'.repeat(64) },
      },
    },
    previous: null,
    last_attempt: {
      release: 'abcdef012345',
      result: 'deployed',
      at: '2026-12-20T10:03:00Z',
      error: null,
    },
    last_backup: { file: '20261220T100200Z-before-abcdef012345.dump', at: '2026-12-20T10:02:00Z' },
    reconciler: { commit: 'c'.repeat(40), matches_repo: true },
    warning: null,
    ...over,
  };
}
const ev = (s, e = expected) => evaluate({ status: s, expected: e }, now, 30);

// Git's own sh on Windows, where `sh` may not be in PATH.
const SH =
  process.platform === 'win32'
    ? path.join(
        execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
        '../../../bin/sh.exe'
      )
    : 'sh';

/** A repository of the test's own, so nothing depends on what is checked out. */
function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cracc-repo-'));
  const git = (date, ...args) => {
    const set = ['user.name=ci', 'user.email=ci@example.invalid', 'commit.gpgsign=false'];
    const c = [...set, 'core.autocrlf=false'].flatMap((s) => ['-c', s]);
    const env = { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date };
    execFileSync('git', [...c, '-C', dir, ...args], { env });
  };
  git('', 'init', '-q');
  return {
    dir,
    commit(file, content, date) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
      git(date, 'add', '.');
      git(date, 'commit', '-q', '-m', date);
    },
    remove: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

// A file that is part of the release, or in a directory that is.
const FILES = PARTS.map(([, p]) => (/\.(yml|sh)$/.test(p) ? p : `${p}/a.js`));
const COMPOSE = FILES[0];

test('the release id is the one the reconciler computes, and only its parts change it', () => {
  const repo = tempRepo();
  const after = (file, content, date) => {
    repo.commit(file, content, date);
    const fromShell = execFileSync(SH, [RECONCILER, 'release-id', 'HEAD'], {
      cwd: repo.dir,
      encoding: 'utf8',
    }).trim();
    const { release, changedAt } = releaseId('HEAD', repo.dir);
    assert.match(fromShell, /^[0-9a-f]{12}$/);
    assert.equal(release, fromShell);
    return { release, changedAt: changedAt.toISOString() };
  };
  try {
    for (const file of FILES.slice(1)) repo.commit(file, 'one\n', '2026-11-30T10:00:00Z');
    const first = after(COMPOSE, 'name: one\n', '2026-12-01T10:00:00Z');
    assert.equal(first.changedAt, '2026-12-01T10:00:00.000Z');
    assert.deepEqual(after('README.md', 'other\n', '2026-12-02T10:00:00Z'), first);
    assert.deepEqual(after('crm/Dockerfile', 'other\n', '2026-12-02T11:00:00Z'), first);
    let last = first;
    FILES.forEach((file, i) => {
      const next = after(file, 'two\n', `2026-12-0${i + 3}T10:00:00Z`);
      assert.notEqual(next.release, last.release, file);
      assert.equal(next.changedAt, `2026-12-0${i + 3}T10:00:00.000Z`);
      last = next;
    });
  } finally {
    repo.remove();
  }
});

test("the URL is the CRM's, and every part of a release exists", () => {
  assert.equal(STATUS_URL, 'https://acc.crm.open-regels.nl/deploy-status.json');
  for (const [, file] of PARTS) assert.ok(fs.existsSync(path.join(REPO, file)), file);
});

test('running and current: ok', () => {
  const r = ev(status());
  assert.equal(r.ok, true, r.problems.join('; '));
});

test('state failed, broken or held: a finding that names the state and the warning', () => {
  for (const state of ['failed', 'broken', 'held', 'waiting']) {
    const r = ev(
      status({
        state,
        warning: 'deploy of x failed',
        hold_reason: state === 'held' ? 'manual restore' : null,
      })
    );
    assert.equal(r.ok, false, state);
    const text = r.problems.join(' ');
    assert.match(text, new RegExp(state));
    assert.match(text, /deploy of x failed/);
    if (state === 'held') assert.match(text, /manual restore/);
  }
});

test('running release behind acc past the grace period: a finding; within it: ok', () => {
  const behind = status({ running: { ...status().running, release: '000000000000' } });
  assert.equal(ev(behind).ok, false);
  const fresh = { release: 'abcdef012345', changedAt: new Date('2026-12-23T06:00:00Z') };
  assert.equal(ev(behind, fresh).ok, true, ev(behind, fresh).problems.join('; '));
});

test('a running digest that differs from the pin: a finding', () => {
  const s = status();
  s.running.images.espocrm.digest = 'espocrm@sha256:' + '9'.repeat(64);
  const r = ev(s);
  assert.equal(r.ok, false);
  assert.match(r.problems.join(' '), /espocrm/);
});

test('a running digest that could not be read: a finding', () => {
  const s = status();
  s.running.images.postgres.digest = null;
  assert.equal(ev(s).ok, false);
});

test('a status not written for longer than the grace period: a finding', () => {
  const r = ev(status({ checked_at: '2026-12-23T05:00:00Z' }));
  assert.equal(r.ok, false);
  assert.match(r.problems.join(' '), /not written|timer/);
});

test('an installed reconciler behind acc: a finding', () => {
  const r = ev(status({ reconciler: { commit: 'c'.repeat(40), matches_repo: false } }));
  assert.equal(r.ok, false);
  assert.match(r.problems.join(' '), /install\.sh/);
});

test('a running release without both images: a finding', () => {
  const { images } = status().running;
  for (const [left, missing] of [
    [undefined, /espocrm.*postgres/],
    [{}, /espocrm.*postgres/],
    [{ espocrm: images.espocrm }, /postgres: /],
    [{ postgres: images.postgres }, /espocrm: /],
  ]) {
    const r = ev(status({ running: { ...status().running, images: left } }));
    assert.equal(r.ok, false, JSON.stringify(left));
    assert.match(r.problems.join(' '), missing);
  }
});

test('state running without a running release: a finding, also within the grace period', () => {
  const fresh = { ...expected, changedAt: new Date('2026-12-23T06:00:00Z') };
  assert.equal(ev(status({ running: null }), fresh).ok, false);
});

test('whether the reconciler is the one of acc is not known: a finding', () => {
  for (const reconciler of [undefined, null, {}, { matches_repo: null }]) {
    const r = ev(status({ reconciler }));
    assert.equal(r.ok, false, JSON.stringify(reconciler));
    assert.match(r.problems.join(' '), /installed reconciler/);
  }
});

test('nothing deployed yet: the state, and nothing about what cannot be there yet', () => {
  const s = status({
    state: 'waiting',
    target: null,
    running: null,
    last_attempt: null,
    reconciler: { commit: null, matches_repo: null },
    warning: 'fetch of acc from x failed, nothing changed: y',
  });
  const r = ev(s);
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /^state is waiting .*fetch of acc/);
  assert.doesNotMatch(r.problems.join(' '), /image|digest|installed reconciler/);
});

test('a status from the future: a finding; a few minutes of clock difference: ok', () => {
  const r = ev(status({ checked_at: '2026-12-23T06:40:00Z' }));
  assert.equal(r.ok, false);
  assert.match(r.problems.join(' '), /future/);
  assert.equal(ev(status({ checked_at: '2026-12-23T06:20:00Z' })).ok, true);
});

test('a run that could not do its work: a finding, although the state is still running', () => {
  // Every warning of reconcile.sh after which the state stays as it was.
  const source = fs.readFileSync(RECONCILER, 'utf8');
  const warnings = [...source.matchAll(/warning="([^"]*nothing changed)/g)].map((m) => m[1]);
  assert.equal(warnings.length, 3, warnings.join('; '));
  for (const warning of warnings) {
    const r = ev(status({ warning }));
    assert.equal(r.ok, false, warning);
    assert.ok(r.problems.join(' ').includes(warning));
  }
  // A repair is only a note.
  const r = ev(status({ warning: 'running release abcdef012345 was unhealthy; re-applied it' }));
  assert.equal(r.ok, true, r.problems.join('; '));
  assert.equal(r.notes.length, 1);
});

test('a CRM that may be open: the first finding, whatever the state', () => {
  // The words of reconcile.sh, which writes them when it could not stop an
  // CRM without a login.
  const open = /open_text="(.*)"/.exec(fs.readFileSync(RECONCILER, 'utf8'))?.[1];
  assert.match(open ?? '', /may be open/);
  const attempt = { ...status().last_attempt, result: 'failed', error: `up failed\n${open}` };
  for (const state of ['running', 'waiting', 'failed', 'broken', 'held'])
    for (const over of [{ warning: open }, { hold_reason: open }, { last_attempt: attempt }]) {
      // Another finding as well, which must not come first.
      const s = status({ state, checked_at: '2026-12-23T05:00:00Z', ...over });
      const r = ev(s);
      const label = `${state}, ${Object.keys(over)[0]}`;
      assert.equal(r.ok, false, label);
      assert.match(r.problems[0], /may be open/, label);
      assert.ok(r.problems.length > 1, label);
      const lines = report(r, s, expected).split('\n');
      assert.match(lines[0], /may be open/, label);
    }
  // Stopped, so not open: an ordinary finding.
  const r = ev(status({ state: 'failed', warning: 'the CRM was stopped' }));
  assert.doesNotMatch(r.problems.join(' '), /may be open/);
});

test('an error of more than one line stays one line in the report', () => {
  const s = status({
    state: 'failed',
    last_attempt: { release: 'abcdef012345', result: 'failed', at: '', error: 'one\ntwo' },
  });
  assert.match(report(ev(s), s, expected), /^- state is failed \(.*one; two\)$/m);
});

/** Serve <body> once with <code>; run the script against it; returns {code, out}. */
async function runAgainst(code, body, env = {}) {
  const server = http.createServer((_, res) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/deploy-status.json`;
  const report = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cracc-')), 'report.md');
  try {
    const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, [SCRIPT], {
      cwd: REPO,
      env: { ...process.env, CRACC_STATUS_URL: url, CRACC_REPORT_FILE: report, ...env },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const exit = await new Promise((r) => child.on('close', r));
    return {
      code: exit,
      out,
      report: fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '',
    };
  } finally {
    server.close();
  }
}

test('status unreachable or not JSON: exit 2', async () => {
  assert.equal((await runAgainst(200, '<html>not json</html>')).code, 2);
  assert.equal((await runAgainst(502, 'bad gateway')).code, 2);
  const r = await runAgainst(200, '{}', {
    CRACC_STATUS_URL: 'http://127.0.0.1:9/deploy-status.json',
  });
  assert.equal(r.code, 2);
});

test('a grace period that is not a number of minutes: exit 2', async (t) => {
  const repo = tempRepo();
  t.after(repo.remove);
  for (const file of FILES) repo.commit(file, 'one\n', '2026-12-01T10:00:00Z');
  for (const minutes of ['soon', '-5', 'Infinity']) {
    const env = { CRACC_GIT_DIR: repo.dir, CRACC_GRACE_MINUTES: minutes };
    const r = await runAgainst(200, JSON.stringify(status()), env);
    assert.equal(r.code, 2, minutes);
    assert.match(r.out, /CRACC_GRACE_MINUTES/);
  }
});

test('a finding: exit 1, and the report says why', async (t) => {
  const repo = tempRepo();
  t.after(repo.remove);
  for (const file of FILES) repo.commit(file, 'one\n', '2026-12-01T10:00:00Z');
  const r = await runAgainst(
    200,
    JSON.stringify(status({ state: 'broken', warning: 'restore of x failed' })),
    { CRACC_GIT_DIR: repo.dir }
  );
  assert.equal(r.code, 1, r.out);
  assert.match(r.report, /broken/);
  assert.match(r.report, /restore of x failed/);
});
