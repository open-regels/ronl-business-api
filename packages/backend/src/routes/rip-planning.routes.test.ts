/** Route tests for the standard plan, teams and log. Storage and the engine are mocked. */
import type { NextFunction, Request, Response } from 'express';

let mockUser: Record<string, unknown> | undefined;
jest.mock('@auth/jwt.middleware', () => ({
  jwtMiddleware: (req: Request, _res: Response, next: NextFunction) => {
    req.user = mockUser as unknown as Request['user'];
    next();
  },
}));
jest.mock('@middleware/tenant.middleware', () => ({
  tenantMiddleware: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
jest.mock('@services/audit.service', () => ({ db: { tx: jest.fn(), any: jest.fn() } }));
jest.mock('@services/operaton.service', () => ({
  operatonService: { getRipPhaseLists: jest.fn() },
}));
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('@/infra-planning/planning.db', () => ({
  PLAN_ZONDER_KOPIE: { version: 1, ...jest.requireActual('@ronl/shared').PLAN_V1 },
  alleProjecten: jest.fn(),
  bewaarTeam: jest.fn(),
  eigenDeadlines: jest.fn(),
  huidigePlanning: jest.fn(),
  leesProjectPlanning: jest.fn(),
  planningVersies: jest.fn(),
  publiceerPlanning: jest.fn(),
}));
const mockPersonen = jest.fn();
const mockBezoeker = jest.fn();
jest.mock('@/infra-planning/personen', () => ({
  ...jest.requireActual('@/infra-planning/personen'),
  bordPersonen: (...a: unknown[]) => mockPersonen(...a),
  onthoudBezoeker: (...a: unknown[]) => mockBezoeker(...a),
}));
jest.mock('@/infra-planning/logboek', () => ({
  ...jest.requireActual('@/infra-planning/logboek'),
  schrijfRegel: jest.fn(),
  leesLogboek: jest.fn(),
}));

import express from 'express';
import request from 'supertest';
import { PLAN_V1 } from '@ronl/shared';
import { versionMiddleware } from '@middleware/version.middleware';
import { db } from '@services/audit.service';
import { operatonService } from '@services/operaton.service';
import { expectToMatchOperation } from '@/openapi/testing/conformance';
import * as logboek from '@/infra-planning/logboek';
import * as planning from '@/infra-planning/planning.db';
import router from './rip-planning.routes';

const store = planning as jest.Mocked<typeof planning>;
const log = logboek as jest.Mocked<typeof logboek>;
const lijsten = operatonService.getRipPhaseLists as jest.Mock;
const app = express();
app.use(versionMiddleware);
app.use(express.json());
app.use('/v1/rip', router);

const versie = {
  versie: 1,
  inhoud: PLAN_V1,
  door: 'Bea',
  aanleiding: 'Eerste versie',
  toelichting: 'x',
  toepassenOp: 'nieuw' as const,
  createdAt: '2026-12-21T09:00:00.000Z',
};
const jan = { id: 'jan', naam: 'Jan' };
const kan = { ...jan, rollen: ['rip-projectleider'] };
const leeg = { projectleider: null, projectondersteuner: null };
const planZonderKopie = { version: 1, ...PLAN_V1 };

const als = (...roles: string[]) => {
  mockUser = { userId: 'u', tenantId: 'flevoland', displayName: 'Test', roles };
};

beforeEach(() => {
  jest.resetAllMocks();
  als('infra-projectteam');
  (db.tx as jest.Mock).mockImplementation((doe: (t: unknown) => unknown) => doe(db));
  lijsten.mockImplementation(async (_k: string[], _t: string, state: string) => {
    const rij = {
      id: 'i1',
      businessKey: 'k',
      startTime: '2026-12-01T09:00:00Z',
      processDefinitionKey: 'RipR22Process',
      projectNumber: '24102',
      projectName: 'Weg',
      leadRole: '',
    };
    return state === 'active'
      ? [rij]
      : [{ ...rij, id: 'i0', processDefinitionKey: 'RipR21Process', endTime: rij.startTime }];
  });
});

const PLAN = '/rip/standaardplanning';
const VERSIES = '/rip/standaardplanning/versies';
const TEAM = '/rip/projecten/{sleutel}/team';

describe('who may use it', () => {
  it.each([
    ['get', '/v1/rip/standaardplanning', PLAN],
    ['get', '/v1/rip/standaardplanning/versies', VERSIES],
    ['post', '/v1/rip/standaardplanning/versies', VERSIES],
    ['get', '/v1/rip/projecten', '/rip/projecten'],
    ['put', '/v1/rip/projecten/k/team', TEAM],
    ['get', '/v1/rip/logboek', '/rip/logboek'],
  ] as const)('%s %s refuses someone outside the Infra team', async (method, url, operation) => {
    als('caseworker');
    const res = await request(app)[method](url);
    expect(res.status).toBe(403);
    expectToMatchOperation(res, method, operation);
    mockUser = undefined;
    expect((await request(app)[method](url)).status).toBe(403);
  });
});

describe('reading', () => {
  it('gives the current plan and its versions', async () => {
    store.huidigePlanning.mockResolvedValueOnce(versie).mockResolvedValueOnce(null);
    const res = await request(app).get('/v1/rip/standaardplanning');
    expectToMatchOperation(res, 'get', PLAN);
    expect(res.body.data).toEqual(versie);
    const geen = await request(app).get('/v1/rip/standaardplanning');
    expect(geen.status).toBe(404);
    expectToMatchOperation(geen, 'get', PLAN);

    store.planningVersies.mockResolvedValue([versie]);
    const alle = await request(app).get('/v1/rip/standaardplanning/versies');
    expectToMatchOperation(alle, 'get', VERSIES);
    expect(alle.body.data).toEqual([versie]);
  });

  it('gives teams, copies and own deadlines', async () => {
    const plan = { ...planZonderKopie, startedLeadTimes: { 'R2.1': PLAN_V1.leadTimes } };
    const project = { sleutel: 'k', projectleider: jan, projectondersteuner: null, plan };
    store.alleProjecten.mockResolvedValue([project]);
    store.eigenDeadlines.mockResolvedValue({ t1: '2026-12-22' });
    mockPersonen.mockResolvedValue([kan]);
    const res = await request(app).get('/v1/rip/projecten');
    expectToMatchOperation(res, 'get', '/rip/projecten');
    expect(mockBezoeker).toHaveBeenCalledTimes(1);
    expect(res.body.data).toEqual({
      projecten: [project],
      planZonderKopie,
      eigenDeadlines: { t1: '2026-12-22' },
      personen: [kan],
    });
  });

  it.each([new Error('db down'), 'db down'])('answers 500 on %p', async (fout) => {
    store.huidigePlanning.mockRejectedValue(fout);
    const res = await request(app).get('/v1/rip/standaardplanning');
    expect(res.status).toBe(500);
    expectToMatchOperation(res, 'get', PLAN);
  });
});

describe('publishing', () => {
  const body = {
    basisVersie: 1,
    inhoud: PLAN_V1,
    aanleiding: 'Correctie',
    toelichting: 'Te kort',
    toepassenOp: 'lopend',
  };
  const post = (deel: object = {}) =>
    request(app)
      .post('/v1/rip/standaardplanning/versies')
      .send({ ...body, ...deel });
  beforeEach(() => als('infra-projectteam', 'infra-planning-beheer'));

  it.each(['infra-projectteam', 'infra-beheerder', 'infra-zaakmap-beheer'])(
    'is not for %s',
    async (rol) => {
      als('infra-projectteam', rol);
      const res = await post();
      expect(res.status).toBe(403);
      expectToMatchOperation(res, 'post', VERSIES);
      expect(store.publiceerPlanning).not.toHaveBeenCalled();
    }
  );

  it('saves the version with a log line, for running projects from the engine list', async () => {
    store.publiceerPlanning.mockResolvedValue({
      versie: { ...versie, versie: 2 },
      bijgewerkt: ['k'],
    });
    const res = await post();
    expect(res.status).toBe(201);
    expectToMatchOperation(res, 'post', VERSIES);
    expect(res.body.data).toMatchObject({ versie: 2, bijgewerkteProjecten: 1 });
    const { projecten } = store.publiceerPlanning.mock.calls[0][1];
    expect(projecten.map((p) => [p.key, p.pos.current])).toEqual([['k', 'R2.2']]);
    expect(log.schrijfRegel.mock.calls[0][2]).toMatchObject({
      actie: 'planning-gepubliceerd',
      reden: 'Correctie: Te kort',
      projecten: ['k'],
    });
  });

  it('does not ask the engine for new projects only', async () => {
    store.publiceerPlanning.mockResolvedValue({ versie, bijgewerkt: [] });
    expect((await post({ toepassenOp: 'nieuw' })).status).toBe(201);
    expect(lijsten).not.toHaveBeenCalled();
  });

  it('says who published in between', async () => {
    store.publiceerPlanning.mockResolvedValue(null);
    store.huidigePlanning
      .mockResolvedValueOnce({ ...versie, versie: 2, door: 'Kim' })
      .mockResolvedValueOnce(null);
    const res = await post();
    expect(res.status).toBe(409);
    expectToMatchOperation(res, 'post', VERSIES);
    expect(res.body).toMatchObject({ door: 'Kim', versie: 2 });
    expect(res.body.detail).toContain('Kim');
    expect(log.schrijfRegel).not.toHaveBeenCalled();
    expect((await post()).body).toMatchObject({ door: null, versie: null });
  });

  it('answers 500 when the log line cannot be saved', async () => {
    store.publiceerPlanning.mockResolvedValue({ versie, bijgewerkt: [] });
    log.schrijfRegel.mockRejectedValue(new Error('db down'));
    expect((await post()).status).toBe(500);
  });

  it.each([
    [{ basisVersie: 'x' }, 400],
    [{ basisVersie: -1 }, 400],
    [{ aanleiding: '' }, 400],
    [{ toelichting: 'x'.repeat(501) }, 400],
    [{ toepassenOp: 'alles' }, 400],
    [{ inhoud: { ...PLAN_V1, lines: [] } }, 422],
  ])('refuses %j', async (deel, status) => {
    const res = await post(deel);
    expect(res.status).toBe(status);
    expectToMatchOperation(res, 'post', VERSIES);
  });

  it('refuses a request without a body', async () => {
    expect((await request(app).post('/v1/rip/standaardplanning/versies')).status).toBe(400);
  });
});

describe('the project team', () => {
  const put = (body: object, sleutel = 'k') =>
    request(app).put(`/v1/rip/projecten/${sleutel}/team`).send(body);
  beforeEach(() => {
    store.leesProjectPlanning.mockResolvedValue({ sleutel: 'k', ...leeg, plan: planZonderKopie });
    (db.any as jest.Mock).mockResolvedValue([kan]);
  });

  it.each(['rip-projectleider', 'rip-beheerder', 'infra-planning-beheer'])(
    'is not changed by %s',
    async (rol) => {
      als('infra-projectteam', rol);
      const res = await put({ projectleider: jan });
      expect(res.status).toBe(403);
      expectToMatchOperation(res, 'put', TEAM);
      expect(store.bewaarTeam).not.toHaveBeenCalled();
    }
  );

  it.each(['rip-manager-pb', 'infra-beheerder'])('is changed and logged by %s', async (rol) => {
    als('infra-projectteam', rol);
    const res = await put({ projectleider: jan });
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'put', TEAM);
    expect(res.body.data).toEqual({ sleutel: 'k', projectleider: jan, projectondersteuner: null });
    expect(log.schrijfRegel.mock.calls[0][2]).toMatchObject({
      project: { sleutel: 'k', nummer: '24102', naam: 'Weg' },
      van: null,
      naar: 'projectleider Jan',
    });
  });

  it('refuses someone the board does not know', async () => {
    als('infra-projectteam', 'rip-manager-pb');
    const res = await put({ projectleider: { id: 'x', naam: 'X' } });
    expect(res.status).toBe(422);
    expectToMatchOperation(res, 'put', TEAM);
    expect(store.bewaarTeam).not.toHaveBeenCalled();
  });

  it('refuses half a person and an unknown project', async () => {
    als('infra-projectteam', 'rip-manager-pb');
    const half = await put({ projectleider: { id: 'jan' } });
    expect(half.status).toBe(400);
    expectToMatchOperation(half, 'put', TEAM);
    const weg = await put({ projectleider: jan }, 'x');
    expect(weg.status).toBe(404);
    expectToMatchOperation(weg, 'put', TEAM);
  });
});

describe('the log', () => {
  const get = (query = '') => request(app).get(`/v1/rip/logboek${query}`);

  it('is read per project, in parts of at most 200', async () => {
    const regel = {
      id: 7,
      wanneer: versie.createdAt,
      project: { sleutel: 'k', nummer: '24102', naam: 'Weg' },
      door: jan,
      rol: null,
      actie: 'taak-geclaimd' as const,
      onderwerp: 'Opstellen memo',
      van: null,
      naar: 'Jan',
      reden: null,
      mislukt: false,
    };
    log.leesLogboek.mockResolvedValue([regel, { ...regel, project: null }]);
    const res = await get('?project=k&voor=9&aantal=5000');
    expectToMatchOperation(res, 'get', '/rip/logboek');
    expect(log.leesLogboek).toHaveBeenCalledWith('flevoland', {
      project: 'k',
      voor: 9,
      aantal: 200,
    });
    await get();
    expect(log.leesLogboek).toHaveBeenLastCalledWith('flevoland', {
      project: undefined,
      voor: undefined,
      aantal: 100,
    });
  });

  it.each(['?voor=x', '?aantal=0', '?project=a&project=b'])('refuses %s', async (query) => {
    const res = await get(query);
    expect(res.status).toBe(400);
    expectToMatchOperation(res, 'get', '/rip/logboek');
  });
});
