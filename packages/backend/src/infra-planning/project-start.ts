/**
 * Starting R2.1 starts a project: its team, its own copy of the standard plan
 * and a log line are saved first, then the process begins.
 */
import type { Request } from 'express';
import type { Projectteam } from '@ronl/shared';
import { db } from '@services/audit.service';
import { createLogger } from '@utils/logger';
import { boardUser, markeerMislukt, rolIn, schrijfRegel, teamIds } from './logboek';
import { maakProject, verwijderProject } from './planning.db';

const logger = createLogger('infra-project-start');

export const PROJECT_START_KEY = 'RipR21Process';

export async function startProject<T>(
  req: Request,
  project: { sleutel: string; nummer: string; naam: string; team: Projectteam },
  start: () => Promise<T>
): Promise<T> {
  const { team, ...wie } = project;
  const tenantId = req.user?.tenantId ?? '';
  const { nieuw, regel } = await db.tx(async (t) => {
    const nieuw = await maakProject(t, tenantId, wie.sleutel, team);
    const regel = await schrijfRegel(t, req, {
      actie: 'project-gestart',
      project: wie,
      onderwerp: nieuw ? `Standaardplanning versie ${nieuw.versie}` : 'R2.1 opnieuw gestart',
      rol: rolIn(boardUser(req), teamIds(team)),
      naar: teamTekst(team),
    });
    return { nieuw, regel };
  });
  try {
    return await start();
  } catch (error) {
    await markeerMislukt(regel, error);
    if (nieuw)
      await verwijderProject(db, tenantId, wie.sleutel).catch((err) =>
        logger.error('Could not remove a project that did not start', {
          sleutel: wie.sleutel,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    throw error;
  }
}

/** The names, for the log; null when nobody is filled in. */
export function teamTekst(team: Projectteam): string | null {
  const delen = [
    team.projectleider && `projectleider ${team.projectleider.naam}`,
    team.projectondersteuner && `projectondersteuner ${team.projectondersteuner.naam}`,
  ].filter(Boolean);
  return delen.length ? delen.join(', ') : null;
}
