#!/usr/bin/env node
// Checks the public status of ACC Keycloak's reconciler (#578, #196 stage 2):
// https://acc.keycloak.open-regels.nl/deploy-status.json, which the reconciler
// on vm-cprmv-acc writes after every run (deployment/keycloak-acc/reconciler/).
// Run daily by .github/workflows/keycloak-acc-status.yml.
//
// It fails when:
// - the state is not "running" (failed, broken, held, waiting);
// - the status was not written for longer than the grace period: the timer
//   does not run;
// - the running release is not the one acc defines, longer than the grace
//   period after acc last changed it;
// - a running image digest is missing or differs from the digest pinned in
//   the running release's compose.yml: the digest that runs is read, not
//   assumed;
// - the installed reconciler differs from acc's: rerun install.sh.
//
// The release acc defines is computed as the reconciler computes it (its
// `release-id` subcommand): the first 12 hex characters of
// sha256("compose <blob id>\ntheme <tree id>\n").
//
// Env: KCACC_STATUS_URL (default the URL above), KCACC_GRACE_MINUTES (30),
// KCACC_GIT_DIR (".", a clone with acc's history), KCACC_REF ("HEAD"),
// KCACC_REPORT_FILE (receives the Markdown report as well as stdout).
// Exit 0 healthy, 1 a finding, 2 the check could not run.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const STATUS_URL = 'https://acc.keycloak.open-regels.nl/deploy-status.json';
export const COMPOSE = 'deployment/keycloak-acc/compose.yml';
export const THEME = 'keycloak-themes/ronl';

const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

/** The release <ref> defines, and when it last changed there. */
export function releaseId(ref = 'HEAD', cwd = '.') {
  const blob = git(cwd, 'rev-parse', '--verify', `${ref}:${COMPOSE}`);
  const tree = git(cwd, 'rev-parse', '--verify', `${ref}:${THEME}`);
  const release = createHash('sha256')
    .update(`compose ${blob}\ntheme ${tree}\n`)
    .digest('hex')
    .slice(0, 12);
  const at = git(cwd, 'log', '-1', '--format=%cI', ref, '--', COMPOSE, THEME);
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
  const detail = [
    status.warning && `warning: ${status.warning}`,
    status.hold_reason && `hold reason: ${status.hold_reason}`,
    status.last_attempt?.error &&
      `last attempt (${status.last_attempt.result}): ${status.last_attempt.error}`,
  ].filter(Boolean);

  if (status.state !== 'running') {
    problems.push(`state is ${status.state}${detail.length ? ` (${detail.join('; ')})` : ''}`);
  } else if (status.warning) {
    notes.push(`warning: ${status.warning}`);
  }

  const checked = new Date(status.checked_at);
  if (Number.isNaN(checked.getTime()) || now - checked > graceMs) {
    problems.push(
      `status not written since ${status.checked_at}: the reconciler's timer does not run`
    );
  }

  const running = status.running?.release ?? null;
  if (running !== expected.release) {
    const since = expected.changedAt ? now - expected.changedAt : Infinity;
    const msg = `running release ${running ?? 'none'}, acc defines ${expected.release}`;
    if (since > graceMs)
      problems.push(`${msg}, changed in acc at ${expected.changedAt?.toISOString() ?? '?'}`);
    else notes.push(`${msg}: within the grace period`);
  }

  for (const [name, image] of Object.entries(status.running?.images ?? {})) {
    const pinned = digestOf(image?.ref);
    const runs = digestOf(image?.digest);
    if (!runs) problems.push(`${name}: the running image digest could not be read`);
    else if (pinned !== runs)
      problems.push(`${name}: runs sha256:${runs}, compose.yml pins ${image.ref}`);
  }

  if (status.reconciler?.matches_repo === false) {
    problems.push(
      "the installed reconciler differs from acc's: rerun install.sh (deployment/keycloak-acc/README.md)"
    );
  }

  return { ok: problems.length === 0, problems, notes };
}

export function report(result, status, expected) {
  const lines = [
    result.ok ? '**ACC Keycloak: running what acc defines.**' : '**ACC Keycloak: findings.**',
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
  const url = env.KCACC_STATUS_URL || STATUS_URL;
  const grace = Number(env.KCACC_GRACE_MINUTES || 30);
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
    expected = releaseId(env.KCACC_REF || 'HEAD', env.KCACC_GIT_DIR || '.');
  } catch (e) {
    console.error(`cannot compute the release acc defines: ${e.message}`);
    return 2;
  }
  const result = evaluate({ status, expected }, new Date(), grace);
  const text = report(result, status, expected);
  process.stdout.write(text);
  if (env.KCACC_REPORT_FILE) fs.writeFileSync(env.KCACC_REPORT_FILE, text);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, text);
  return result.ok ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
