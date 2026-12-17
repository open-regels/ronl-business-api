// Runtime configuration: one generator for `config.js`.
//
// This file is shared byte for byte with linked-data-explorer. Keep it free of
// anything app-specific or organisation-specific: which settings an app has,
// their types and defaults, and the name of the global all come from the app's
// descriptor, `runtime-config.json` next to its Vite config (see
// docs/superpowers/specs/2026-12-15-runtime-config-descriptor-design.md). The
// point of sharing it is one generator for every place a config.js comes from,
// so they cannot drift: the dev server, the build, and the container entrypoint
// all produce the same file from the same rules.
//
// `config.js` is a classic script that sets a frozen `window.<global>`, so one
// build can serve any environment. Values come from environment variables
// (optionally prefixed, as Vite's `VITE_` paths are) and are validated here by
// their type: a `url` must be http(s) with no credentials, query or fragment,
// and loses a trailing slash; a `name` is letters, digits, `.`, `_` and `-`.
// Values are trimmed (a .env saved on Windows ends in CR); an empty value counts
// as missing and takes the setting's default, if it has one. Every refusal
// names the variable and never echoes the value.
//
// Node built-ins only.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export class RuntimeConfigError extends Error {
  constructor(problems) {
    super(`Invalid runtime configuration:\n  ${problems.join('\n  ')}`);
    this.name = 'RuntimeConfigError';
    this.problems = problems;
  }
}

export class DescriptorError extends Error {
  constructor(problems) {
    super(`Invalid app descriptor:\n  ${problems.join('\n  ')}`);
    this.name = 'DescriptorError';
    this.problems = problems;
  }
}

// ── types ───────────────────────────────────────────────────────────────────
// Each type returns the cleaned value, or a string starting with `!` that
// describes the refusal without repeating the value.
const TYPES = {
  url(value) {
    let url;
    try {
      url = new URL(value);
    } catch {
      return '!is not a valid URL';
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return '!must be an http or https URL';
    }
    if (url.username || url.password) return '!must not contain a username or password';
    if (value.includes('?') || value.includes('#'))
      return '!must not contain a query or a fragment';
    return value.endsWith('/') ? value.slice(0, -1) : value;
  },
  name(value) {
    if (value.length > 255) return '!must be at most 255 characters';
    if (!/^[A-Za-z0-9._-]+$/.test(value)) {
      return '!must contain only letters, digits, ".", "_" and "-"';
    }
    return value;
  },
};

// ── the descriptor ──────────────────────────────────────────────────────────
const GLOBAL_PATTERN = /^__[A-Z]+_CONFIG__$/;
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DESCRIPTOR_FIELDS = new Set(['global', 'settings']);
const SETTING_FIELDS = new Set(['key', 'variable', 'type', 'default']);

/**
 * Checks a parsed descriptor and returns a frozen copy, or throws a
 * DescriptorError naming `source` and every problem.
 */
export function validateDescriptor(raw, source = 'descriptor') {
  const problems = [];
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(raw)) throw new DescriptorError([`${source}: must be a JSON object`]);
  // Unknown fields are refused, so a misspelt "default" cannot silently make a
  // setting required.
  for (const field of Object.keys(raw)) {
    if (!DESCRIPTOR_FIELDS.has(field)) problems.push(`${source}: unknown field "${field}"`);
  }

  if (typeof raw.global !== 'string' || !GLOBAL_PATTERN.test(raw.global)) {
    problems.push(`${source}: "global" must match ${GLOBAL_PATTERN}`);
  }
  const settings = [];
  if (!Array.isArray(raw.settings) || raw.settings.length === 0) {
    problems.push(`${source}: "settings" must be a non-empty array`);
  } else {
    const keys = new Set();
    const variables = new Set();
    raw.settings.forEach((s, i) => {
      const at = `${source}: settings[${i}]`;
      if (!isObject(s)) {
        problems.push(`${at} must be an object`);
        return;
      }
      const named = typeof s.key === 'string' && s.key !== '' ? ` (${s.key})` : '';
      for (const field of Object.keys(s)) {
        if (!SETTING_FIELDS.has(field)) problems.push(`${at}${named}: unknown field "${field}"`);
      }
      if (typeof s.key !== 'string' || s.key === '') {
        problems.push(`${at} has no "key"`);
      } else if (!IDENTIFIER.test(s.key)) {
        problems.push(`${at}: "key" ${s.key} is not a JavaScript identifier`);
      } else if (keys.has(s.key)) {
        problems.push(`${at}: "key" ${s.key} occurs twice`);
      } else {
        keys.add(s.key);
      }
      if (typeof s.variable !== 'string' || s.variable === '') {
        problems.push(`${at} has no "variable"`);
      } else if (!VARIABLE.test(s.variable)) {
        problems.push(`${at}: "variable" ${s.variable} is not an environment variable name`);
      } else if (variables.has(s.variable)) {
        problems.push(`${at}: "variable" ${s.variable} occurs twice`);
      } else {
        variables.add(s.variable);
      }
      const check = Object.hasOwn(TYPES, s.type) ? TYPES[s.type] : null;
      if (!check) {
        problems.push(`${at}: "type" must be one of ${Object.keys(TYPES).join(', ')}`);
      }
      const setting = { key: s.key, variable: s.variable, type: s.type };
      if (s.default !== undefined) {
        // A default is held to the same rules as a value from the environment,
        // except that it is not trimmed: it is written once, by hand, here.
        if (typeof s.default !== 'string' || s.default === '') {
          problems.push(`${at}: "default" must be a non-empty string`);
        } else if (check) {
          const cleaned = check(s.default);
          if (cleaned.startsWith('!')) problems.push(`${at}: "default" ${cleaned.slice(1)}`);
          else setting.default = cleaned;
        }
      }
      settings.push(Object.freeze(setting));
    });
  }
  if (problems.length) throw new DescriptorError(problems);
  return Object.freeze({ global: raw.global, settings: Object.freeze(settings) });
}

/** Reads and checks a descriptor file. Throws a DescriptorError naming the file. */
export function loadDescriptor(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new DescriptorError([`${path}: cannot be read (${e.code ?? e.message})`]);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new DescriptorError([`${path}: is not valid JSON`]);
  }
  return validateDescriptor(raw, path);
}

// ── config.js ───────────────────────────────────────────────────────────────
export function configFromEnv(env, descriptor, { prefix = '' } = {}) {
  const config = {};
  const problems = [];
  for (const setting of descriptor.settings) {
    const variable = `${prefix}${setting.variable}`;
    const raw = typeof env[variable] === 'string' ? env[variable].trim() : '';
    if (raw === '') {
      if (setting.default === undefined) problems.push(`${variable} is required but not set`);
      else config[setting.key] = setting.default;
      continue;
    }
    const cleaned = TYPES[setting.type](raw);
    if (cleaned.startsWith('!')) problems.push(`${variable} ${cleaned.slice(1)}`);
    else config[setting.key] = cleaned;
  }
  if (problems.length) throw new RuntimeConfigError(problems);
  return config;
}

export function renderConfig(config, descriptor) {
  if (!GLOBAL_PATTERN.test(descriptor.global)) {
    throw new Error(`Invalid global name: ${descriptor.global}`);
  }
  // `<` is escaped so "</script>" cannot occur if the file is ever inlined.
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  return `window.${descriptor.global} = Object.freeze(${json});\n`;
}

/** Evaluates a config.js in an empty context. Null if absent or not valid. */
export function readConfigFile(path, descriptor) {
  try {
    const context = { window: {} };
    vm.runInNewContext(readFileSync(path, 'utf8'), context, { timeout: 1000 });
    return context.window[descriptor.global] ?? null;
  } catch {
    return null;
  }
}

function* filesUnder(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* filesUnder(path);
    else yield path;
  }
}

/**
 * Problems with a built dist/, or an empty array. `expect` maps setting keys to
 * the values config.js must hold; `forbidden` are strings no asset may contain.
 */
export function checkDist(distDir, descriptor, { expect = {}, forbidden = [] } = {}) {
  const problems = [];
  const keys = new Set(descriptor.settings.map((s) => s.key));
  const config = readConfigFile(join(distDir, 'config.js'), descriptor);
  // A gate that compares nothing passes everything.
  if (Object.keys(expect).length === 0) problems.push('nothing is expected of config.js');
  if (!config) {
    problems.push(`config.js is missing or unreadable in ${distDir}`);
  } else {
    for (const [key, value] of Object.entries(expect)) {
      if (!keys.has(key)) problems.push(`${key} is not a setting in the descriptor`);
      else if (config[key] !== value) problems.push(`${key} is ${config[key]}, expected ${value}`);
    }
  }
  // A dist that cannot be scanned must not pass the forbidden-string gate.
  try {
    for (const file of filesUnder(join(distDir, 'assets'))) {
      const text = readFileSync(file, 'utf8');
      for (const needle of forbidden) {
        if (needle && text.includes(needle)) problems.push(`${file} contains ${needle}`);
      }
    }
  } catch (e) {
    problems.push(
      e.code === 'ENOENT'
        ? `assets/ not found in ${distDir}`
        : `assets/ could not be scanned: ${e.message}`
    );
  }
  return problems;
}

// ── Vite plugin ─────────────────────────────────────────────────────────────
/**
 * Serves `/config.js` in dev and emits it into the build. It reads Vite's
 * resolved `config.env` (never the .env files itself), so Vite's precedence
 * holds: `.env.[mode].local` and `process.env` win as they do for the app.
 * Nothing is computed in `configResolved`: Vitest's `test` mode has no
 * settings, and the plugin must not throw there. The descriptor is checked
 * here, once, so a bad one fails when the config loads.
 */
export function runtimeConfigPlugin({ descriptor }) {
  const checked = validateDescriptor(descriptor);
  let env = {};
  const render = () => renderConfig(configFromEnv(env, checked, { prefix: 'VITE_' }), checked);
  return {
    name: 'runtime-config',
    configResolved(resolved) {
      env = resolved.env ?? {};
    },
    // Injected here, not written in index.html: Vite warns about a classic
    // script it cannot bundle. Head-prepend puts it before the module script.
    transformIndexHtml: {
      order: 'post',
      handler() {
        return [{ tag: 'script', attrs: { src: '/config.js' }, injectTo: 'head-prepend' }];
      },
    },
    configureServer(server) {
      server.middlewares.use('/config.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        try {
          res.statusCode = 200;
          res.end(render());
        } catch (e) {
          if (!(e instanceof RuntimeConfigError)) throw e;
          // A classic script that answers 500 is never executed, so its
          // console.error would never show. Answer 200: the global stays unset,
          // so the page shows its not-configured message, the browser console
          // says why, and so does the Vite terminal.
          for (const problem of e.problems) {
            server.config.logger.error(`[runtime-config] ${problem}`);
          }
          res.statusCode = 200;
          res.end(`console.error(${JSON.stringify(e.message).replace(/</g, '\\u003c')});\n`);
        }
      });
    },
    generateBundle() {
      let source;
      try {
        source = render();
      } catch (e) {
        if (e instanceof RuntimeConfigError) this.error(e.message);
        throw e;
      }
      this.emitFile({ type: 'asset', fileName: 'config.js', source });
    },
  };
}

// ── command line ────────────────────────────────────────────────────────────
const USAGE = [
  'usage: --write <path> --app <runtime-config.json>',
  '       --check-dist <dir> --app <runtime-config.json> --expect key=value [--expect key=value ...] [--forbid a,b]',
];

/** Flags with their values; `--expect` may repeat. A flag without a value is absent. */
export function parseArgs(argv) {
  const args = { expect: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i].replace(/^--/, '');
    const next = argv[i + 1];
    const value = next !== undefined && !next.startsWith('--') ? next : undefined;
    if (value !== undefined) i += 1;
    if (flag === 'expect') {
      if (value !== undefined) args.expect.push(value);
    } else {
      args[flag] = value;
    }
  }
  return args;
}

/**
 * `key=value` pairs to an object without a prototype, or throws listing the
 * problems. Keys are named in a refusal, values never are.
 */
export function parseExpect(pairs) {
  // No prototype: `__proto__=x` must become a key that checkDist reports, not
  // vanish into the prototype and leave nothing to compare.
  const expect = Object.create(null);
  const problems = [];
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    const key = pair.slice(0, at);
    if (at <= 0) problems.push('each --expect must be key=value');
    else if (!IDENTIFIER.test(key)) problems.push(`--expect ${key} is not a JavaScript identifier`);
    else if (Object.hasOwn(expect, key)) problems.push(`--expect ${key} occurs twice`);
    else expect[key] = pair.slice(at + 1);
  }
  if (problems.length === 0 && Object.keys(expect).length === 0) {
    problems.push('at least one --expect key=value is required');
  }
  if (problems.length) throw new RuntimeConfigError(problems);
  return expect;
}

function fail(problems) {
  for (const p of problems) console.error(p);
  process.exit(1);
}

function requireArgs(args, names) {
  const absent = names.filter((n) => !args[n]);
  if (absent.length) fail([`missing ${absent.map((n) => `--${n}`).join(', ')}`, ...USAGE]);
}

/** Runs `fn`; a refusal ends the process with its problems, never a stack trace. */
function orFail(fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RuntimeConfigError || e instanceof DescriptorError) fail(e.problems);
    throw e;
  }
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.write) {
    requireArgs(args, ['app']);
    const descriptor = orFail(() => loadDescriptor(args.app));
    const config = orFail(() => configFromEnv(process.env, descriptor));
    writeFileSync(args.write, renderConfig(config, descriptor));
    console.log(`Wrote ${args.write}`);
  } else if (args['check-dist']) {
    requireArgs(args, ['app']);
    const expect = orFail(() => parseExpect(args.expect));
    const descriptor = orFail(() => loadDescriptor(args.app));
    const problems = checkDist(args['check-dist'], descriptor, {
      expect,
      forbidden: (args.forbid ?? '').split(',').filter(Boolean),
    });
    if (problems.length) fail(problems);
    console.log(`${args['check-dist']} is consistent`);
  } else {
    fail(USAGE);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
