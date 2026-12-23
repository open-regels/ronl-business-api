// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import keycloak, { getToken, getUser, logoutTo } from './keycloak';
import { setRuntimeConfig, TEST_CONFIG } from '../test/runtimeConfig';

describe('getUser', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    keycloak.tokenParsed = undefined;
  });

  it('returns null when there is no parsed token', () => {
    keycloak.tokenParsed = undefined;
    expect(getUser()).toBeNull();
  });

  it('extracts user fields and realm roles from the parsed token', () => {
    keycloak.tokenParsed = {
      sub: 'user-123',
      name: 'Wessel Kooyman',
      municipality: 'Utrecht',
      organisation_type: 'gemeente',
      loa: 'hoog',
      preferred_username: 'test-citizen-utrecht',
      bsn: '999992235',
      employeeId: 'E-1',
      realm_access: { roles: ['citizen', 'authenticated'] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;

    expect(getUser()).toEqual({
      sub: 'user-123',
      name: 'Wessel Kooyman',
      municipality: 'Utrecht',
      organisation_type: 'gemeente',
      loa: 'hoog',
      roles: ['citizen', 'authenticated'],
      preferred_username: 'test-citizen-utrecht',
      bsn: '999992235',
      employeeId: 'E-1',
    });
  });

  // #477: the token carries a citizen's bsn, which must not reach the browser
  // console; the production build keeps console calls.
  it('writes nothing to the console, so the bsn and the token stay out of it', () => {
    const methods = ['log', 'info', 'debug', 'warn', 'error', 'trace', 'dir'] as const;
    const spies = methods.map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    keycloak.tokenParsed = {
      sub: 'user-123',
      bsn: '999992235',
      realm_access: { roles: ['citizen'] },
      resource_access: { broker: { roles: ['read-token'] } },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;

    expect(getUser()?.bsn).toBe('999992235');

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('defaults roles to an empty array when realm_access is missing', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    keycloak.tokenParsed = { sub: 'user-123' } as any;

    expect(getUser()?.roles).toEqual([]);
  });
});

describe('getToken', () => {
  it('returns the current access token', () => {
    keycloak.token = 'abc.def.ghi';
    expect(getToken()).toBe('abc.def.ghi');
  });

  it('returns undefined when there is no token', () => {
    keycloak.token = undefined;
    expect(getToken()).toBeUndefined();
  });
});

describe('initializeKeycloak', () => {
  // A Keycloak instance can only be .init()'d once ever, and AuthCallback /
  // ProtectedRoute can each be the first caller in a given page load — this
  // memoizes across both. `initPromise` is module-level state, so each test
  // needs its own fresh module instance (vi.resetModules + re-import) rather
  // than sharing the top-level `keycloak` import the getUser/getToken tests
  // above use.
  beforeEach(() => {
    vi.resetModules();
  });

  it('calls keycloak.init with passive check-sso options on the first call', async () => {
    const { default: kc, initializeKeycloak } = await import('./keycloak');
    const initSpy = vi.spyOn(kc, 'init').mockResolvedValue(true);

    const result = await initializeKeycloak();

    expect(result).toBe(true);
    expect(initSpy).toHaveBeenCalledTimes(1);
    expect(initSpy).toHaveBeenCalledWith(expect.objectContaining({ onLoad: 'check-sso' }));
  });

  // keycloak-js 23 sends no code_challenge unless asked (#188). Without it, a
  // code that reaches the wrong redirect URI can be exchanged by whoever holds
  // it: ronl-business-api is a public client, with no secret to stop that.
  it('asks for PKCE with S256, so the realm can require it', async () => {
    const { default: kc, initializeKeycloak } = await import('./keycloak');
    const initSpy = vi.spyOn(kc, 'init').mockResolvedValue(true);

    await initializeKeycloak();

    expect(initSpy).toHaveBeenCalledWith(expect.objectContaining({ pkceMethod: 'S256' }));
  });

  it('memoizes — a later call does not init() again', async () => {
    const { default: kc, initializeKeycloak } = await import('./keycloak');
    const initSpy = vi.spyOn(kc, 'init').mockResolvedValue(true);

    const first = await initializeKeycloak();
    const second = await initializeKeycloak();

    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(initSpy).toHaveBeenCalledTimes(1);
  });
});

describe('logoutTo', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    keycloak.authenticated = undefined;
  });

  it('logs out through keycloak-js when it holds a session', () => {
    keycloak.authenticated = true;
    const logout = vi.spyOn(keycloak, 'logout').mockResolvedValue(undefined);
    const go = vi.fn();
    logoutTo('http://localhost:5173/', go);
    expect(logout).toHaveBeenCalledWith({ redirectUri: 'http://localhost:5173/' });
    expect(go).not.toHaveBeenCalled();
  });

  it('goes to the end-session endpoint itself when keycloak-js was never initialised', () => {
    const logout = vi.spyOn(keycloak, 'logout');
    const go = vi.fn();
    logoutTo('http://localhost:5173/', go);
    expect(logout).not.toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith(
      expect.stringContaining(
        '/realms/ronl/protocol/openid-connect/logout?client_id=ronl-business-api&post_logout_redirect_uri=http%3A%2F%2Flocalhost%3A5173%2F'
      )
    );
  });

  it('uses the configured Keycloak, realm and client, as the instance does (#552)', async () => {
    setRuntimeConfig({
      ...TEST_CONFIG,
      keycloakUrl: 'https://keycloak.example.org',
      keycloakRealm: 'other',
      keycloakClientId: 'other-client',
    });
    vi.resetModules();
    try {
      const fresh = await import('./keycloak');
      const go = vi.fn();
      fresh.logoutTo('http://localhost:5173/', go);
      expect(go).toHaveBeenCalledWith(
        'https://keycloak.example.org/realms/other/protocol/openid-connect/logout?client_id=other-client&post_logout_redirect_uri=http%3A%2F%2Flocalhost%3A5173%2F'
      );
    } finally {
      setRuntimeConfig(TEST_CONFIG);
    }
  });
});
