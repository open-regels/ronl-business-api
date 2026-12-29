import type { RbaConfig } from '../config';

/**
 * The settings every test sees unless it sets its own: .env.test's addresses
 * plus the realm and client defaults. setup.ts puts them where config.js puts
 * them in a browser, before any test file imports a module that reads them.
 */
export const TEST_CONFIG: Readonly<RbaConfig> = Object.freeze({
  apiUrl: 'http://localhost:3002/v1',
  keycloakUrl: 'http://localhost:8080',
  keycloakRealm: 'ronl',
  keycloakClientId: 'ronl-business-api',
  ldeApiUrl: 'http://localhost:3001/v1',
  operatonUrl: 'http://localhost:8081',
  crmUrl: 'https://crm.invalid',
});

/** Sets (or, with `undefined`, removes) the global config.js would set. */
export function setRuntimeConfig(config: Readonly<Record<string, string>> | undefined): void {
  const scope = globalThis as { __RBA_CONFIG__?: unknown };
  if (config === undefined) delete scope.__RBA_CONFIG__;
  else scope.__RBA_CONFIG__ = config;
}
