// Run with: node --test scripts/check-regular-files.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "check-regular-files.sh",
);

// A repository whose index has the entries [mode, path]; the script reads nothing else.
function check(t, entries, args) {
  const dir = mkdtempSync(join(tmpdir(), "regular-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...rest) => {
    const run = spawnSync("git", rest, {
      cwd: dir,
      encoding: "utf8",
      input: "x\n",
    });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  git("init", "-q");
  const blob = git("hash-object", "-w", "--stdin");
  for (const [mode, path] of entries) {
    git("update-index", "--add", "--cacheinfo", `${mode},${blob},${path}`);
  }
  const run = spawnSync("sh", [SCRIPT, ...args], {
    cwd: dir,
    encoding: "utf8",
  });
  return { status: run.status, out: run.stdout + run.stderr };
}

test("regular files pass", (t) => {
  const entries = [
    ["100644", "a/package.json"],
    ["100644", "b.json"],
  ];
  assert.equal(check(t, entries, ["a/package.json", "b.json"]).status, 0);
});

for (const [what, entries] of [
  ["a symbolic link", [["120000", "a.json"]]],
  ["an executable file", [["100755", "a.json"]]],
  ["a submodule", [["160000", "a.json"]]],
  ["a directory", [["100644", "a.json/b"]]],
  ["a file that is not there", []],
]) {
  test(`${what} fails, and is named`, (t) => {
    const { status, out } = check(
      t,
      [...entries, ["100644", "b.json"]],
      ["a.json", "b.json"],
    );
    assert.equal(status, 1);
    assert.match(out, /a\.json/);
    assert.doesNotMatch(out, /b\.json/);
  });
}

test("a name is not a pattern", (t) => {
  assert.equal(check(t, [["100644", "a.json"]], ["*.json"]).status, 1);
});

test("without a file it is an error", (t) => {
  assert.equal(check(t, [], []).status, 2);
});
