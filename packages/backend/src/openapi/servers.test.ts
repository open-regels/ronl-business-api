import { OpenApiDocument } from './document';
import { KEYCLOAK_PLACEHOLDER, forInstance, publicBaseUrl } from './servers';

type Req = Parameters<typeof publicBaseUrl>[0];

const req = (headers: Req['headers'], protocol = 'http'): Req => ({ headers, protocol });

describe('publicBaseUrl', () => {
  test('PUBLIC_URL wins over Host', () => {
    expect(publicBaseUrl(req({ host: 'other.example' }), 'https://api.example.org/')).toBe(
      'https://api.example.org'
    );
  });

  test('uses the first X-Forwarded-Proto value with Host', () => {
    expect(
      publicBaseUrl(req({ host: 'api.example.org:8443', 'x-forwarded-proto': 'https, http' }))
    ).toBe('https://api.example.org:8443');
  });

  test('falls back to the socket protocol without X-Forwarded-Proto', () => {
    expect(publicBaseUrl(req({ host: 'api.example.org' }, 'http'))).toBe('http://api.example.org');
  });

  test.each(['evil.example/x', 'a b', 'x"y', '', 'a.example:123456'])(
    'returns null for the forged Host %j',
    (host) => {
      expect(publicBaseUrl(req({ host }))).toBeNull();
    }
  );

  test('accepts underscores in Host (Compose service names)', () => {
    expect(publicBaseUrl(req({ host: 'rba_backend:8080' }))).toBe('http://rba_backend:8080');
  });

  test('returns null without a Host', () => {
    expect(publicBaseUrl(req({}))).toBeNull();
  });

  test('ignores an X-Forwarded-Proto that is not http or https', () => {
    expect(
      publicBaseUrl(req({ host: 'a.example', 'x-forwarded-proto': 'javascript' }, 'https'))
    ).toBe('https://a.example');
  });
});

describe('forInstance', () => {
  const tokenUrl = `${KEYCLOAK_PLACEHOLDER}/protocol/openid-connect/token`;
  const doc = {
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: {},
    servers: [{ url: 'https://api.example.invalid/v1', description: 'Replaced when served' }],
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer' },
        m2m: { type: 'oauth2', flows: { clientCredentials: { tokenUrl, scopes: {} } } },
      },
    },
  } as unknown as OpenApiDocument;
  const keycloak = { url: 'https://login.example.org/', realm: 'gemeente' };

  test('sets servers to this instance', () => {
    expect(forInstance(doc, 'https://api.example.org', keycloak).servers).toEqual([
      { url: 'https://api.example.org/v1' },
    ]);
  });

  test("points every OAuth flow at this instance's Keycloak and realm", () => {
    const served = forInstance(doc, 'https://api.example.org', keycloak);
    expect(served.components?.securitySchemes).toMatchObject({
      m2m: {
        flows: {
          clientCredentials: {
            tokenUrl: 'https://login.example.org/realms/gemeente/protocol/openid-connect/token',
          },
        },
      },
    });
  });

  test('keeps the placeholder server when the origin is unknown, and still sets Keycloak', () => {
    const served = forInstance(doc, null, keycloak);
    expect(served.servers).toEqual(doc.servers);
    expect(JSON.stringify(served)).not.toContain('keycloak.example.invalid');
  });

  test('never changes the document it is given', () => {
    const before = JSON.stringify(doc);
    forInstance(doc, 'https://api.example.org', keycloak);
    expect(JSON.stringify(doc)).toBe(before);
  });
});
