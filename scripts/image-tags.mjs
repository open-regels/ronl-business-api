// Tags and version label for a container image, from the branch that built it.
// Shared byte copy: the Linked Data Explorer and ttl-editor hold the same file,
// guarded by image-tags.fingerprint.json. Node standard library only.
//
//   node scripts/image-tags.mjs --image <name> --sha <sha> --ref <ref> \
//        --version <v> --version-tag-exists <true|false>
//
// Prints a block ready to append to $GITHUB_OUTPUT:
//   tags<<TAGS_END, one tag per line, TAGS_END, version-label=<label>
// Exit 1 on invalid input.
import { fileURLToPath } from "node:url";

const VERSION = /^\d{4}\.\d{2}\.\d+$/;

/**
 * @param {{image: string, sha: string, ref: string, version: string, versionTagExists: boolean}} input
 * @returns {{tags: string[], versionLabel: string}}
 */
export function resolveImageTags({ image, sha, ref, version, versionTagExists }) {
  if (!image) throw new Error("image is required");
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) {
    throw new Error(`sha must be the full 40-character lowercase commit sha, got ${sha}`);
  }
  if (!VERSION.test(version ?? "")) {
    throw new Error(`version must look like 2026.12.2, got ${version}`);
  }
  const tags = [`${image}:sha-${sha}`];
  if (ref === "refs/heads/acc") {
    tags.push(`${image}:acc`);
    return { tags, versionLabel: `${version}-acc.${sha.slice(0, 7)}` };
  }
  if (ref === "refs/heads/main") {
    tags.push(`${image}:stable`);
    // A published version tag is never moved.
    if (!versionTagExists) tags.push(`${image}:${version}`);
    return { tags, versionLabel: version };
  }
  throw new Error(`ref must be refs/heads/acc or refs/heads/main, got ${ref}`);
}

const FLAGS = ["image", "sha", "ref", "version", "version-tag-exists"];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    if (!flag.startsWith("--") || argv[i + 1] === undefined) {
      throw new Error(`expected --flag value pairs, got ${flag}`);
    }
    const name = flag.slice(2);
    if (!FLAGS.includes(name)) throw new Error(`unknown flag ${flag}`);
    if (Object.hasOwn(args, name)) throw new Error(`repeated flag ${flag}`);
    args[name] = argv[i + 1];
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  for (const name of FLAGS) {
    if (args[name] === undefined) throw new Error(`missing --${name}`);
  }
  if (!["true", "false"].includes(args["version-tag-exists"])) {
    throw new Error(
      `--version-tag-exists must be true or false, got ${args["version-tag-exists"]}`,
    );
  }
  const { tags, versionLabel } = resolveImageTags({
    image: args.image,
    sha: args.sha,
    ref: args.ref,
    version: args.version,
    versionTagExists: args["version-tag-exists"] === "true",
  });
  process.stdout.write(
    `tags<<TAGS_END\n${tags.join("\n")}\nTAGS_END\nversion-label=${versionLabel}\n`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
