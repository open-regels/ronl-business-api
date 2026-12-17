// Static server for the frontend container images.
//
// ttl-editor owns this file; linked-data-explorer holds a byte copy under
// packages/frontend/scripts/, guarded by serve.fingerprint.json (see the end of
// serve.test.mjs). Keep it free of anything app-specific: the app comes from its
// runtime-config descriptor and its extra response headers from a module named
// on the command line.
//
// At start-up it writes `<root>/config.js` through runtime-config.mjs, from the
// environment (no prefix: the container reads BACKEND_URL, not VITE_BACKEND_URL),
// and then serves the built app. A path with no file extension and no file
// answers index.html, so client-side routes survive a reload; a path with an
// extension and no file answers 404. Only GET and HEAD are served.
//
// Usage: node serve.mjs --root <dir> --app <runtime-config.json>
//                       [--headers <module.mjs>] [--port <n>]
//
// Node built-ins only.
import { createServer, validateHeaderName, validateHeaderValue } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  RuntimeConfigError,
  configFromEnv,
  loadDescriptor,
  renderConfig,
} from './runtime-config.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const NOT_FOUND = { status: 404, file: null };

/**
 * Maps a request target to a file under `root`. The path is decoded once and a
 * backslash counts as a separator; anything that resolves outside `root` is 404.
 */
export function resolvePath(root, urlPath) {
  const rootDir = resolve(root);
  const pathname = String(urlPath).split(/[?#]/, 1)[0];
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return NOT_FOUND;
  }
  if (decoded.includes('\0')) return NOT_FOUND;
  const target = resolve(
    rootDir,
    `.${decoded.startsWith('/') ? '' : '/'}${decoded.replace(/\\/g, '/')}`
  );
  if (target !== rootDir && !target.startsWith(rootDir + sep)) return NOT_FOUND;
  if (isFile(target)) return { status: 200, file: target };
  if (extname(target) === '') {
    const index = join(rootDir, 'index.html');
    if (isFile(index)) return { status: 200, file: index };
  }
  return NOT_FOUND;
}

/** The Cache-Control for a file path relative to the root. */
export function cacheControl(relativeFile) {
  const file = relativeFile.replace(/\\/g, '/');
  if (file === 'config.js' || file === 'index.html') return 'no-store';
  if (file.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  return 'no-cache';
}

/** Checks the headers module's result once, so a bad one fails at start-up, not per request. */
function checkedHeaders(result) {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('headers(config) must return an object of header names and values');
  }
  for (const [name, value] of Object.entries(result)) {
    try {
      validateHeaderName(name);
      validateHeaderValue(name, value);
    } catch {
      throw new Error(`headers(config) returned an invalid header: ${name}`);
    }
  }
  return result;
}

/** The module's headers plus the server's own; the server's win, whatever the case of the name. */
function withOwn(extra, own) {
  const taken = new Set(Object.keys(own).map((name) => name.toLowerCase()));
  const merged = {};
  for (const [name, value] of Object.entries(extra)) {
    if (!taken.has(name.toLowerCase())) merged[name] = value;
  }
  return { ...merged, ...own };
}

/**
 * Writes config.js, then listens. Rejects with a RuntimeConfigError when the
 * environment is invalid, or with an Error naming config.js when it cannot be written.
 */
export async function startServer({
  root,
  app,
  headers,
  port = 8080,
  host = '0.0.0.0',
  env = process.env,
}) {
  const descriptor = loadDescriptor(app);
  const config = configFromEnv(env, descriptor);
  const configPath = join(resolve(root), 'config.js');
  try {
    await writeFile(configPath, renderConfig(config, descriptor));
  } catch (e) {
    throw new Error(`Cannot write ${configPath}: ${e.code ?? e.message}`);
  }
  const extra = checkedHeaders(headers ? headers(config) : {});

  const server = createServer((req, res) => {
    const send = (status, extraHeaders, body) => {
      res.writeHead(
        status,
        withOwn(extra, { 'X-Content-Type-Options': 'nosniff', ...extraHeaders })
      );
      res.end(body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(
        405,
        { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' },
        'Method not allowed\n'
      );
      return;
    }
    const { status, file } = resolvePath(root, req.url ?? '/');
    if (status !== 200) {
      send(
        404,
        { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        'Not found\n'
      );
      return;
    }
    let size;
    try {
      size = statSync(file).size;
    } catch {
      send(
        404,
        { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        'Not found\n'
      );
      return;
    }
    res.writeHead(
      200,
      withOwn(extra, {
        'X-Content-Type-Options': 'nosniff',
        'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': size,
        'Cache-Control': cacheControl(relative(resolve(root), file)),
      })
    );
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });

  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, done);
  });
  const { port: boundPort } = server.address();
  return {
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${boundPort}`,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections?.();
      }),
  };
}

// ── command line ────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!['--root', '--app', '--headers', '--port'].includes(flag) || value === undefined) {
      throw new Error(`Unknown or incomplete option: ${flag}`);
    }
    opts[flag.slice(2)] = value;
  }
  if (!opts.root || !opts.app) throw new Error('--root and --app are required');
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(
      `${e.message}\nUsage: node serve.mjs --root <dir> --app <runtime-config.json> [--headers <module.mjs>] [--port <n>]`
    );
    process.exit(2);
  }
  try {
    const headers = opts.headers
      ? (await import(pathToFileURL(resolve(opts.headers)).href)).headers
      : undefined;
    if (opts.headers && typeof headers !== 'function') {
      throw new Error(`${opts.headers} has no exported function "headers"`);
    }
    const { url, close } = await startServer({
      root: opts.root,
      app: opts.app,
      headers,
      ...(opts.port !== undefined ? { port: Number(opts.port) } : {}),
    });
    // Handlers first: a signal sent as soon as "Serving" is read must not hit the default action.
    // PID 1 in a container gets no default signal handling: stop promptly on docker stop.
    for (const signal of ['SIGTERM', 'SIGINT']) {
      process.on(signal, () => close().then(() => process.exit(0)));
    }
    console.log(`Serving ${opts.root} on ${url}`);
  } catch (e) {
    if (e instanceof RuntimeConfigError) {
      for (const problem of e.problems) console.error(problem);
    } else {
      console.error(e.message);
    }
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
