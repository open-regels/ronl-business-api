import { afterEach, describe, expect, it } from 'vitest';
import { ConfigMissingError, getConfig, getCrmUrl, notConfiguredMessage } from './config';
import descriptor from '../runtime-config.json';
import { setRuntimeConfig, TEST_CONFIG } from './test/runtimeConfig';

afterEach(() => setRuntimeConfig(TEST_CONFIG));

function missingError(): ConfigMissingError {
  try {
    getConfig();
  } catch (error) {
    if (error instanceof ConfigMissingError) return error;
    throw error;
  }
  throw new Error('getConfig() did not throw');
}

describe('getConfig', () => {
  it('returns the settings config.js set', () => {
    expect(getConfig()).toEqual(TEST_CONFIG);
  });

  it('reads the global on every call, so a replacement is seen', () => {
    setRuntimeConfig({ ...TEST_CONFIG, apiUrl: 'https://api.example.org/v1' });
    expect(getConfig().apiUrl).toBe('https://api.example.org/v1');
  });

  it('names every setting, in descriptor order, when config.js was not loaded', () => {
    setRuntimeConfig(undefined);
    const error = missingError();
    expect(error.absent).toBe(true);
    expect(error.missing).toEqual([
      'apiUrl',
      'keycloakUrl',
      'keycloakRealm',
      'keycloakClientId',
      'ldeApiUrl',
      'operatonUrl',
      'crmUrl',
    ]);
  });

  it('refuses an empty setting instead of starting with ""', () => {
    setRuntimeConfig({ ...TEST_CONFIG, ldeApiUrl: '' });
    const error = missingError();
    expect(error.absent).toBe(false);
    expect(error.missing).toEqual(['ldeApiUrl']);
  });
});

describe('getCrmUrl', () => {
  it('is null where CRM_URL was not set, so the descriptor default applies', () => {
    const setting = descriptor.settings.find((s) => s.key === 'crmUrl');
    setRuntimeConfig({ ...TEST_CONFIG, crmUrl: setting?.default ?? '' });
    expect(getCrmUrl()).toBeNull();
  });

  it('is the address where the CRM is switched on', () => {
    setRuntimeConfig({ ...TEST_CONFIG, crmUrl: 'https://crm.example.org' });
    expect(getCrmUrl()).toBe('https://crm.example.org');
  });
});

describe('notConfiguredMessage', () => {
  it('says config.js was not loaded when the global is absent', () => {
    expect(notConfiguredMessage(new ConfigMissingError(['apiUrl'], true))).toBe(
      'De werkomgeving is niet ingesteld: config.js is niet geladen. Controleer of het naast index.html wordt aangeboden.'
    );
  });

  it('names the missing settings otherwise', () => {
    expect(notConfiguredMessage(new ConfigMissingError(['apiUrl', 'ldeApiUrl']))).toBe(
      'De werkomgeving is niet ingesteld: apiUrl, ldeApiUrl ontbreekt. Stel dit in waar de werkomgeving draait.'
    );
  });
});
