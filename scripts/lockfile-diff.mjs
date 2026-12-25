#!/usr/bin/env node
/**
 * lockfile-diff.mjs — what a package-lock.json change actually contains.
 *
 * A dependency pull request shows its reviewer the direct change
 * (`prettier ^3.9.7 → ^3.9.8`). What moves is the lockfile, and nobody reads
 * a lockfile diff: a new transitive package, a new origin, a downgrade, a
 * licence change, a new install script. This compares two lockfiles as data
 * and says which of those happened (ICTU recommendation 9;
 * open-regels/linked-data-explorer#248).
 *
 * Reads the lockfiles and the package.json files (of the root and of every
 * workspace) only: it never runs npm and never installs, like the daily audit
 * (--package-lock-only) and the release SBOM.
 *
 * The same file in linked-data-explorer, ttl-editor and ronl-business-api;
 * each repository's policy is lockfile-review.json at its root.
 * Copied from linked-data-explorer 67bd0ae.
 *
 * Usage:
 *   node scripts/lockfile-diff.mjs <base-lockfile> <head-lockfile>
 *     --manifest <package.json of head>
 *     [--config lockfile-review.json] [--out report.md] [--comment comment.md]
 *
 * Exit: 0 nothing blocking, 1 a blocking finding, 2 a lockfile, a package.json
 * or the config could not be used — which must never read as clean.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const REGISTRY = "https://registry.npmjs.org/";
const NODE_MODULES = "node_modules/";

/** Input this cannot use: exit 2, never "clean". */
export class InputError extends Error {}

/** Only lockfileVersion 3 records every field read here. */
export function parseLockfile(text, label) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw new InputError(`${label} is not valid JSON: ${err.message}`);
  }
  if (doc?.lockfileVersion !== 3) {
    const found = doc?.lockfileVersion ?? "none";
    throw new InputError(`${label} must be lockfileVersion 3 (found ${found})`);
  }
  if (!doc.packages || typeof doc.packages !== "object") {
    throw new InputError(`${label} has no "packages" map`);
  }
  if (doc.dependencies !== undefined) {
    throw new InputError(
      `${label} has a "dependencies" section, which version 3 does not have`,
    );
  }
  return doc;
}

/**
 * Installed packages, as [key, entry]. Skipped: the root (""), workspace
 * entries ("packages/backend") and the links npm makes to them
 * ("node_modules/@x/backend", link: true). Those carry no integrity and a
 * resolved inside the repository, so counting them would fail every
 * workspace repository on the origin and integrity rules.
 */
export function installedEntries(doc) {
  return Object.entries(doc.packages).filter(
    ([key, entry]) => key.includes(NODE_MODULES) && !entry.link,
  );
}

/** "node_modules/a/node_modules/@s/b" -> "@s/b" */
export function nameOf(key) {
  return key.slice(key.lastIndexOf(NODE_MODULES) + NODE_MODULES.length);
}

/**
 * The package an entry installs. npm records `name` only when it differs from
 * the directory, which is what an alias is: "wrap-ansi-cjs" holds wrap-ansi.
 */
export function packageOf(key, entry) {
  return typeof entry.name === "string" && entry.name
    ? entry.name
    : nameOf(key);
}

const NAME = /^(?:@[a-z0-9~_-][a-z0-9._~-]*\/)?[a-z0-9~_-][a-z0-9._~-]*$/i;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?(?:\+[0-9a-z.-]+)?$/i;

/** The one address the npm registry has for a version, or null when either part is malformed. */
export function tarballOf(name, version) {
  if (!NAME.test(name) || typeof version !== "string" || !VERSION.test(version))
    return null;
  return `${REGISTRY}${name}/-/${name.slice(name.indexOf("/") + 1)}-${version}.tgz`;
}

/**
 * The lockfile key `name` resolves to from the package at `fromKey`, the way
 * Node looks it up: its own node_modules first, then each one further up, to
 * the root. Null when the lockfile has no such package.
 */
export function resolveFrom(packages, fromKey, name) {
  let dir = fromKey;
  for (;;) {
    const key = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[key]) return key;
    if (!dir) return null;
    const i = dir.lastIndexOf("/node_modules/");
    if (i >= 0) dir = dir.slice(0, i);
    else if (dir.startsWith("node_modules/")) dir = "";
    else dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
  }
}

/**
 * Whether a package is inside the tarball of another one, by npm's own rule
 * (getBundler in @npmcli/arborist): the package around it lists it in
 * bundleDependencies, or is bundled itself, or a bundled neighbour needs it.
 */
function insideBundle(packages, key, seen = new Set()) {
  const at = key.lastIndexOf(`/${NODE_MODULES}`);
  if (at < 0 || seen.has(key)) return false;
  seen.add(key);
  const parent = key.slice(0, at);
  if (insideBundle(packages, parent, seen)) return true;
  const name = nameOf(key);
  const listed = packages[parent]?.bundleDependencies;
  if (Array.isArray(listed) && listed.includes(name)) return true;
  if (!Array.isArray(listed)) return false;
  return Object.entries(packages).some(
    ([from, entry]) =>
      from.startsWith(`${parent}/${NODE_MODULES}`) &&
      [
        entry.dependencies,
        entry.optionalDependencies,
        entry.peerDependencies,
      ].some((deps) => deps && Object.hasOwn(deps, name)) &&
      resolveFrom(packages, from, name) === key &&
      insideBundle(packages, from, seen),
  );
}

/**
 * A bundled package: npm records it without an address and a hash, because the
 * tarball around it has both. With an address of its own it is a normal package,
 * whatever `inBundle` says.
 */
export function isBundled(doc, key) {
  const entry = doc.packages[key];
  return (
    entry.inBundle === true &&
    entry.resolved === undefined &&
    entry.integrity === undefined &&
    insideBundle(doc.packages, key)
  );
}

/** SPDX text, the legacy { type } object, or null when none is recorded. */
export function licenceOf(entry) {
  const l = entry.license;
  if (typeof l === "string" && l.trim()) return l.trim();
  if (l && typeof l === "object" && typeof l.type === "string") return l.type;
  return null;
}

/** Semver order without a dependency; build metadata ignored. */
export function compareVersions(a, b) {
  const split = (v) => {
    const core = String(v).split("+")[0];
    const i = core.indexOf("-");
    return i < 0 ? [core, ""] : [core.slice(0, i), core.slice(i + 1)];
  };
  const [coreA, preA] = split(a);
  const [coreB, preB] = split(b);
  const na = coreA.split(".").map(Number);
  const nb = coreB.split(".").map(Number);
  for (let i = 0; i < Math.max(na.length, nb.length); i += 1) {
    const d = (na[i] ?? 0) - (nb[i] ?? 0);
    if (Number.isNaN(d)) return String(a).localeCompare(String(b));
    if (d !== 0) return Math.sign(d);
  }
  if (preA === preB) return 0;
  if (!preA) return 1;
  if (!preB) return -1;
  return Math.sign(preA.localeCompare(preB, undefined, { numeric: true }));
}

/**
 * One record per package name across every path it is installed at, so a
 * hoisting move is not a change. dev only when every install is dev;
 * optional only for runtime names whose every install is optional.
 */
export function collectPackages(doc) {
  const acc = new Map();
  for (const [key, entry] of installedEntries(doc)) {
    const name = packageOf(key, entry);
    const rec = acc.get(name) ?? {
      versions: new Set(),
      paths: {},
      dev: true,
      optional: true,
      licences: new Set(),
      installScript: false,
    };
    if (entry.version) {
      rec.versions.add(entry.version);
      rec.paths[key] = entry.version;
    }
    rec.dev &&= entry.dev === true;
    rec.optional &&= entry.optional === true;
    rec.licences.add(licenceOf(entry));
    rec.installScript ||= entry.hasInstallScript === true;
    acc.set(name, rec);
  }
  const byText = (x, y) => String(x).localeCompare(String(y));
  const out = new Map();
  for (const [name, rec] of acc) {
    out.set(name, {
      versions: [...rec.versions].sort(compareVersions),
      paths: rec.paths,
      dev: rec.dev,
      optional: !rec.dev && rec.optional,
      licences: [...rec.licences].sort(byText),
      installScript: rec.installScript,
    });
  }
  return out;
}

/** Added, removed and updated names; an update can be a downgrade. */
/** A version's line: its major, or "0.minor" below 1.0.0. */
function line(version) {
  const [major, minor] = String(version).split(/[.+-]/);
  return major === "0" ? `0.${minor}` : major;
}

export function diffPackages(base, head) {
  const added = [];
  const removed = [];
  const updated = [];
  for (const [name, h] of head) {
    const b = base.get(name);
    if (!b) {
      added.push({ name, ...h });
      continue;
    }
    if (b.versions.join() === h.versions.join()) continue;
    // A downgrade is a consumer moving back, judged per version LINE (major;
    // minor for 0.x), because version SETS mislead: replaying #230/#251 showed
    // a lost newer copy (agent-base), every copy on several lines going up
    // (brace-expansion) and npm hoisting an existing older copy to the root
    // (type-fest), and the final review a root re-hoisted onto the other
    // line while every copy went up (#248). Three ways to move back:
    // - a new version below every base version on its own line;
    // - a path now holding a new, lower version, while the line it held is
    //   gone from the tree (or survives only lower);
    // - a single-version package going down (it may have been hoisted).
    const sameLine = (v) => b.versions.filter((x) => line(x) === line(v));
    const lineDown = h.versions.some(
      (v) =>
        !b.versions.includes(v) &&
        sameLine(v).length > 0 &&
        sameLine(v).every((x) => compareVersions(x, v) > 0),
    );
    const samePathDown = Object.entries(h.paths).some(([key, v]) => {
      const was = b.paths[key];
      if (!was || b.versions.includes(v) || compareVersions(v, was) >= 0) {
        return false;
      }
      return !h.versions.some(
        (x) => line(x) === line(was) && compareVersions(x, was) >= 0,
      );
    });
    const singleDown =
      b.versions.length === 1 &&
      h.versions.length === 1 &&
      compareVersions(h.versions[0], b.versions[0]) < 0;
    const downgrade = lineDown || samePathDown || singleDown;
    updated.push({
      name,
      from: b.versions,
      to: h.versions,
      dev: h.dev,
      optional: h.optional,
      downgrade,
    });
  }
  for (const [name, b] of base) {
    if (!head.has(name)) removed.push({ name, ...b });
  }
  const byName = (x, y) => x.name.localeCompare(y.name);
  return {
    added: added.sort(byName),
    removed: removed.sort(byName),
    updated: updated.sort(byName),
  };
}

const segmentsOk = (path) =>
  !path.includes("\\") &&
  path.split("/").every((part) => part && part !== "." && part !== "..");

/**
 * The names a package bundles, sorted, from any spelling npm accepts (its
 * normalize step): bundledDependencies, `true` for every dependency, an object.
 */
export function bundleOf(manifest) {
  const listed = manifest.bundleDependencies ?? manifest.bundledDependencies;
  if (listed === true) return Object.keys(manifest.dependencies ?? {}).sort();
  if (!listed || typeof listed !== "object") return [];
  return (
    Array.isArray(listed) ? listed.map(String) : Object.keys(listed)
  ).sort();
}

/** `a`, `b`, or "nothing". */
export const namesOrNothing = (names) =>
  names.length ? names.map(code).join(", ") : "nothing";

const versionOf = (key, entry) => `${packageOf(key, entry)}@${entry.version}`;

/** name@version -> the "address hash" pairs a lockfile records for it. */
function recorded(doc) {
  const out = new Map();
  for (const [key, entry] of installedEntries(doc)) {
    if (isBundled(doc, key)) continue;
    const id = versionOf(key, entry);
    out.set(
      id,
      (out.get(id) ?? new Set()).add(`${entry.resolved} ${entry.integrity}`),
    );
  }
  return out;
}

/**
 * The rules that fail the check, over the whole head lockfile: a bad entry
 * fails however it arrived.
 *
 * - origin: `resolved` is the npm registry's tarball of exactly the package
 *   and version the entry names. npm installs what `resolved` points at.
 * - integrity: there is a hash.
 * - changed (with a base): a published version never changes, so neither may
 *   its address or hash.
 * - bundle (with a base): nor may the list of what it bundles. npm leaves out
 *   what is on that list, expecting it in the tarball.
 * - link: a link leads to a directory of this project that the lockfile
 *   describes, such as a workspace.
 * - path: no key leads out of its own directory.
 * - shrinkwrap: a package with a lockfile of its own decides itself what npm
 *   installs under it.
 *
 * A bundled package has no address and hash (see isBundled).
 */
export function blockingFindings(doc, baseDoc) {
  const findings = [];
  const before = baseDoc ? recorded(baseDoc) : new Map();
  const bundles = new Map(
    baseDoc
      ? installedEntries(baseDoc).map(([k, e]) => [
          versionOf(k, e),
          bundleOf(e),
        ])
      : [],
  );
  for (const [key, entry] of Object.entries(doc.packages)) {
    if (key === "") continue;
    const add = (rule, detail) => findings.push({ rule, key, detail });
    if (!segmentsOk(key)) add("path", "not a plain path");
    if (entry.link) {
      const to = entry.resolved;
      if (
        typeof to !== "string" ||
        to.includes(NODE_MODULES) ||
        !segmentsOk(to) ||
        !doc.packages[to]
      ) {
        add("link", `leads to ${code(to)}, not to a directory of this project`);
      }
      continue;
    }
    if (!key.includes(NODE_MODULES)) continue;
    if (entry.hasShrinkwrap) add("shrinkwrap", "has a lockfile of its own");
    const id = versionOf(key, entry);
    const bundled = bundles.get(id);
    if (bundled && bundled.join() !== bundleOf(entry).join()) {
      add(
        "bundle",
        `${code(id)} bundled ${namesOrNothing(bundled)} and now ${namesOrNothing(bundleOf(entry))}`,
      );
    }
    if (isBundled(doc, key)) continue;
    const from = entry.resolved;
    if (typeof from !== "string" || !from)
      add("origin", "no resolved origin recorded");
    else if (from !== tarballOf(packageOf(key, entry), entry.version)) {
      add(
        "origin",
        `resolved from ${code(from)}, not the npm registry's tarball of ${code(id)}`,
      );
    }
    if (!entry.integrity) add("integrity", "no integrity hash");
    const was = before.get(id);
    if (was && !was.has(`${from} ${entry.integrity}`)) {
      add(
        "changed",
        `${code(id)} was ${[...was].map(code).join(", ")} and is now ${code(`${from} ${entry.integrity}`)}`,
      );
    }
  }
  return findings;
}

/** Aliases that head has and base does not: a directory that holds a package of another name. */
export function newAliases(baseDoc, headDoc) {
  const aliases = (doc) =>
    installedEntries(doc)
      .map(([key, e]) => ({
        alias: nameOf(key),
        name: packageOf(key, e),
        version: e.version,
      }))
      .filter((a) => a.alias !== a.name);
  const id = (a) => `${a.alias}\u0000${a.name}`;
  const seen = new Set(aliases(baseDoc).map(id));
  return aliases(headDoc).filter((a) => !seen.has(id(a)) && seen.add(id(a)));
}

/** Links to a directory of this project that head has and base does not. */
export function newLinks(baseDoc, headDoc) {
  return Object.entries(headDoc.packages)
    .filter(
      ([key, e]) => e.link && baseDoc.packages[key]?.resolved !== e.resolved,
    )
    .map(([key, e]) => ({ name: nameOf(key), target: e.resolved }));
}

/** SPDX, simply: AND binds tighter than OR; parentheses ignored. */
export function licenceAllowed(expression, allow) {
  if (!expression) return false;
  const terms = expression.replace(/[()]/g, " ").split(/\s+OR\s+/i);
  return terms.some((term) =>
    term.split(/\s+AND\s+/i).every((id) => allow.has(id.trim())),
  );
}

/**
 * Review prompts, never blocking: licence changes, new packages whose
 * licence the allow-list does not allow, install scripts that are new, and
 * downgrades. Licence and script findings consider only what changed, so
 * the accepted tree does not repeat in every report.
 */
export function reviewFindings(base, head, diff, allow) {
  const byName = (x, y) => x.name.localeCompare(y.name);
  const licenceChanges = [];
  const installScripts = [];
  for (const [name, h] of head) {
    const b = base.get(name);
    // A change is a licence the name did not have before. Losing one, when
    // a copy under it is removed, needs no review (minipass in #251).
    if (b && h.licences.some((l) => !b.licences.includes(l))) {
      licenceChanges.push({ name, from: b.licences, to: h.licences });
    }
    if (h.installScript && !b?.installScript) {
      installScripts.push({
        name,
        versions: h.versions,
        dev: h.dev,
        isNew: !b,
      });
    }
  }
  const licenceNotAllowed = diff.added
    .filter((p) => !p.licences.every((l) => licenceAllowed(l, allow)))
    .map((p) => ({ name: p.name, licences: p.licences, dev: p.dev }));
  return {
    licenceChanges: licenceChanges.sort(byName),
    licenceNotAllowed: licenceNotAllowed.sort(byName),
    installScripts: installScripts.sort(byName),
    downgrades: diff.updated.filter((u) => u.downgrade),
  };
}

const DIRECT_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

/** The project itself ("") and its workspaces: what has a package.json in this repository. */
const localEntries = (doc) =>
  Object.entries(doc.packages).filter(
    ([key, entry]) => !key.includes(NODE_MODULES) && !entry.link,
  );

const manifestPath = (key) =>
  key === "" ? "package.json" : `${key}/package.json`;

/**
 * The dependency fields as npm writes them to the lockfile: no empty ones, and
 * a name in optionalDependencies is no longer in dependencies.
 */
function dependencyFields(manifest, label) {
  const out = {};
  for (const field of DIRECT_FIELDS) {
    const deps = manifest[field] ?? {};
    if (typeof deps !== "object" || Array.isArray(deps)) {
      throw new InputError(`${label}: "${field}" must be an object`);
    }
    out[field] = { ...deps };
  }
  for (const name of Object.keys(out.optionalDependencies))
    delete out.dependencies[name];
  return out;
}

/** The package.json of the project at `path` and those of its workspaces, by lockfile key. */
export function readManifests(doc, path, read) {
  const manifests = new Map();
  for (const [key] of localEntries(doc)) {
    const file = key === "" ? path : join(dirname(path), manifestPath(key));
    const text = read(file, "package.json");
    let manifest;
    try {
      manifest = JSON.parse(text);
    } catch (err) {
      throw new InputError(`${file} is not valid JSON: ${err.message}`);
    }
    if (!manifest || typeof manifest !== "object")
      throw new InputError(`${file} is not an object`);
    manifests.set(key, manifest);
  }
  if (!manifests.has(""))
    throw new InputError("the lockfile has no entry for the project itself");
  return manifests;
}

/** Differences between the dependencies of a package.json and the lockfile's copy of them. */
export function manifestFindings(doc, manifests) {
  const findings = [];
  const show = (deps, name) =>
    Object.hasOwn(deps, name) ? code(deps[name]) : "missing";
  for (const [key, manifest] of manifests) {
    const file = manifestPath(key);
    const here = dependencyFields(manifest, file);
    const locked = dependencyFields(
      doc.packages[key],
      `the lock file's copy of ${file}`,
    );
    for (const field of DIRECT_FIELDS) {
      const names = new Set([
        ...Object.keys(here[field]),
        ...Object.keys(locked[field]),
      ]);
      for (const name of [...names].sort()) {
        const [a, b] = [show(here[field], name), show(locked[field], name)];
        if (a === b) continue;
        findings.push({
          rule: "manifest",
          key: file,
          detail: `${field}: ${code(name)} is ${a} here and ${b} in the lock file`,
        });
      }
    }
  }
  return findings;
}

/** The lockfile with the dependencies of every package.json in place of its own copy. */
export function withManifests(doc, manifests) {
  const packages = { ...doc.packages };
  for (const [key, manifest] of manifests) {
    packages[key] = {
      ...packages[key],
      ...dependencyFields(manifest, manifestPath(key)),
    };
  }
  return { ...doc, packages };
}

/**
 * Every direct dependency the lockfile records, as name → [{manifest,
 * field}]. The lockfile keeps its own copy of each package.json: "" for the
 * root and one entry per workspace path. Of a head lockfile, pass
 * withManifests(): package.json decides what is direct. Workspace packages
 * depending on each other are not dependencies in this sense and are left out.
 * `name` is the package that is installed; `alias` is the declared name when
 * that is another one.
 */
export function directDependencies(doc) {
  const manifests = localEntries(doc);
  const local = new Set(manifests.map(([, entry]) => entry.name));
  const direct = new Map();
  for (const [key, entry] of manifests) {
    for (const field of DIRECT_FIELDS) {
      for (const [declared, spec] of Object.entries(entry[field] ?? {})) {
        const at = resolveFrom(doc.packages, key, declared);
        const locked = at && !doc.packages[at].link ? doc.packages[at] : null;
        if (local.has(declared) && !locked) continue;
        const name = locked
          ? packageOf(at, locked)
          : (/^npm:(@?[^@]+)/.exec(spec)?.[1] ?? declared);
        const where = { manifest: key === "" ? "(root)" : key, field };
        if (name !== declared) where.alias = declared;
        direct.set(name, [...(direct.get(name) ?? []), where]);
      }
    }
  }
  return direct;
}

/**
 * Direct dependencies that are new to a manifest: a package declared in a
 * manifest of head that the same manifest did not declare in base, under any
 * field (ICTU recommendation 1; #250). Moving a package between fields of one
 * manifest is not adding it. A package already direct in another manifest
 * still counts when it spreads to a new one: a new manifest changes where it
 * runs (@axe-core/playwright reached packages/frontend that way, #413).
 */
export function newDirectDependencies(baseDoc, headDoc) {
  const key = (name, manifest) => `${name}\u0000${manifest}`;
  const base = new Set();
  for (const [name, places] of directDependencies(baseDoc)) {
    for (const { manifest } of places) base.add(key(name, manifest));
  }
  const added = [];
  for (const [name, places] of directDependencies(headDoc)) {
    const seen = new Set();
    for (const place of places) {
      const k = key(name, place.manifest);
      if (base.has(k) || seen.has(k)) continue;
      seen.add(k);
      added.push({ name, ...place });
    }
  }
  return added.sort(
    (x, y) =>
      x.name.localeCompare(y.name) || x.manifest.localeCompare(y.manifest),
  );
}

/** lockfile-review.json: { "allowLicenses": [SPDX ids], "minReleaseAgeDays": n }. */
export function parseConfig(text, label) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw new InputError(`${label} is not valid JSON: ${err.message}`);
  }
  const list = doc?.allowLicenses;
  if (!Array.isArray(list) || !list.every((l) => typeof l === "string")) {
    throw new InputError(
      `${label} needs "allowLicenses": an array of SPDX ids`,
    );
  }
  const days = doc.minReleaseAgeDays;
  if (!Number.isInteger(days) || days < 0) {
    throw new InputError(
      `${label} needs "minReleaseAgeDays": an integer of 0 or more`,
    );
  }
  return { allow: new Set(list), minReleaseAgeDays: days };
}

export const MARKER = "<!-- lockfile-review -->";
export const CRITERIA_URL =
  "https://github.com/open-regels/linked-data-explorer/blob/acc/docs/dependency-criteria.md";
export const COMMENT_LIMIT = 65536;

// Names, versions, licences and origins come from registry metadata. A
// backtick or line break in one would close its code span and let a package
// write its own lines into the bot's comment — "✓ approved" included — so
// both are neutralised (#248 final review).
export const code = (s) =>
  `\`${String(s)
    .replace(/[\r\n]+/g, " ")
    .replace(/`/g, "'")}\``;
const versions = (v) => (v.length ? v.map(code).join(", ") : "—");
const licences = (l) =>
  l.map((x) => (x === null ? "_none recorded_" : code(x))).join(", ");
const kind = (p) =>
  p.dev ? "dev" : p.optional ? "runtime (optional)" : "runtime";
const runtimeFirst = (x, y) =>
  Number(x.dev) - Number(y.dev) || x.name.localeCompare(y.name);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function details(summary, lines) {
  if (!lines.length) return [];
  return [
    "<details>",
    `<summary>${summary}</summary>`,
    "",
    ...lines,
    "",
    "</details>",
    "",
  ];
}

function list(title, lines) {
  return lines.length ? [`#### ${title}`, "", ...lines, ""] : [];
}

/** The Markdown report: verdict, blocking findings, prompts, then changes. */
export function renderReport({
  blocking,
  diff,
  review,
  newDirect = [],
  aliases = [],
  links = [],
}) {
  const runtime = (items) => items.filter((p) => !p.dev).length;
  const verdict = blocking.length
    ? `**✗ ${plural(blocking.length, "blocking finding")}** — the check fails.`
    : "**✓ No blocking findings.**";
  const counts = [
    `${diff.added.length} added (${runtime(diff.added)} runtime)`,
    `${diff.removed.length} removed (${runtime(diff.removed)} runtime)`,
    `${diff.updated.length} updated (${runtime(diff.updated)} runtime)`,
    `${review.downgrades.length} downgraded`,
  ].join(" · ");
  return [
    MARKER,
    "### Lockfile review",
    "",
    verdict,
    "",
    `${counts}.`,
    "",
    ...list(
      "Blocking",
      blocking.map((b) => `- **${b.rule}** ${code(b.key)}: ${b.detail}`),
    ),
    ...(newDirect.length
      ? [
          "#### New direct dependencies",
          "",
          "Each needs an entry in `dependency-register.json`, checked by the " +
            `dependency gate (its own section of this report) against the [dependency criteria](${CRITERIA_URL}) ` +
            "(ICTU recommendation 1).",
          "",
          ...newDirect.map(
            (d) =>
              `- ${code(d.name)} in ${code(d.manifest)} (${d.field})` +
              (d.alias ? `, installed as ${code(d.alias)}` : ""),
          ),
          "",
        ]
      : []),
    ...list(
      "New aliases",
      aliases.map(
        (a) => `- ${code(a.alias)} is ${code(a.name)} ${code(a.version)}`,
      ),
    ),
    ...list(
      "New links to a directory of this project",
      links.map((l) => `- ${code(l.name)} → ${code(l.target)}`),
    ),
    ...list(
      "Downgrades",
      review.downgrades.map(
        (u) =>
          `- ${code(u.name)} ${versions(u.from)} → ${versions(u.to)} — ${kind(u)}`,
      ),
    ),
    ...list(
      "Licence changes",
      review.licenceChanges.map(
        (c) => `- ${code(c.name)} ${licences(c.from)} → ${licences(c.to)}`,
      ),
    ),
    ...list(
      "New packages with a licence not on the allow-list",
      review.licenceNotAllowed.map(
        (p) => `- ${code(p.name)} ${licences(p.licences)} — ${kind(p)}`,
      ),
    ),
    ...list(
      "New install scripts",
      review.installScripts.map(
        (p) =>
          `- ${code(p.name)} ${versions(p.versions)} — ${kind(p)}, ` +
          (p.isNew ? "new package" : "script newly added"),
      ),
    ),
    ...details(
      `Added (${diff.added.length})`,
      [...diff.added]
        .sort(runtimeFirst)
        .map(
          (p) =>
            `- ${code(p.name)} ${versions(p.versions)} — ${kind(p)} — ` +
            licences(p.licences),
        ),
    ),
    ...details(
      `Removed (${diff.removed.length})`,
      [...diff.removed]
        .sort(runtimeFirst)
        .map((p) => `- ${code(p.name)} ${versions(p.versions)} — ${kind(p)}`),
    ),
    ...details(
      `Updated (${diff.updated.length})`,
      [...diff.updated]
        .sort(runtimeFirst)
        .map(
          (u) =>
            `- ${code(u.name)} ${versions(u.from)} → ${versions(u.to)} — ` +
            kind(u) +
            (u.downgrade ? " — **downgrade**" : ""),
        ),
    ),
  ].join("\n");
}

/** Fits a GitHub comment; the job summary keeps the whole report. */
export function truncateForComment(report) {
  if (report.length <= COMMENT_LIMIT) return report;
  const note =
    "\n\n_Cut to fit a GitHub comment. The full report is in " +
    "the `lockfile-review` job summary._\n";
  // The cut nearly always lands in the last, longest <details>; left open, it
  // would fold the note away with the list it explains. Close it first.
  const close = "\n</details>\n";
  const room = report.slice(0, COMMENT_LIMIT - note.length - close.length);
  const cut = room.slice(0, room.lastIndexOf("\n"));
  const open =
    (cut.match(/<details>/g) ?? []).length -
    (cut.match(/<\/details>/g) ?? []).length;
  return cut + (open > 0 ? close : "") + note;
}

/** One ::error line per blocking finding, escaped as Actions requires. */
export function annotations(blocking) {
  const escape = (s) =>
    s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  return blocking.map(
    (b) =>
      `::error title=lockfile-review ${b.rule}::${escape(`${b.key}: ${b.detail}`)}`,
  );
}

/** The value after a --flag, or undefined. */
function optionOf(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/**
 * What the comment says when the review could not run. Without it an exit 2
 * left no report, and the comment from an earlier push — "✓ No blocking
 * findings" — stayed beside a red check (#248 final review).
 */
export function renderFailure(message) {
  return [
    MARKER,
    "### Lockfile review",
    "",
    "**✗ The lockfile review could not run** — the check fails.",
    "",
    code(message),
    "",
  ].join("\n");
}

function main(argv) {
  const args = argv.slice(2);
  const option = (name) => optionOf(args, name);
  const positional = args.filter(
    (a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")),
  );
  if (positional.length !== 2) {
    throw new InputError(
      "usage: lockfile-diff.mjs <base-lockfile> <head-lockfile> " +
        "--manifest package.json [--config file] [--out file] [--comment file]",
    );
  }
  const read = (path, label) => {
    try {
      return readFileSync(path, "utf8");
    } catch (err) {
      throw new InputError(`cannot read ${label} ${path}: ${err.code}`);
    }
  };
  const manifestFile = option("--manifest");
  if (!manifestFile)
    throw new InputError("--manifest is needed: the package.json of head");
  const configPath = option("--config") ?? "lockfile-review.json";
  const config = parseConfig(read(configPath, "config"), configPath);
  const [basePath, headPath] = positional;
  const baseDoc = parseLockfile(read(basePath, "base lockfile"), basePath);
  const headDoc = parseLockfile(read(headPath, "head lockfile"), headPath);
  const base = collectPackages(baseDoc);
  const head = collectPackages(headDoc);
  const diff = diffPackages(base, head);
  const review = reviewFindings(base, head, diff, config.allow);
  const manifests = readManifests(headDoc, manifestFile, read);
  const blocking = [
    ...manifestFindings(headDoc, manifests),
    ...blockingFindings(headDoc, baseDoc),
  ];
  const newDirect = newDirectDependencies(
    baseDoc,
    withManifests(headDoc, manifests),
  );
  const aliases = newAliases(baseDoc, headDoc);
  const links = newLinks(baseDoc, headDoc);
  const report = renderReport({
    blocking,
    diff,
    review,
    newDirect,
    aliases,
    links,
  });
  const out = option("--out");
  if (out) writeFileSync(out, report);
  else process.stdout.write(`${report}\n`);
  const comment = option("--comment");
  if (comment) writeFileSync(comment, truncateForComment(report));
  if (process.env.GITHUB_ACTIONS === "true") {
    for (const annotation of annotations(blocking)) console.log(annotation);
  }
  return blocking.length ? 1 : 0;
}

const invoked =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  try {
    process.exitCode = main(process.argv);
  } catch (err) {
    // Anything unexpected is exit 2 as well: a crash must not read as clean.
    const message = err instanceof InputError ? err.message : String(err);
    console.error(
      `lockfile-diff: ${err instanceof InputError ? err.message : err.stack}`,
    );
    // Still write the report files, so the comment says why.
    const args = process.argv.slice(2);
    for (const file of [optionOf(args, "--out"), optionOf(args, "--comment")]) {
      if (file) writeFileSync(file, renderFailure(message));
    }
    process.exitCode = 2;
  }
}
