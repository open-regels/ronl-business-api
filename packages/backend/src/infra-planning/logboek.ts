/**
 * The Infra-board's log: who changed what, from what to what, and why. Its
 * lines are audit_logs rows of the type 'rip-logboek'. No change without a
 * line: `schrijfRegel` goes in the transaction of the change, `metLogregel`
 * wraps a change the process engine makes.
 */
import type { Request } from 'express';
import {
  RIP_ROLE,
  type BoardUser,
  type LogActie,
  type LogRegel,
  type LogRol,
  type Persoon,
  type ProjectTeam,
  type Projectteam,
} from '@ronl/shared';
import { db, insertAuditLog, type Queryable } from '@services/audit.service';
import { config } from '@utils/config';
import { createLogger } from '@utils/logger';

const logger = createLogger('infra-logboek');
const TYPE = 'rip-logboek';

export const boardUser = (req: Request): BoardUser => ({
  id: req.user?.userId ?? '',
  roles: req.user?.roles ?? [],
});
export const persoonVan = (req: Request): Persoon => ({
  id: req.user?.userId ?? '',
  naam: req.user?.displayName ?? req.user?.preferredUsername ?? req.user?.userId ?? '',
});
/** The team as the permission rules take it. */
export const teamIds = (team: Projectteam): ProjectTeam => ({
  projectleider: team.projectleider?.id ?? null,
  projectondersteuner: team.projectondersteuner?.id ?? null,
});

/** The role that gives someone their rights in this project, for the log. */
export function rolIn(u: BoardUser, team: ProjectTeam): LogRol {
  if (team.projectleider === u.id && u.roles.includes(RIP_ROLE.projectleider))
    return 'projectleider';
  if (team.projectondersteuner === u.id && u.roles.includes(RIP_ROLE.projectondersteuner))
    return 'projectondersteuner';
  if (u.roles.includes(RIP_ROLE.managerProjectbeheersing)) return 'managerProjectbeheersing';
  return u.roles.includes(RIP_ROLE.bordbeheerder) ? 'bordbeheerder' : null;
}

export interface NieuweRegel {
  actie: LogActie;
  project: LogRegel['project'];
  onderwerp: string;
  rol: LogRol;
  van?: string | null;
  naar?: string | null;
  reden?: string | null;
  /** For a change to many projects: their keys, so each project's log shows it. */
  projecten?: string[];
  taskId?: string;
}

/** Throws when the line cannot be saved. Returns its id. */
export function schrijfRegel(t: Queryable, req: Request, regel: NieuweRegel): Promise<number> {
  const { actie, project, ...details } = regel;
  const door = persoonVan(req);
  return insertAuditLog(t, {
    timestamp: new Date(),
    tenantId: req.user?.tenantId ?? '',
    userId: door.id,
    action: `rip.${actie}`,
    resourceType: TYPE,
    resourceId: project?.sleutel,
    details: { ...details, project, doorNaam: door.naam },
    ipAddress: config.audit.includeIp ? req.auth?.ipAddress : undefined,
    userAgent: req.auth?.userAgent,
    result: 'success',
    requestId: req.auth?.requestId,
  });
}

/** After an engine call that failed. The change did not happen, so a failure here only logs. */
export async function markeerMislukt(id: number, error: unknown): Promise<void> {
  const melding = error instanceof Error ? error.message : String(error);
  try {
    await db.none(`UPDATE audit_logs SET result = 'error', error_message = $2 WHERE id = $1`, [
      id,
      melding.slice(0, 1000),
    ]);
  } catch (err) {
    logger.error('Could not mark a log line as failed', {
      id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Saves the line, then lets the engine make the change. */
export async function metLogregel<T>(
  req: Request,
  regel: NieuweRegel,
  uitvoeren: () => Promise<T>
): Promise<T> {
  const id = await schrijfRegel(db, req, regel);
  try {
    return await uitvoeren();
  } catch (error) {
    await markeerMislukt(id, error);
    throw error;
  }
}

interface Rij {
  id: number;
  timestamp: Date;
  user_id: string;
  action: string;
  result: string;
  details: Omit<NieuweRegel, 'actie'> & { doorNaam: string };
}

/** Newest first. `voor` is the id of the last line already shown. */
export async function leesLogboek(
  tenantId: string,
  filter: { project?: string; voor?: number; aantal: number }
): Promise<LogRegel[]> {
  const rijen = await db.any<Rij>(
    `SELECT id, timestamp, user_id, action, result, details
       FROM audit_logs
      WHERE resource_type = '${TYPE}' AND tenant_id = $<tenantId>
        AND ($<project> IS NULL OR resource_id = $<project>
             OR details->'projecten' ? $<project>)
        AND ($<voor>::int IS NULL OR id < $<voor>::int)
      ORDER BY id DESC LIMIT $<aantal>`,
    {
      tenantId,
      project: filter.project ?? null,
      voor: filter.voor ?? null,
      aantal: filter.aantal,
    }
  );
  return rijen.map((r) => ({
    id: r.id,
    wanneer: r.timestamp.toISOString(),
    project: r.details.project,
    door: { id: r.user_id, naam: r.details.doorNaam },
    rol: r.details.rol,
    actie: r.action.slice('rip.'.length) as LogActie,
    onderwerp: r.details.onderwerp,
    van: r.details.van ?? null,
    naar: r.details.naar ?? null,
    reden: r.details.reden ?? null,
    mislukt: r.result !== 'success',
  }));
}
