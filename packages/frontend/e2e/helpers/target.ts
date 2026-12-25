/**
 * Resolves which environment the E2E suite runs against.
 *
 * Default is the local dev stack, exactly as before — every URL below falls
 * back to the localhost value the harness used to hard-code, so a plain
 * `npm run test:e2e --workspace=@ronl/frontend` behaves identically.
 *
 * To point the suite at ACC:
 *
 *   FRONTEND_URL=https://acc.mijn.open-regels.nl \
 *   BACKEND_URL=https://acc.api.open-regels.nl \
 *   KEYCLOAK_URL=https://acc.keycloak.open-regels.nl \
 *   OPERATON_URL=https://acc.operaton.open-regels.nl/engine-rest \
 *     npm run test:e2e --workspace=@ronl/frontend
 *
 * Note that the browser talks to whichever FRONTEND_URL is given, and that
 * frontend reaches its own backend and Keycloak through its own build-time
 * VITE_* config — BACKEND_URL and KEYCLOAK_URL here are what the suite's
 * own precondition checks probe, not a way to repoint someone else's app.
 */

const DEFAULTS = {
  FRONTEND_URL: 'http://localhost:5173',
  BACKEND_URL: 'http://localhost:3002',
  KEYCLOAK_URL: 'http://localhost:8080',
  LDE_URL: 'http://localhost:3001',
  OPERATON_URL: 'http://localhost:8081/engine-rest',
} as const;

function resolve(name: keyof typeof DEFAULTS): string {
  const value = process.env[name];
  return (value && value.trim().length > 0 ? value.trim() : DEFAULTS[name]).replace(/\/+$/, '');
}

export const FRONTEND_URL = resolve('FRONTEND_URL');
export const BACKEND_URL = resolve('BACKEND_URL');
export const KEYCLOAK_URL = resolve('KEYCLOAK_URL');
export const LDE_URL = resolve('LDE_URL');
export const OPERATON_URL = resolve('OPERATON_URL');

/**
 * The engine requires a login (#415): every direct call the suite makes to
 * OPERATON_URL goes through operatonFetch. A local engine defaults to the
 * stack's demo/demo. A remote one (ACC, PROD) needs an operaton-admin account,
 * and refuses to guess: sending demo/demo to the VM, where demo has a different
 * password, is a failed login on every call, and Operaton locks an account
 * after ten (#425).
 *
 *   OPERATON_USERNAME=... OPERATON_PASSWORD=... npm run test:e2e --workspace=@ronl/frontend
 */
const isLoopback = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url);

function operatonCredentials(): string {
  const username = process.env.OPERATON_USERNAME?.trim();
  const password = process.env.OPERATON_PASSWORD;
  if (username && password) return `${username}:${password}`;
  if (isLoopback(OPERATON_URL)) return 'demo:demo';
  throw new Error(
    `OPERATON_USERNAME and OPERATON_PASSWORD are required for ${OPERATON_URL}: ` +
      'the engine requires a login, and only a local engine defaults to demo/demo.'
  );
}

export function operatonFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Basic ${Buffer.from(operatonCredentials()).toString('base64')}`);
  return fetch(url, { ...init, headers });
}

/**
 * Local means your own dev stack: shorter timeouts, and instructions for
 * starting it. What must be deployed does not differ: every target runs the
 * fixture bundle, see REQUIRED_PROCESSES in required-processes.ts.
 */
export const isLocalTarget = isLoopback(FRONTEND_URL);

/**
 * The LDE backend has no counterpart on a shared tier under a predictable
 * name, so its precondition check only runs locally — or when LDE_URL is set
 * explicitly, which is the way to opt back in.
 */
export const checkLde = isLocalTarget || Boolean(process.env.LDE_URL);

/**
 * Production hosts, named exactly. ACC has its own engine (#547), so
 * operaton.open-regels.nl is PROD's: see docs/promote-ACC-to-PROD.md section 4.4.
 */
const PRODUCTION_HOSTS = [
  'mijn.open-regels.nl',
  'api.open-regels.nl',
  'keycloak.open-regels.nl',
  'operaton.open-regels.nl',
];

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

const productionHosts = [FRONTEND_URL, BACKEND_URL, KEYCLOAK_URL, OPERATON_URL]
  .map(host)
  .filter((h) => PRODUCTION_HOSTS.includes(h));

/** True when any address is production's, the engine's included. */
export const isProductionTarget = productionHosts.length > 0;

/** True when the frontend under test is production's, whatever the rest is. */
export const isProductionFrontend = PRODUCTION_HOSTS.includes(host(FRONTEND_URL));

export const targetLabel = isLocalTarget ? 'local dev stack' : host(FRONTEND_URL);

/**
 * These journeys are not read-only: they start real process instances and
 * complete real tasks. Against production that is real case data, so it takes
 * the same deliberate opt-in scripts/test-smoke-live.sh requires.
 */
export function assertTargetAllowed(): void {
  if (isProductionTarget && process.env.CONFIRM_PROD !== '1') {
    throw new Error(
      [
        '',
        `Refusing to run the E2E journeys against production (${productionHosts.join(', ')}).`,
        '',
        'These specs submit applications and complete caseworker tasks — against',
        'production that is real case data in the audit log, not a test artefact.',
        '',
        ...(productionHosts.every((h) => h === host(OPERATON_URL))
          ? [
              "Only the engine is production's. ACC has its own (#547); to test ACC, use:",
              '  OPERATON_URL=https://acc.operaton.open-regels.nl/engine-rest',
              '',
            ]
          : []),
        'If you genuinely mean it, set CONFIRM_PROD=1, the same gate',
        'scripts/test-smoke-live.sh uses.',
        '',
      ].join('\n')
    );
  }
}
