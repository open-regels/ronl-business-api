import { describe, it, expect, beforeEach } from 'vitest';
import {
  configurePaCockpit,
  getPaCockpitApiUrl,
  getPaCockpitAuth,
  getPaCockpitTenant,
  __resetPaCockpitHostForTests,
} from './host';

const auth = {
  authenticated: true,
  token: 'tok',
  getUser: () => null,
  updateToken: async () => false,
};
const tenant = {
  initializeTenantTheme: async () => true,
  loadTenantConfigs: async () => ({}),
  getTenantConfig: () => ({ displayName: 'Provincie Flevoland' }),
  getDefaultTenantConfig: () => null,
};

beforeEach(() => __resetPaCockpitHostForTests());

describe('the PA-Cockpit host contract', () => {
  it('hands back exactly what was registered', () => {
    configurePaCockpit({ auth, tenant });
    expect(getPaCockpitAuth().token).toBe('tok');
    expect(getPaCockpitTenant().getTenantConfig('x')?.displayName).toBe('Provincie Flevoland');
  });

  it('throws a named error when read before configuration', () => {
    // The failure mode this prevents: an undefined auth object surfacing as
    // `Cannot read properties of undefined (reading 'token')` from inside a
    // request helper, three layers from the actual mistake.
    expect(() => getPaCockpitAuth()).toThrow(/configurePaCockpit/);
    expect(() => getPaCockpitTenant()).toThrow(/configurePaCockpit/);
  });

  it('hands back the API URL the host gave (#552)', () => {
    configurePaCockpit({ auth, tenant, apiUrl: 'http://api.test/v1' });
    expect(getPaCockpitApiUrl()).toBe('http://api.test/v1');
  });

  it('names the missing API URL when the host gave none, as a mock-only host may', () => {
    configurePaCockpit({ auth, tenant });
    expect(() => getPaCockpitApiUrl()).toThrow(/apiUrl/);
  });

  it('names configurePaCockpit when the API URL is read before configuration', () => {
    expect(() => getPaCockpitApiUrl()).toThrow(/configurePaCockpit/);
  });

  it('lets a host re-register, so a test can swap services between cases', () => {
    configurePaCockpit({ auth, tenant });
    configurePaCockpit({ auth: { ...auth, token: 'other' }, tenant });
    expect(getPaCockpitAuth().token).toBe('other');
  });
});
