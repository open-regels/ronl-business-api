#!/usr/bin/env node
// Checks the public status of the reconciler of ACC's own Operaton engine
// (#547): https://acc.operaton.open-regels.nl/deploy-status.json, which the
// reconciler on vm-cprmv-acc writes after every run
// (deployment/operaton-acc/reconciler/). Derived from
// check-keycloak-acc-status.mjs. Run by .github/workflows/operaton-acc-status.yml.
//
// It fails when:
// - the status says that the engine "may be open": it answered without a login
//   and the reconciler could not stop it. Said first, whatever the state;
// - the state is not "running" (failed, broken, held, waiting);
// - the last run could not reach GitHub or Docker, so the state is an old one;
// - the status was not written for longer than the grace period: the timer
//   does not run; or it is from the future;
// - the running release is not the one acc defines, longer than the grace
//   period after acc last changed it;
// - a running image digest is missing or differs from the digest pinned in
//   the running release's compose.yml: the digest that runs is read, not
//   assumed;
// - the installed reconciler differs from acc's (rerun install.sh), or the
//   status does not say whether it does.
//
// The release acc defines is computed as the reconciler computes it (its
// `release-id` subcommand): the first 12 hex characters of
// sha256("compose <blob id>\n").
//
// Env: OPACC_STATUS_URL (default the URL above), OPACC_GRACE_MINUTES (30),
// OPACC_GIT_DIR (".", a clone with acc's history), OPACC_REF ("HEAD"),
// OPACC_REPORT_FILE (receives the Markdown report as well as stdout).
// Exit 0 healthy, 1 a finding, 2 the check could not run.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const STATUS_URL = 'https://acc.operaton.open-regels.nl/deploy-status.json';
export const COMPOSE = 'deployment/operaton-acc/compose.yml';

// In the reconciler's open_text: an engine without a login could not be stopped.
const MAY_BE_OPEN = 'may be open';
// In every warning after which the reconciler keeps the state of an earlier run:
// no answer from GitHub or Docker, or no compose.yml in acc.
const NOTHING_DONE = 'nothing changed';
const CLOCK_MS = 5 * 60 * 1000; // how far the VM's clock may be ahead
const README = 'deployment/operaton-acc/README.md';

const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

/** The release <ref> defines, and when it last changed there. */
export function releaseId(ref = 'HEAD', cwd = '.') {
  const blob = git(cwd, 'rev-parse', '--verify', `${ref}:${COMPOSE}`);
  const release = createHash('sha256').update(`compose ${blob}\n`).digest('hex').slice(0, 12);
  const at = git(cwd, 'log', '-1', '--format=%cI', ref, '--', COMPOSE);
  return { release, changedAt: at ? new Date(at) : null };
}

/** The sha256 in an image reference or a repo digest, or null. */
const digestOf = (s) => /@sha256:([0-9a-f]{64})$/.exec(s ?? '')?.[1] ?? null;

/**
 * Judges a status against what acc defines.
 * @returns {{ok: boolean, problems: string[], notes: string[]}}
 */
export function evaluate({ status, expected }, now, graceMinutes = 30) {
  const problems = [];
  const notes = [];
  const graceMs = graceMinutes * 60 * 1000;
  // The reconciler's messages, each on one line.
  const detail = [
    status.warning && `warning: ${status.warning}`,
    status.hold_reason && `hold reason: ${status.hold_reason}`,
    status.last_attempt?.error &&
      `last attempt (${status.last_attempt.result}): ${status.last_attempt.error}`,
  ]
    .filter(Boolean)
    .map((d) => d.trim().replace(/\s*\n\s*/g, '; '));

  const open = detail.filter((d) => d.includes(MAY_BE_OPEN));
  if (open.length) {
    problems.push(
      `the engine may be open to anyone, without a login: stop it now (${README}, "If the engine may be open"). ${open.join('; ')}`
    );
  }

  if (status.state !== 'running') {
    problems.push(`state is ${status.state}${detail.length ? ` (${detail.join('; ')})` : ''}`);
  } else if (status.warning?.includes(NOTHING_DONE)) {
    // The state is the one of an earlier run. How long this lasts is not in the
    // status, so a daily check reports it at once.
    problems.push(`the last run could not do its work: ${status.warning}`);
  } else if (status.warning) {
    notes.push(`warning: ${status.warning}`);
  }

  const checked = new Date(status.checked_at);
  if (Number.isNaN(checked.getTime()) || now - checked > graceMs) {
    problems.push(
      `status not written since ${status.checked_at}: the reconciler's timer does not run`
    );
  } else if (checked - now > CLOCK_MS) {
    problems.push(`status written in the future, ${status.checked_at}: check the VM's clock`);
  }

  const running = status.running?.release ?? null;
  if (running !== expected.release) {
    const since = expected.changedAt ? now - expected.changedAt : Infinity;
    const msg = `running release ${running ?? 'none'}, acc defines ${expected.release}`;
    if (since > graceMs)
      problems.push(`${msg}, changed in acc at ${expected.changedAt?.toISOString() ?? '?'}`);
    else notes.push(`${msg}: within the grace period`);
  }

  // Without a running release there are no images, and the state says why.
  const names = status.running || status.state === 'running' ? ['operaton', 'postgres'] : [];
  for (const name of names) {
    const image = status.running?.images?.[name];
    const pinned = digestOf(image?.ref);
    const runs = digestOf(image?.digest);
    if (!runs) problems.push(`${name}: the running image digest could not be read`);
    else if (pinned !== runs)
      problems.push(`${name}: runs sha256:${runs}, compose.yml pins ${image.ref}`);
  }

  const matches = status.reconciler?.matches_repo;
  if (matches === false) {
    problems.push(`the installed reconciler differs from acc's: rerun install.sh (${README})`);
  } else if (matches !== true && (status.target || status.state === 'running')) {
    // Before the first fetch there is nothing to compare with, and no target.
    problems.push("the status does not say whether the installed reconciler is acc's");
  }

  return { ok: problems.length === 0, problems, notes };
}

export function report(result, status, expected) {
  const lines = [
    result.ok
      ? '**ACC Operaton: running what acc defines.**'
      : result.problems[0].includes(MAY_BE_OPEN)
        ? '**ACC Operaton: the engine may be open without a login.**'
        : '**ACC Operaton: findings.**',
    '',
  ];
  for (const p of result.problems) lines.push(`- ${p}`);
  for (const n of result.notes) lines.push(`- note: ${n}`);
  lines.push(
    '',
    `State \`${status.state}\`; running \`${status.running?.release ?? 'none'}\`` +
      ` (commit \`${status.running?.commit ?? '?'}\`); acc defines \`${expected.release}\`;` +
      ` status written ${status.checked_at}.`
  );
  return lines.join('\n') + '\n';
}

async function main(env = process.env) {
  const url = env.OPACC_STATUS_URL || STATUS_URL;
  const minutes = env.OPACC_GRACE_MINUTES || '30';
  if (!/^\d+$/.test(minutes)) {
    console.error(`OPACC_GRACE_MINUTES is not a number of minutes: ${minutes}`);
    return 2;
  }
  const grace = Number(minutes);
  let status;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    status = JSON.parse(await res.text());
    if (typeof status !== 'object' || status === null) throw new Error('not a JSON object');
  } catch (e) {
    console.error(`cannot read ${url}: ${e.message}`);
    return 2;
  }
  let expected;
  try {
    expected = releaseId(env.OPACC_REF || 'HEAD', env.OPACC_GIT_DIR || '.');
  } catch (e) {
    console.error(`cannot compute the release acc defines: ${e.message}`);
    return 2;
  }
  const result = evaluate({ status, expected }, new Date(), grace);
  const text = report(result, status, expected);
  process.stdout.write(text);
  if (env.OPACC_REPORT_FILE) fs.writeFileSync(env.OPACC_REPORT_FILE, text);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, text);
  return result.ok ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
