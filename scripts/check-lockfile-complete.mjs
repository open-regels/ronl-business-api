#!/usr/bin/env node
// Checks that package-lock.json is complete: every dependency an entry declares
// has an entry of its own where Node would find it (open-regels/linked-data-explorer#436).
//
// Why: `npm install --package-lock-only` (what Renovate runs) can drop a nested
// entry and report "up to date" without adding it back, and neither
// `npm ls --package-lock-only` nor `npm ci` complains. Renovate's tar override
// pull request (open-regels/linked-data-explorer#427) deleted node_modules/tar that way. This reads the
// lockfile only; it never installs anything.
//
// Presence only, not versions: an override makes a range mismatch legitimate
// (node-gyp asks for tar ^7.5.7 and is meant to get tar 8).
//
// Known limit: presence only, so it cannot catch a lost nested copy
// (node_modules/a/node_modules/b) while a different version of b is hoisted
// above it; the lookup then finds the hoisted one. Versions are deliberately
// not compared, because overrides make range mismatches legitimate.
//
// Usage: node scripts/check-lockfile-complete.mjs [path/to/package-lock.json]
// Exit codes: 0 complete, 1 a dependency is missing, 2 unreadable lockfile.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const NODE_MODULES = "node_modules";

// Where Node looks for `name` from the entry at `key`: its own node_modules,
// then each ancestor's, up to the root's.
function parentOf(key) {
  const i = key.lastIndexOf(`/${NODE_MODULES}/`);
  return i === -1 ? "" : key.slice(0, i);
}

function resolves(packages, key, name) {
  let base = key;
  for (;;) {
    const candidate =
      base === ""
        ? `${NODE_MODULES}/${name}`
        : `${base}/${NODE_MODULES}/${name}`;
    if (Object.hasOwn(packages, candidate)) return true;
    if (base === "") return false;
    base = parentOf(base);
  }
}

// An entry is a workspace or the root when its path is not inside node_modules.
function isProjectEntry(key) {
  return key === "" || !key.split("/").includes(NODE_MODULES);
}

export function findMissing(lock) {
  const packages = lock.packages ?? {};
  const missing = [];
  for (const [key, entry] of Object.entries(packages)) {
    if (!entry || typeof entry !== "object") continue;
    // A link only points at its target, which must have an entry of its own.
    if (entry.link) {
      if (
        typeof entry.resolved === "string" &&
        !Object.hasOwn(packages, entry.resolved)
      ) {
        missing.push({ key, links: entry.resolved });
      }
      continue;
    }
    const needed = new Set(Object.keys(entry.dependencies ?? {}));
    // Bundled dependencies ship inside the tarball and get no entry of their own.
    const bundled = entry.bundleDependencies ?? entry.bundledDependencies;
    if (bundled === true) needed.clear();
    else if (Array.isArray(bundled))
      for (const name of bundled) needed.delete(name);
    // Optional ones may legitimately be absent, even when also listed above.
    for (const name of Object.keys(entry.optionalDependencies ?? {}))
      needed.delete(name);
    const meta = entry.peerDependenciesMeta ?? {};
    for (const peer of Object.keys(entry.peerDependencies ?? {})) {
      if (!meta[peer]?.optional) needed.add(peer);
    }
    // npm installs devDependencies only for the root and the workspaces.
    if (isProjectEntry(key)) {
      for (const dev of Object.keys(entry.devDependencies ?? {}))
        needed.add(dev);
    }
    for (const name of needed) {
      if (!resolves(packages, key, name))
        missing.push({ key: key === "" ? "(root)" : key, name });
    }
  }
  return missing;
}

function main(argv) {
  const path = argv[2] ?? "./package-lock.json";
  let lock;
  try {
    lock = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`Cannot read ${path}: ${error.message}`);
    return 2;
  }
  if (
    ![2, 3].includes(lock?.lockfileVersion) ||
    !lock.packages ||
    typeof lock.packages !== "object" ||
    Array.isArray(lock.packages)
  ) {
    console.error(
      `${path} is not a lockfileVersion 2 or 3 file with a "packages" map.`,
    );
    return 2;
  }
  const missing = findMissing(lock);
  if (missing.length === 0) {
    console.log(`OK: ${path} contains every dependency its entries declare.`);
    return 0;
  }
  for (const { key, name, links } of missing) {
    if (links)
      console.error(
        `${key} links to ${links}, which the lockfile does not contain`,
      );
    else
      console.error(
        `${key} needs ${name}, which the lockfile does not contain`,
      );
  }
  console.error(
    "Run `npm update <name> --package-lock-only` or regenerate the lockfile; see open-regels/linked-data-explorer#436.",
  );
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exit(main(process.argv));
