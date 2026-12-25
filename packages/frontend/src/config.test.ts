import { afterEach, describe, expect, it } from 'vitest';
import { ConfigMissingError, getConfig, notConfiguredMessage } from './config';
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
    ]);
  });

  it('refuses an empty setting instead of starting with ""', () => {
    setRuntimeConfig({ ...TEST_CONFIG, ldeApiUrl: '' });
    const error = missingError();
    expect(error.absent).toBe(false);
    expect(error.missing).toEqual(['ldeApiUrl']);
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
