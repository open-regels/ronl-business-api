/**
 * The standard plan of RIP projects, each project's team and plan, and the
 * log. Shares the /v1/rip mount with rip.routes.ts (see registry.ts); every
 * query is on the caller's own tenant.
 */
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  buildProjects,
  canEditStandardPlan,
  managesAll,
  RIP_PHASE_KEYS,
  RIP_ROLE,
  type LiveProject,
} from '@ronl/shared';
import { jwtMiddleware } from '@auth/jwt.middleware';
import { metRol } from '@auth/realm-role';
import { tenantMiddleware } from '@middleware/tenant.middleware';
import { db } from '@services/audit.service';
import { operatonService } from '@services/operaton.service';
import { createLogger } from '@utils/logger';
import { sendProblem } from '@utils/problem';
import { leesPlanInhoud, leesTeam } from '@/infra-planning/invoer';
import {
  boardUser,
  leesLogboek,
  persoonVan,
  rolIn,
  schrijfRegel,
  teamIds,
} from '@/infra-planning/logboek';
import {
  alleProjecten,
  bewaarTeam,
  eigenDeadlines,
  huidigePlanning,
  leesProjectPlanning,
  PLAN_ZONDER_KOPIE,
  planningVersies,
  publiceerPlanning,
} from '@/infra-planning/planning.db';
import { teamTekst } from '@/infra-planning/project-start';

const router = express.Router();
const logger = createLogger('rip-planning-routes');

router.use(jwtMiddleware);
router.use(tenantMiddleware);

const boardOnly = metRol(
  ['infra-projectteam', RIP_ROLE.planningBeheer, RIP_ROLE.bordbeheerder],
  'The planning is for the Infra project team.'
);

const handler =
  (doe: (req: Request, res: Response, tenantId: string) => Promise<unknown>): RequestHandler =>
  async (req, res) => {
    try {
      await doe(req, res, req.user?.tenantId ?? '');
    } catch (error) {
      logger.error('Planning request failed', {
        path: req.originalUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      sendProblem(res, req, {
        status: 500,
        code: 'PLANNING_FAILED',
        detail: 'The planning could not be read or saved. Nothing was changed.',
      });
    }
  };

const ongeldig = (req: Request, res: Response, detail: string) =>
  sendProblem(res, req, { status: 400, code: 'INVALID_REQUEST', detail });
const verboden = (req: Request, res: Response, detail: string) =>
  sendProblem(res, req, { status: 403, code: 'FORBIDDEN', detail });

/** Every project the engine knows, with its position on the ladder. */
async function liveProjecten(tenantId: string): Promise<LiveProject[]> {
  const codes = new Map(RIP_PHASE_KEYS.map((p) => [p.processDefinitionKey as string, p.code]));
  const lijst = async (state: 'active' | 'completed') => {
    const rijen = await operatonService.getRipPhaseLists([...codes.keys()], tenantId, state);
    return rijen.map((r) => ({
      ...r,
      endTime: r.endTime ?? '',
      phaseCode: codes.get(r.processDefinitionKey) ?? '',
    }));
  };
  const [active, completed] = await Promise.all([lijst('active'), lijst('completed')]);
  return buildProjects(active, completed);
}

/** GET /v1/rip/standaardplanning: the current version. */
router.get(
  '/standaardplanning',
  boardOnly,
  handler(async (req, res, tenantId) => {
    const planning = await huidigePlanning(tenantId);
    if (!planning) {
      return sendProblem(res, req, {
        status: 404,
        code: 'STANDAARDPLANNING_ONBEKEND',
        detail: 'This organisation has no standard plan.',
      });
    }
    res.json({ success: true, data: planning });
  })
);

/** GET /v1/rip/standaardplanning/versies: every version, newest first. */
router.get(
  '/standaardplanning/versies',
  boardOnly,
  handler(async (_req, res, tenantId) => {
    res.json({ success: true, data: await planningVersies(tenantId) });
  })
);

const AANLEIDING = 80;
const TOELICHTING = 500;
const tekst = (x: unknown, max: number): string | null =>
  typeof x === 'string' && x.trim() !== '' && x.length <= max ? x.trim() : null;

/**
 * POST /v1/rip/standaardplanning/versies
 *   { inhoud, basisVersie, aanleiding, toelichting, toepassenOp }
 * The version, the copies of running projects and the log line are saved
 * together, or none of them.
 */
router.post(
  '/standaardplanning/versies',
  boardOnly,
  handler(async (req, res, tenantId) => {
    if (!canEditStandardPlan(boardUser(req))) {
      return verboden(
        req,
        res,
        `Changing the standard plan requires the ${RIP_ROLE.planningBeheer} role.`
      );
    }
    const { basisVersie, toepassenOp } = req.body ?? {};
    const aanleiding = tekst(req.body?.aanleiding, AANLEIDING);
    const toelichting = tekst(req.body?.toelichting, TOELICHTING);
    if (!Number.isInteger(basisVersie) || basisVersie < 0) {
      return ongeldig(req, res, 'basisVersie, the version the change is based on, is required.');
    }
    if (!aanleiding || !toelichting) {
      return ongeldig(
        req,
        res,
        `aanleiding (at most ${AANLEIDING} characters) and toelichting (${TOELICHTING}) are required.`
      );
    }
    if (toepassenOp !== 'nieuw' && toepassenOp !== 'lopend') {
      return ongeldig(req, res, 'toepassenOp is nieuw or lopend.');
    }
    const inhoud = leesPlanInhoud(req.body?.inhoud);
    if (!inhoud.ok) {
      return sendProblem(res, req, {
        status: 422,
        code: 'STANDAARDPLANNING_ONGELDIG',
        detail: inhoud.melding,
      });
    }

    const projecten = toepassenOp === 'lopend' ? await liveProjecten(tenantId) : [];
    const nieuw = await db.tx(async (t) => {
      const uit = await publiceerPlanning(t, {
        tenantId,
        basisVersie,
        inhoud: inhoud.waarde,
        door: persoonVan(req).naam,
        aanleiding,
        toelichting,
        toepassenOp,
        projecten,
      });
      if (!uit) return null;
      await schrijfRegel(t, req, {
        actie: 'planning-gepubliceerd',
        project: null,
        onderwerp: `Standaardplanning versie ${uit.versie.versie}`,
        rol: 'planningBeheer',
        van: `versie ${basisVersie}`,
        naar: `versie ${uit.versie.versie}, voor ${
          toepassenOp === 'lopend' ? 'nieuwe en lopende' : 'nieuwe'
        } projecten`,
        reden: `${aanleiding}: ${toelichting}`,
        projecten: uit.bijgewerkt,
      });
      return uit;
    });
    if (!nieuw) {
      const huidig = await huidigePlanning(tenantId);
      return sendProblem(res, req, {
        status: 409,
        code: 'STANDAARDPLANNING_VEROUDERD',
        detail: huidig
          ? `${huidig.door} heeft intussen versie ${huidig.versie} gepubliceerd.`
          : 'De standaardplanning is intussen gewijzigd.',
        extensions: { door: huidig?.door ?? null, versie: huidig?.versie ?? null },
      });
    }
    res.status(201).json({
      success: true,
      data: { ...nieuw.versie, bijgewerkteProjecten: nieuw.bijgewerkt.length },
    });
  })
);

/** GET /v1/rip/projecten: what the board needs to calculate deadlines and permissions. */
router.get(
  '/projecten',
  boardOnly,
  handler(async (_req, res, tenantId) => {
    const [projecten, deadlines] = await Promise.all([
      alleProjecten(tenantId),
      eigenDeadlines(tenantId),
    ]);
    res.json({
      success: true,
      data: { projecten, planZonderKopie: PLAN_ZONDER_KOPIE, eigenDeadlines: deadlines },
    });
  })
);

/** PUT /v1/rip/projecten/:sleutel/team   { projectleider, projectondersteuner } */
router.put(
  '/projecten/:sleutel/team',
  boardOnly,
  handler(async (req, res, tenantId) => {
    const user = boardUser(req);
    if (!managesAll(user)) {
      return verboden(
        req,
        res,
        'Alleen een beheerder of de manager projectbeheersing wijzigt het projectteam.'
      );
    }
    const team = leesTeam(req.body);
    if (!team.ok) return ongeldig(req, res, team.melding);
    const { sleutel } = req.params;
    const live = (await liveProjecten(tenantId)).find((p) => p.key === sleutel);
    if (!live) {
      return sendProblem(res, req, {
        status: 404,
        code: 'PROJECT_ONBEKEND',
        detail: 'Dit project bestaat niet.',
      });
    }
    await db.tx(async (t) => {
      const oud = await leesProjectPlanning(tenantId, sleutel, t);
      await bewaarTeam(t, tenantId, sleutel, team.waarde);
      await schrijfRegel(t, req, {
        actie: 'team-gewijzigd',
        project: { sleutel, nummer: live.row.projectNumber, naam: live.row.projectName },
        onderwerp: 'Projectteam',
        rol: rolIn(user, teamIds(oud)),
        van: teamTekst(oud),
        naar: teamTekst(team.waarde),
      });
    });
    res.json({ success: true, data: { sleutel, ...team.waarde } });
  })
);

const MAX_REGELS = 200;
const getal = (x: unknown): number | undefined =>
  typeof x === 'string' && /^[1-9]\d{0,8}$/.test(x) ? Number(x) : undefined;

/** GET /v1/rip/logboek[?project=&voor=&aantal=]: newest first, read-only. */
router.get(
  '/logboek',
  boardOnly,
  handler(async (req, res, tenantId) => {
    const { project, voor, aantal } = req.query;
    if (
      (project !== undefined && typeof project !== 'string') ||
      (voor !== undefined && getal(voor) === undefined) ||
      (aantal !== undefined && getal(aantal) === undefined)
    ) {
      return ongeldig(req, res, 'project is a project key; voor and aantal are whole numbers.');
    }
    const regels = await leesLogboek(tenantId, {
      project,
      voor: getal(voor),
      aantal: Math.min(getal(aantal) ?? 100, MAX_REGELS),
    });
    res.json({ success: true, data: regels });
  })
);

export default router;
