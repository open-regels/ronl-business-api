// Tests for check-keycloak-acc-status.mjs: node --test scripts/check-keycloak-acc-status.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { evaluate, releaseId } from './check-keycloak-acc-status.mjs';

const SCRIPT = fileURLToPath(new URL('./check-keycloak-acc-status.mjs', import.meta.url));
const RECONCILER = fileURLToPath(
  new URL('../deployment/keycloak-acc/reconciler/reconcile.sh', import.meta.url)
);
const REPO = fileURLToPath(new URL('..', import.meta.url));

const now = new Date('2026-12-23T06:17:00Z');
const KC = 'quay.io/keycloak/keycloak:23.0@sha256:' + '1'.repeat(64);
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
        keycloak: { ref: KC, digest: 'quay.io/keycloak/keycloak@sha256:' + '1'.repeat(64) },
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

test('the release id matches the shell formula', () => {
  const fromShell = execFileSync('sh', [RECONCILER, 'release-id', 'HEAD'], {
    cwd: REPO,
    encoding: 'utf8',
  }).trim();
  assert.match(fromShell, /^[0-9a-f]{12}$/);
  assert.equal(releaseId('HEAD', REPO).release, fromShell);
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
  s.running.images.keycloak.digest = 'quay.io/keycloak/keycloak@sha256:' + '9'.repeat(64);
  const r = ev(s);
  assert.equal(r.ok, false);
  assert.match(r.problems.join(' '), /keycloak/);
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

/** Serve <body> once with <code>; run the script against it; returns {code, out}. */
async function runAgainst(code, body, env = {}) {
  const server = http.createServer((_, res) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/deploy-status.json`;
  const report = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kcacc-')), 'report.md');
  try {
    const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, [SCRIPT], {
      cwd: REPO,
      env: { ...process.env, KCACC_STATUS_URL: url, KCACC_REPORT_FILE: report, ...env },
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
    KCACC_STATUS_URL: 'http://127.0.0.1:9/deploy-status.json',
  });
  assert.equal(r.code, 2);
});

test('a finding: exit 1, and the report says why', async () => {
  const r = await runAgainst(
    200,
    JSON.stringify(status({ state: 'broken', warning: 'restore of x failed' }))
  );
  assert.equal(r.code, 1, r.out);
  assert.match(r.report, /broken/);
  assert.match(r.report, /restore of x failed/);
});
