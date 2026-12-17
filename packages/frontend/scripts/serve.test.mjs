// Tests for serve.mjs. Self-contained, like the other scripts/*.test.mjs:
// no test runner, prints a PASS count, exits 1 on any failure.
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { RuntimeConfigError } from './runtime-config.mjs';
import { resolvePath, cacheControl, startServer } from './serve.mjs';

let passed = 0;
const failures = [];
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`);
}

const tmp = mkdtempSync(join(tmpdir(), 'serve-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
const root = join(tmp, 'dist');
mkdirSync(join(root, 'assets'), { recursive: true });
writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
writeFileSync(join(root, 'assets', 'app-abc.js'), 'console.log(1);');
writeFileSync(join(root, 'auth-callback.html'), '<!doctype html><title>cb</title>');
// A file next to the root that the traversal attempts aim at.
writeFileSync(join(tmp, 'package.json'), '{"secret":true}');

const descriptorFile = join(tmp, 'runtime-config.json');
writeFileSync(
  descriptorFile,
  JSON.stringify({
    global: '__T_CONFIG__',
    settings: [
      { key: 'backendUrl', variable: 'BACKEND_URL', type: 'url' },
      { key: 'realm', variable: 'REALM', type: 'name', default: 'ronl' },
    ],
  })
);

// Raw request: fetch() would normalise `..` away before it left the process.
function get(url, path, method = 'GET') {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, path, method, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      );
    });
    req.on('error', reject);
    req.end();
  });
}

const env = { BACKEND_URL: 'https://backend.test.invalid' };
const app = descriptorFile;

// ── resolvePath and cacheControl ────────────────────────────────────────────
check('resolvePath: root is index.html', resolvePath(root, '/').status, 200);
check(
  'resolvePath: existing file',
  resolvePath(root, '/assets/app-abc.js').file,
  join(root, 'assets', 'app-abc.js')
);
check(
  'resolvePath: no extension falls back',
  resolvePath(root, '/a/b').file,
  join(root, 'index.html')
);
check(
  'resolvePath: a directory falls back',
  resolvePath(root, '/assets').file,
  join(root, 'index.html')
);
check('resolvePath: extension without file is 404', resolvePath(root, '/x.js'), {
  status: 404,
  file: null,
});
check(
  'resolvePath: query string is ignored',
  resolvePath(root, '/auth-callback.html?x=1').status,
  200
);
check('resolvePath: malformed escape is 404', resolvePath(root, '/%E0%A4%A').status, 404);
check('resolvePath: NUL byte is 404', resolvePath(root, '/a%00b').status, 404);
check(
  'resolvePath: double encoding is decoded once',
  resolvePath(root, '/%252e%252e/package.json').status,
  404
);
check('cacheControl: config.js', cacheControl('config.js'), 'no-store');
check('cacheControl: index.html', cacheControl('index.html'), 'no-store');
check(
  'cacheControl: assets',
  cacheControl('assets/app-abc.js'),
  'public, max-age=31536000, immutable'
);
check('cacheControl: other', cacheControl('favicon.ico'), 'no-cache');
check(
  'cacheControl: windows separators',
  cacheControl('assets\\app-abc.js'),
  'public, max-age=31536000, immutable'
);

// ── a running server ────────────────────────────────────────────────────────
const server = await startServer({
  root,
  app,
  port: 0,
  host: '127.0.0.1',
  env,
  headers: (c) => ({ 'X-Test': c.backendUrl }),
});
try {
  const everyResponse = [];
  const hit = async (path, method) => {
    const r = await get(server.url, path, method);
    everyResponse.push(r);
    return r;
  };

  const cfg = await hit('/config.js');
  check('config.js status', cfg.status, 200);
  check('config.js type', cfg.headers['content-type'].startsWith('text/javascript'), true);
  check('config.js cache', cfg.headers['cache-control'], 'no-store');
  check('config.js body', cfg.body.includes('"backendUrl":"https://backend.test.invalid"'), true);
  check('config.js default applied', cfg.body.includes('"realm":"ronl"'), true);
  check('config.js global', cfg.body.startsWith('window.__T_CONFIG__ = '), true);

  for (const path of ['/', '/some/route']) {
    const r = await hit(path);
    check(`${path} status`, r.status, 200);
    check(`${path} body`, r.body, '<!doctype html><title>app</title>');
    check(`${path} cache`, r.headers['cache-control'], 'no-store');
  }

  const asset = await hit('/assets/app-abc.js');
  check('asset status', asset.status, 200);
  check('asset cache', asset.headers['cache-control'].includes('immutable'), true);
  check('asset type', asset.headers['content-type'].startsWith('text/javascript'), true);
  check('asset body', asset.body, 'console.log(1);');
  check('missing asset', (await hit('/assets/missing.js')).status, 404);

  const cb = await hit('/auth-callback.html');
  check('callback status', cb.status, 200);
  check('callback body', cb.body, '<!doctype html><title>cb</title>');

  for (const path of [
    '/../package.json',
    '/%2e%2e/package.json',
    '/..%2fpackage.json',
    '/assets%5c..%5c..%5cpackage.json',
    '/assets/..%2f..%2fpackage.json',
    '/%2e%2e%2fpackage.json',
  ]) {
    const r = await hit(path);
    check(
      `traversal ${path} answers no file`,
      r.status === 200 && r.body.includes('secret'),
      false
    );
    check(`traversal ${path} is 404`, r.status, 404);
  }
  check('malformed escape over HTTP', (await hit('/%E0%A4%A')).status, 404);

  const post = await hit('/', 'POST');
  check('POST status', post.status, 405);
  check('POST Allow', post.headers.allow, 'GET, HEAD');

  const head = await hit('/', 'HEAD');
  check('HEAD status', head.status, 200);
  check('HEAD body', head.body, '');

  check(
    'every response carries X-Test',
    everyResponse.every((r) => r.headers['x-test'] === 'https://backend.test.invalid'),
    true
  );
  check(
    'every response carries nosniff',
    everyResponse.every((r) => r.headers['x-content-type-options'] === 'nosniff'),
    true
  );
} finally {
  await server.close();
}

// ── start-up refusals ───────────────────────────────────────────────────────
async function rejection(options) {
  try {
    await startServer({ port: 0, host: '127.0.0.1', root, app, env, ...options });
    return null;
  } catch (e) {
    return e;
  }
}
const missing = await rejection({ env: {} });
check('missing BACKEND_URL is a RuntimeConfigError', missing instanceof RuntimeConfigError, true);
check('missing BACKEND_URL is named', missing?.message.includes('BACKEND_URL'), true);
const bad = await rejection({ env: { BACKEND_URL: 'javascript:alert(1)' } });
check('javascript: URL is a RuntimeConfigError', bad instanceof RuntimeConfigError, true);
check('javascript: URL names the variable', bad?.message.includes('BACKEND_URL'), true);
check('javascript: URL is not echoed', bad?.message.includes('alert(1)'), false);
const noRoot = await rejection({ root: join(tmp, 'does-not-exist') });
check('a missing root names config.js', noRoot?.message.includes('config.js'), true);
check('a missing root is not a RuntimeConfigError', noRoot instanceof RuntimeConfigError, false);

const badName = await rejection({ headers: () => ({ 'bad name': 'x' }) });
check('an invalid header name rejects, naming it', badName?.message.includes('bad name'), true);
const badValue = await rejection({ headers: () => ({ 'X-Bad': 'a\nb' }) });
check('an invalid header value rejects, naming it', badValue?.message.includes('X-Bad'), true);
const notObject = await rejection({ headers: () => 'x' });
check('a non-object headers result rejects', notObject instanceof Error, true);

// Lowercase names from the headers module cannot add a second header: the server's win.
const lower = await startServer({
  root,
  app,
  port: 0,
  host: '127.0.0.1',
  env,
  headers: () => ({
    'content-type': 'text/evil',
    'cache-control': 'public',
    'x-content-type-options': 'sniff',
    'x-extra': '1',
  }),
});
try {
  const r = await get(lower.url, '/');
  check(
    'own Content-Type wins over a lowercase one',
    r.headers['content-type'],
    'text/html; charset=utf-8'
  );
  check('own Cache-Control wins over a lowercase one', r.headers['cache-control'], 'no-store');
  check('own nosniff wins over a lowercase one', r.headers['x-content-type-options'], 'nosniff');
  check('other lowercase headers are kept', r.headers['x-extra'], '1');
} finally {
  await lower.close();
}

// ── command line ────────────────────────────────────────────────────────────
const SCRIPT = fileURLToPath(new URL('./serve.mjs', import.meta.url));
const cli = spawnSync(
  process.execPath,
  [SCRIPT, '--root', root, '--app', descriptorFile, '--port', '0'],
  { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 10000 }
);
check('cli without BACKEND_URL exits 1', cli.status, 1);
check('cli without BACKEND_URL names it', cli.stderr.includes('BACKEND_URL'), true);

// SIGTERM must stop a listening CLI promptly (docker stop, Node as PID 1).
// On win32 child.kill('SIGTERM') terminates without running a handler, so the test is not meaningful there.
if (process.platform === 'win32') {
  console.log('note: SIGTERM test skipped on win32 (kill() does not run signal handlers)');
} else {
  const child = spawn(
    process.execPath,
    [SCRIPT, '--root', root, '--app', descriptorFile, '--port', '0'],
    {
      env: { PATH: process.env.PATH, BACKEND_URL: 'https://backend.test.invalid' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  const outcome = await new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done({ code: 'timeout' });
    }, 8000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      done({ code });
    });
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('Serving')) child.kill('SIGTERM');
    });
  });
  check('cli exits 0 on SIGTERM', outcome.code, 0);
}

// ── the shared files are guarded by a fingerprint ───────────────────────────
// ttl-editor owns serve.mjs; linked-data-explorer holds a byte copy of it and of
// this test, each checked against the same serve.fingerprint.json. A change to
// either file needs both repositories and both fingerprints. The sha256 is of
// the LF-normalised bytes, so a CRLF checkout on Windows still matches. The
// hashes live in the JSON, so this test can hash itself.
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const normalise = (text) => text.replace(/\r\n/g, '\n');
const fingerprint = JSON.parse(
  readFileSync(new URL('./serve.fingerprint.json', import.meta.url), 'utf8')
);
function fingerprintProblem(name, text) {
  return sha256(normalise(text)) === fingerprint.files[name]
    ? null
    : `${name} differs from serve.fingerprint.json: change it in both repositories and update both fingerprints`;
}
for (const name of ['serve.mjs', 'serve.test.mjs']) {
  const copy = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
  check(`${name} matches its fingerprint`, fingerprintProblem(name, copy), null);
  check(
    `a CRLF checkout of ${name} still matches`,
    fingerprintProblem(name, normalise(copy).replace(/\n/g, '\r\n')),
    null
  );
  check(
    `a tampered ${name} is refused, naming the file`,
    fingerprintProblem(name, `${copy}\n// x`)?.startsWith(`${name} differs`),
    true
  );
}

if (failures.length) {
  console.error(`${failures.length} FAILED, ${passed} passed:\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`serve.test.mjs: ${passed} checks PASS`);
