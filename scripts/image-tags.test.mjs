// Tests for image-tags.mjs (container images, open-regels/linked-data-explorer and
// open-regels/ttl-editor). Self-contained, like the other scripts/*.test.mjs: no test
// runner, prints a PASS count, exits 1 on a failure.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveImageTags } from "./image-tags.mjs";

const SCRIPT = fileURLToPath(new URL("./image-tags.mjs", import.meta.url));
const image = "ghcr.io/open-regels/ttl-editor";
const sha = "0123456789abcdef0123456789abcdef01234567";
const version = "2026.12.2";

let passed = 0;
const failures = [];

function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    got: ${a}\n    expected: ${e}`);
}
function throwsMessage(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e.message;
  }
}

check(
  "acc: sha tag and acc tag, prerelease label",
  resolveImageTags({
    image,
    sha,
    ref: "refs/heads/acc",
    version,
    versionTagExists: false,
  }),
  {
    tags: [`${image}:sha-${sha}`, `${image}:acc`],
    versionLabel: "2026.12.2-acc.0123456",
  },
);
check(
  "main without the version tag: sha, stable and the version",
  resolveImageTags({
    image,
    sha,
    ref: "refs/heads/main",
    version,
    versionTagExists: false,
  }),
  {
    tags: [`${image}:sha-${sha}`, `${image}:stable`, `${image}:2026.12.2`],
    versionLabel: "2026.12.2",
  },
);
check(
  "main with the version tag already published: it is not moved",
  resolveImageTags({
    image,
    sha,
    ref: "refs/heads/main",
    version,
    versionTagExists: true,
  }),
  {
    tags: [`${image}:sha-${sha}`, `${image}:stable`],
    versionLabel: "2026.12.2",
  },
);
check(
  "a feature branch is refused",
  throwsMessage(() =>
    resolveImageTags({
      image,
      sha,
      ref: "refs/heads/feat/x",
      version,
      versionTagExists: false,
    }),
  )?.includes("refs/heads/feat/x"),
  true,
);
for (const bad of ["2026.12", "v2026.12.2"]) {
  check(
    `version ${bad} is refused, naming it`,
    throwsMessage(() =>
      resolveImageTags({
        image,
        sha,
        ref: "refs/heads/main",
        version: bad,
        versionTagExists: false,
      }),
    )?.includes(bad),
    true,
  );
}

check(
  "a 7-character sha is refused",
  throwsMessage(() =>
    resolveImageTags({
      image,
      sha: sha.slice(0, 7),
      ref: "refs/heads/acc",
      version,
      versionTagExists: false,
    }),
  )?.includes(sha.slice(0, 7)),
  true,
);

// ── command line ────────────────────────────────────────────────────────────
function cli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
}
const okArgs = [
  "--image",
  image,
  "--sha",
  sha,
  "--ref",
  "refs/heads/main",
  "--version",
  version,
  "--version-tag-exists",
  "false",
];
const out = cli(okArgs);
check("cli exits 0", out.status, 0);
check(
  "cli prints a $GITHUB_OUTPUT block",
  out.stdout,
  `tags<<TAGS_END\n${image}:sha-${sha}\n${image}:stable\n${image}:2026.12.2\nTAGS_END\nversion-label=2026.12.2\n`,
);
check("cli exits 1 on a bad ref", cli(okArgs.map((a) => (a === "refs/heads/main" ? "refs/heads/x" : a))).status, 1);
check("cli exits 1 on a missing argument", cli(okArgs.slice(2)).status, 1);
check(
  "cli exits 1 on a non-boolean --version-tag-exists",
  cli(okArgs.map((a) => (a === "false" ? "maybe" : a))).status,
  1,
);

const unknown = cli([...okArgs, "--bogus", "x"]);
check("cli exits 1 on an unknown flag", unknown.status, 1);
check("cli names the unknown flag", unknown.stderr.includes("--bogus"), true);
const repeated = cli([...okArgs, "--sha", sha]);
check("cli exits 1 on a repeated flag", repeated.status, 1);
check("cli names the repeated flag", repeated.stderr.includes("--sha"), true);

// ── the shared files are guarded by a fingerprint ──────────────────────────
// The Linked Data Explorer and ttl-editor each hold a byte copy of
// image-tags.mjs and of this test, and each copy is checked against the same
// image-tags.fingerprint.json. A change to either file needs both repositories
// and both fingerprints. The sha256 is of the LF-normalised bytes, so a CRLF
// checkout on Windows still matches. The hashes live in the JSON, so this test
// can hash itself.
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const normalise = (text) => text.replace(/\r\n/g, "\n");
const fingerprint = JSON.parse(
  readFileSync(new URL("./image-tags.fingerprint.json", import.meta.url), "utf8"),
);
function fingerprintProblem(name, text) {
  return sha256(normalise(text)) === fingerprint.files[name]
    ? null
    : `${name} differs from image-tags.fingerprint.json: change it in both repositories and update both fingerprints`;
}
for (const name of ["image-tags.mjs", "image-tags.test.mjs"]) {
  const copy = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
  check(`${name} matches its fingerprint`, fingerprintProblem(name, copy), null);
  check(
    `a CRLF checkout of ${name} still matches`,
    fingerprintProblem(name, normalise(copy).replace(/\n/g, "\r\n")),
    null,
  );
  check(
    `a tampered ${name} is refused, naming the file`,
    fingerprintProblem(name, `${copy}\n// x`)?.startsWith(`${name} differs`),
    true,
  );
}

if (failures.length > 0) {
  console.error(`FAIL: ${failures.length} failing, ${passed} passing\n`);
  for (const f of failures) console.error(`- ${f}\n`);
  process.exit(1);
}
console.log(`PASS: ${passed} checks`);
