/**
 * Who can be chosen for a project team or as a task's new action owner: the
 * people who have opened the Infra-board. The board notes their name and roles
 * from their own token, so the backend needs no rights in Keycloak to read
 * users. Roles are as they were on the last visit; what someone may do is
 * always decided on their own token.
 */
import type { Request } from 'express';
import { RIP_ROLE, type BordPersoon, type Persoon, type Projectteam } from '@ronl/shared';
import { db } from '@services/audit.service';
import { createLogger } from '@utils/logger';
import type { Gelezen } from './invoer';
import { boardUser, persoonVan } from './logboek';

const logger = createLogger('infra-personen');

const vanBord = (rol: string): boolean => rol.startsWith('rip-') || rol.startsWith('infra-');

/** Notes who is looking. Writes when something changed, or once a day. Never fails the request. */
export async function onthoudBezoeker(req: Request): Promise<void> {
  const { id, naam } = persoonVan(req);
  if (!id) return;
  const rollen = [...boardUser(req).roles].filter(vanBord).sort();
  try {
    await db.none(
      `INSERT INTO rip_bordgebruiker AS b (tenant_id, id, naam, rollen)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (tenant_id, id) DO UPDATE
         SET naam = EXCLUDED.naam, rollen = EXCLUDED.rollen, gezien_op = NOW()
       WHERE b.naam <> EXCLUDED.naam OR b.rollen <> EXCLUDED.rollen
          OR b.gezien_op < NOW() - INTERVAL '1 day'`,
      [req.user?.tenantId ?? '', id, naam, JSON.stringify(rollen)]
    );
  } catch (err) {
    logger.warn('Could not note a visitor of the board', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** By name. Someone who has not opened the board for a year is no longer offered. */
export const bordPersonen = (tenantId: string): Promise<BordPersoon[]> =>
  db.any<BordPersoon>(
    `SELECT id, naam, rollen FROM rip_bordgebruiker
      WHERE tenant_id = $1 AND gezien_op > NOW() - INTERVAL '1 year' ORDER BY naam, id`,
    [tenantId]
  );

const PLEKKEN = ['projectleider', 'projectondersteuner'] as const;

/**
 * The team as it can be stored: people the board knows with the role that goes
 * with the place, under the name the board knows. Whoever already has the
 * place in `nu` may keep it.
 */
export async function controleerTeam(
  tenantId: string,
  team: Projectteam,
  nu?: Projectteam
): Promise<Gelezen<Projectteam>> {
  const uit: Projectteam = { projectleider: null, projectondersteuner: null };
  if (!team.projectleider && !team.projectondersteuner) return { ok: true, waarde: uit };
  const personen = await bordPersonen(tenantId);
  for (const plek of PLEKKEN) {
    const gevraagd = team[plek];
    if (!gevraagd) continue;
    const huidig = nu?.[plek];
    const bekend: Persoon | undefined =
      huidig?.id === gevraagd.id
        ? huidig
        : personen.find((p) => p.id === gevraagd.id && p.rollen.includes(RIP_ROLE[plek]));
    if (!bekend)
      return {
        ok: false,
        melding: `Kies als ${plek} iemand met die rol die het Infra-board al eens heeft geopend.`,
      };
    uit[plek] = { id: bekend.id, naam: bekend.naam };
  }
  return { ok: true, waarde: uit };
}
