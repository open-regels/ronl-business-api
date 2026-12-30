/**
 * The werkomgeving's settings, read from the global config.js sets (#552).
 *
 * This is the only module that touches the global. `config.js`, served next to
 * index.html, sets `window.__RBA_CONFIG__` before the app's module script runs;
 * under Vitest, test/setup.ts sets it. It is read from `globalThis`, which is
 * `window` in a browser and also exists in the `node` environment most tests
 * run in. The global is read on every call, never cached, so a test that
 * replaces it sees the replacement.
 *
 * The global's name and the settings, in order, come from runtime-config.json,
 * the descriptor the generator in scripts/runtime-config.mjs reads too, so the
 * app and the generator cannot disagree about which settings exist. Vite
 * inlines the JSON; it holds names and defaults only, never a hostname.
 *
 * Ported from linked-data-explorer's src/config.ts.
 */
import descriptor from '../runtime-config.json';

export interface RbaConfig {
  /** The RONL Business API, including /v1. */
  readonly apiUrl: string;
  readonly keycloakUrl: string;
  readonly keycloakRealm: string;
  readonly keycloakClientId: string;
  /** The Linked Data Explorer's public API, including /v1. */
  readonly ldeApiUrl: string;
  /** The tier's Operaton engine and its web apps, without /engine-rest. */
  readonly operatonUrl: string;
  /** The CRM, or NO_CRM. Read it with getCrmUrl(). */
  readonly crmUrl: string;
}

const GLOBAL = descriptor.global;
const SETTINGS = descriptor.settings.map((setting) => setting.key);

export class ConfigMissingError extends Error {
  missing: string[];
  absent: boolean;

  /**
   * @param missing the settings that are absent or empty
   * @param absent the global itself is absent: config.js was not loaded
   */
  constructor(missing: string[], absent = false) {
    super(`Missing configuration: ${missing.join(', ')}`);
    this.name = 'ConfigMissingError';
    this.missing = missing;
    this.absent = absent;
  }
}

/**
 * @returns the settings: one non-empty string per setting listed in
 *   runtime-config.json, under its `key`
 * @throws {ConfigMissingError} when the global is absent or a setting is not a
 *   non-empty string
 */
export function getConfig(): RbaConfig {
  const config = (globalThis as unknown as Record<string, Record<string, unknown> | undefined>)[
    GLOBAL
  ];
  const missing = SETTINGS.filter(
    (key) => !config || typeof config[key] !== 'string' || config[key] === ''
  );
  if (missing.length > 0) {
    throw new ConfigMissingError(missing, !config);
  }
  return config as unknown as RbaConfig;
}

/**
 * crmUrl's default in runtime-config.json: this environment has no CRM. The
 * shared generator knows no optional setting, and `.invalid` never resolves.
 */
const NO_CRM = 'https://crm.invalid';

/** The CRM's address, or null where the CRM is not switched on. */
export function getCrmUrl(): string | null {
  const { crmUrl } = getConfig();
  return crmUrl === NO_CRM ? null : crmUrl;
}

/** The text the page shows instead of the werkomgeving when it is not configured. */
export function notConfiguredMessage(error: ConfigMissingError): string {
  if (error.absent) {
    return 'De werkomgeving is niet ingesteld: config.js is niet geladen. Controleer of het naast index.html wordt aangeboden.';
  }
  return `De werkomgeving is niet ingesteld: ${error.missing.join(', ')} ontbreekt. Stel dit in waar de werkomgeving draait.`;
}
