// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setRuntimeConfig, TEST_CONFIG } from './test/runtimeConfig';

const loaded = vi.hoisted(() => ({ app: false, keycloak: false }));

vi.mock('./appEntry', () => {
  loaded.app = true;
  return { default: () => <p>de werkomgeving</p> };
});
vi.mock('./services/keycloak', () => {
  loaded.keycloak = true;
  return { default: {} };
});

import { startApp } from './startApp';

function rootElement(): HTMLElement {
  document.body.innerHTML = '<div id="root"></div>';
  return document.getElementById('root')!;
}

afterEach(() => {
  setRuntimeConfig(TEST_CONFIG);
  loaded.app = false;
  loaded.keycloak = false;
});

describe('startApp', () => {
  it('shows one sentence, and loads neither the app nor Keycloak, without config.js', async () => {
    setRuntimeConfig(undefined);
    const root = rootElement();
    await act(() => startApp(root));
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'De werkomgeving is niet ingesteld: config.js is niet geladen. Controleer of het naast index.html wordt aangeboden.'
    );
    expect(loaded.app).toBe(false);
    expect(loaded.keycloak).toBe(false);
  });

  it('names a missing setting and does not load the app', async () => {
    setRuntimeConfig({ ...TEST_CONFIG, keycloakUrl: '' });
    const root = rootElement();
    await act(() => startApp(root));
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('keycloakUrl ontbreekt');
    expect(loaded.app).toBe(false);
  });

  it('lets an error other than missing settings through, instead of hiding it', async () => {
    const broken = {};
    Object.defineProperty(broken, 'apiUrl', {
      get() {
        throw new TypeError('broken config.js');
      },
    });
    (globalThis as { __RBA_CONFIG__?: unknown }).__RBA_CONFIG__ = broken;
    await expect(startApp(rootElement())).rejects.toThrow('broken config.js');
    expect(loaded.app).toBe(false);
  });

  it('renders the app when configured', async () => {
    const root = rootElement();
    await act(() => startApp(root));
    expect(root.textContent).toBe('de werkomgeving');
    expect(loaded.app).toBe(true);
  });
});
