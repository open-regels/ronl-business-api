// The stored OpenAPI document carries placeholders where an instance's own
// addresses belong: its server (https://api.example.invalid/v1) and the Keycloak
// realm in the OAuth flows (KEYCLOAK_PLACEHOLDER). So the container image names
// no tier host (#553). Each response gets this instance's: the origin it was
// reached at, and KEYCLOAK_URL with KEYCLOAK_REALM. After linked-data-explorer's
// servers.ts.

import { OpenApiDocument } from './document';

/** The realm URL the stored document's OAuth flows start with. */
export const KEYCLOAK_PLACEHOLDER = 'https://keycloak.example.invalid/realms/ronl';

// A plain host[:port]; `_` is allowed for Docker Compose service names. IPv6
// literals do not match and get the placeholder (set PUBLIC_URL for those). The
// port check is length-only (1 to 5 digits), not a range check.
const HOST = /^[A-Za-z0-9._-]+(:\d{1,5})?$/;

export interface BaseUrlRequest {
  headers: Record<string, string | string[] | undefined>;
  protocol: string;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The origin (no trailing slash) this instance is reached at: PUBLIC_URL when
 * set, else the forwarded protocol (http or https only) or the socket's, with
 * Host. Null when Host is absent or not a plain host[:port].
 */
export function publicBaseUrl(req: BaseUrlRequest, publicUrl?: string): string | null {
  if (publicUrl) {
    return publicUrl.replace(/\/+$/, '');
  }

  const host = first(req.headers.host);
  if (host === undefined || !HOST.test(host)) {
    return null;
  }

  const forwarded = first(req.headers['x-forwarded-proto'])?.split(',')[0]?.trim().toLowerCase();
  const protocol = forwarded === 'http' || forwarded === 'https' ? forwarded : req.protocol;

  return `${protocol}://${host}`;
}

const FLOW_URLS = ['authorizationUrl', 'tokenUrl', 'refreshUrl'] as const;

/**
 * A copy of `doc` naming this instance: `servers` is `base`/v1 (kept as stored
 * when `base` is null), and every OAuth flow URL that starts with the Keycloak
 * placeholder starts with this instance's realm instead. `doc` is not changed.
 */
export function forInstance(
  doc: OpenApiDocument,
  base: string | null,
  keycloak: { url: string; realm: string }
): OpenApiDocument {
  const realm = `${keycloak.url.replace(/\/+$/, '')}/realms/${keycloak.realm}`;
  const copy = structuredClone(doc);

  if (base !== null) {
    copy.servers = [{ url: `${base}/v1` }];
  }

  const schemes = (copy.components?.securitySchemes ?? {}) as Record<
    string,
    { flows?: Record<string, Record<string, unknown>> }
  >;
  for (const scheme of Object.values(schemes)) {
    for (const flow of Object.values(scheme.flows ?? {})) {
      for (const key of FLOW_URLS) {
        const value = flow[key];
        if (typeof value === 'string' && value.startsWith(KEYCLOAK_PLACEHOLDER)) {
          flow[key] = realm + value.slice(KEYCLOAK_PLACEHOLDER.length);
        }
      }
    }
  }

  return copy;
}
