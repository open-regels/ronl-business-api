/**
 * The eDOCS case folder of RIP projects (Infra-board): the template Infra
 * keeps, and what one project uses. Shares the /v1/rip mount with
 * rip.routes.ts (see registry.ts); every query is on the caller's own tenant.
 */
import express from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZaakmapKeuze, ZaakmapStructuur } from '@ronl/shared';
import { jwtMiddleware } from '@auth/jwt.middleware';
import { auditLog } from '@middleware/audit.middleware';
import { tenantMiddleware } from '@middleware/tenant.middleware';
import { config } from '@utils/config';
import { createLogger } from '@utils/logger';
import { sendProblem } from '@utils/problem';
import { valideerStructuur } from '@/infra-zaakmap/structuur';
import {
  bewaarProjectKeuze,
  bewaarSjabloon,
  huidigSjabloon,
  leesProject,
  sjabloonVersie,
  sjabloonVersies,
} from '@/infra-zaakmap/zaakmap.db';
import { edocsOf, requireEdocsPrincipal, ripEdocsAccess, sendEdocsError } from './edocs.access';

const router = express.Router();
const logger = createLogger('rip-zaakmap-routes');

router.use(jwtMiddleware);
router.use(tenantMiddleware);

/** Edits the template every new project starts from, so not everyone on the board. */
export const ZAAKMAP_BEHEER_ROLE = 'infra-zaakmap-beheer';
/** The board's own role: whoever may start a project may choose its case folder. */
const BOARD_ROLES = ['infra-projectteam', ZAAKMAP_BEHEER_ROLE];

const MAX_OPMERKING = 500;
const KEUZES: readonly unknown[] = ['sjabloon', 'aangepast', 'bestaand'] satisfies ZaakmapKeuze[];

const metRol =
  (rollen: string[], detail: string): RequestHandler =>
  (req, res, next) => {
    if (req.user?.roles?.some((r) => rollen.includes(r))) return next();
    sendProblem(res, req, { status: 403, code: 'FORBIDDEN', detail });
  };
const boardOnly = metRol(BOARD_ROLES, 'The case folder is for the Infra project team.');
const beheerOnly = metRol(
  [ZAAKMAP_BEHEER_ROLE],
  `Changing the case folder template requires the ${ZAAKMAP_BEHEER_ROLE} role.`
);

/** The handler with the caller's tenant; a failure nobody handled is a 500. */
const handler =
  (doe: (req: Request, res: Response, tenantId: string) => Promise<unknown>): RequestHandler =>
  async (req, res) => {
    try {
      await doe(req, res, req.user?.tenantId ?? '');
    } catch (error) {
      logger.error('Zaakmap request failed', {
        path: req.originalUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      sendProblem(res, req, {
        status: 500,
        code: 'ZAAKMAP_FAILED',
        detail: 'The case folder could not be read or saved.',
      });
    }
  };

const ongeldig = (req: Request, res: Response, detail: string) =>
  sendProblem(res, req, { status: 400, code: 'INVALID_REQUEST', detail });

const geenSjabloon = (req: Request, res: Response) =>
  sendProblem(res, req, {
    status: 404,
    code: 'ZAAKMAP_SJABLOON_ONBEKEND',
    detail: 'This organisation has no case folder template.',
  });

/** The valid structure, or null after answering 422 with the item that is wrong. */
function structuurUit(req: Request, res: Response): ZaakmapStructuur | null {
  const resultaat = valideerStructuur(req.body?.structuur);
  if (resultaat.ok) return resultaat.structuur;
  const { code, melding, item } = resultaat.fout;
  sendProblem(res, req, { status: 422, code, detail: melding, extensions: { item } });
  return null;
}

/** GET /v1/rip/zaakmap-sjabloon: the current version. */
router.get(
  '/zaakmap-sjabloon',
  boardOnly,
  handler(async (req, res, tenantId) => {
    const sjabloon = await huidigSjabloon(tenantId);
    if (!sjabloon) return geenSjabloon(req, res);
    res.json({
      success: true,
      data: {
        ...sjabloon,
        gesimuleerd: config.edocs.stubMode,
        aanmaken: config.edocs.stubMode || config.edocs.caseFolderCreateEnabled,
      },
    });
  })
);

/** GET /v1/rip/zaakmap-sjabloon/versies: every version, newest first, without structures. */
router.get(
  '/zaakmap-sjabloon/versies',
  boardOnly,
  handler(async (_req, res, tenantId) => {
    res.json({ success: true, data: await sjabloonVersies(tenantId) });
  })
);

/** GET /v1/rip/zaakmap-sjabloon/versies/:versie: one version with its structure. */
router.get(
  '/zaakmap-sjabloon/versies/:versie',
  boardOnly,
  handler(async (req, res, tenantId) => {
    if (!/^[1-9]\d{0,8}$/.test(req.params.versie)) {
      return ongeldig(req, res, 'versie is a version number.');
    }
    const sjabloon = await sjabloonVersie(tenantId, Number(req.params.versie));
    if (!sjabloon) return geenSjabloon(req, res);
    res.json({ success: true, data: sjabloon });
  })
);

/**
 * POST /v1/rip/zaakmap-sjabloon   { structuur, basisVersie, opmerking? }
 * Saves the version after `basisVersie`; refused when someone else saved one
 * meanwhile.
 */
router.post(
  '/zaakmap-sjabloon',
  beheerOnly,
  handler(async (req, res, tenantId) => {
    const { basisVersie, opmerking = '' } = req.body ?? {};
    if (!Number.isInteger(basisVersie) || basisVersie < 0) {
      return ongeldig(req, res, 'basisVersie, the version the change is based on, is required.');
    }
    if (typeof opmerking !== 'string' || opmerking.length > MAX_OPMERKING) {
      return ongeldig(req, res, `opmerking is text of at most ${MAX_OPMERKING} characters.`);
    }
    const structuur = structuurUit(req, res);
    if (!structuur) return;
    const nieuw = await bewaarSjabloon({
      tenantId,
      basisVersie,
      structuur,
      door: req.user?.displayName ?? req.user?.preferredUsername ?? req.user?.userId ?? '',
      opmerking: opmerking.trim(),
    });
    if (!nieuw) {
      auditLog(req, 'rip.zaakmap.template.save', 'failure', {
        basisVersie,
        reason: 'ZAAKMAP_VERSIE_VEROUDERD',
      });
      return sendProblem(res, req, {
        status: 409,
        code: 'ZAAKMAP_VERSIE_VEROUDERD',
        detail: 'Het sjabloon is intussen door iemand anders gewijzigd.',
      });
    }
    auditLog(req, 'rip.zaakmap.template.save', 'success', {
      versie: nieuw.versie,
      mappen: structuur.mappen.length,
      sjablonen: structuur.sjablonen.length,
    });
    res.status(201).json({ success: true, data: nieuw });
  })
);

/** One line of at most 64 characters, trimmed; null when it cannot be a project number. */
function projectNummerUit(req: Request): string | null {
  const nr = req.params.projectNummer.trim();
  return nr !== '' && nr.length <= 64 && !/\p{Cc}/u.test(nr) ? nr : null;
}

/** GET /v1/rip/zaakmap/:projectNummer: the project's choice and what came of it. */
router.get(
  '/zaakmap/:projectNummer',
  boardOnly,
  handler(async (req, res, tenantId) => {
    const project = await leesProject(tenantId, req.params.projectNummer.trim());
    if (!project) {
      return sendProblem(res, req, {
        status: 404,
        code: 'ZAAKMAP_PROJECT_ONBEKEND',
        detail: 'No case folder choice is recorded for this project.',
      });
    }
    res.json({ success: true, data: project });
  })
);

/** Only an existing folder is looked up in eDOCS, so only that needs an eDOCS identity. */
const bijBestaand =
  (middleware: RequestHandler): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) =>
    req.body?.keuze === 'bestaand' ? middleware(req, res, next) : next();

/**
 * PUT /v1/rip/zaakmap/:projectNummer   { keuze, structuur? | bestaandId? }
 * A project's choice, before R2.1 starts. The structure is copied to the
 * project, so a later version of the template does not change it.
 */
router.put(
  '/zaakmap/:projectNummer',
  boardOnly,
  bijBestaand(ripEdocsAccess),
  bijBestaand(requireEdocsPrincipal),
  handler(async (req, res, tenantId) => {
    const projectNummer = projectNummerUit(req);
    const { keuze, bestaandId } = req.body ?? {};
    if (!projectNummer) return ongeldig(req, res, 'The project number is not valid.');
    if (!KEUZES.includes(keuze)) {
      return ongeldig(req, res, 'keuze is sjabloon, aangepast or bestaand.');
    }

    const invoer = {
      tenantId,
      projectNummer,
      keuze: keuze as ZaakmapKeuze,
      sjabloonVersie: null as number | null,
      structuur: null as ZaakmapStructuur | null,
      bestaandId: null as string | null,
    };
    if (keuze === 'bestaand') {
      const nummer = typeof bestaandId === 'string' ? bestaandId.trim() : '';
      if (!/^\d{1,20}$/.test(nummer)) {
        return ongeldig(req, res, 'bestaandId, an eDOCS number, is required for bestaand.');
      }
      let map: { id: string; name: string } | null;
      try {
        map = await edocsOf(req).findFolder(nummer);
      } catch (error) {
        return sendEdocsError(req, res, error, 'eDOCS could not be asked for the case folder.');
      }
      if (!map) {
        return sendProblem(res, req, {
          status: 422,
          code: 'ZAAKMAP_BESTAAND_ONBEKEND',
          detail: `${nummer} is in eDOCS geen map die u kunt openen.`,
        });
      }
      invoer.bestaandId = map.id;
    } else {
      const sjabloon = await huidigSjabloon(tenantId);
      if (!sjabloon) return geenSjabloon(req, res);
      const structuur = keuze === 'aangepast' ? structuurUit(req, res) : sjabloon.structuur;
      if (!structuur) return;
      invoer.sjabloonVersie = sjabloon.versie;
      invoer.structuur = structuur;
    }

    const project = await bewaarProjectKeuze(invoer);
    if (!project) {
      return sendProblem(res, req, {
        status: 409,
        code: 'ZAAKMAP_VASTGELEGD',
        detail: 'Dit project heeft al een zaakmap in eDOCS; de keuze staat vast.',
      });
    }
    auditLog(req, 'rip.zaakmap.project.choose', 'success', {
      projectNummer,
      keuze,
      sjabloonVersie: invoer.sjabloonVersie,
      bestaandId: invoer.bestaandId,
    });
    res.json({ success: true, data: project });
  })
);

export default router;
