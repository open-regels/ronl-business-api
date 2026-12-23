/**
 * Route tests for the case folder template and a project's choice under
 * /v1/rip. Storage and eDOCS are mocked; the structure check is the real one.
 */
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
jest.mock('@middleware/audit.middleware', () => ({ auditLog: jest.fn() }));
const mockConfig = { edocs: { stubMode: false, caseFolderCreateEnabled: false } };
jest.mock('@utils/config', () => ({ config: mockConfig }));
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('@/infra-zaakmap/zaakmap.db', () => ({
  huidigSjabloon: jest.fn(),
  sjabloonVersie: jest.fn(),
  sjabloonVersies: jest.fn(),
  bewaarSjabloon: jest.fn(),
  leesProject: jest.fn(),
  bewaarProjectKeuze: jest.fn(),
}));
const mockFindFolder = jest.fn();
const mockEdocsAccess = jest.fn();
jest.mock('./edocs.access', () => ({
  ripEdocsAccess: (_req: Request, _res: Response, next: NextFunction) => {
    mockEdocsAccess();
    next();
  },
  requireEdocsPrincipal: (_req: Request, _res: Response, next: NextFunction) => next(),
  edocsOf: () => ({ findFolder: mockFindFolder }),
  sendEdocsError: (req: Request, res: Response, _error: unknown, detail: string) =>
    res.status(502).type('application/problem+json').json({
      type: 'about:blank',
      status: 502,
      title: 'Edocs error',
      detail,
      instance: req.originalUrl,
      code: 'EDOCS_ERROR',
    }),
}));

import express from 'express';
import request from 'supertest';
import { versionMiddleware } from '@middleware/version.middleware';
import { auditLog } from '@middleware/audit.middleware';
import { expectToMatchOperation } from '@/openapi/testing/conformance';
import * as zaakmapDb from '@/infra-zaakmap/zaakmap.db';
import zaakmapRouter from './rip-zaakmap.routes';

const db = zaakmapDb as jest.Mocked<typeof zaakmapDb>;
const app = express();
app.use(versionMiddleware);
app.use(express.json());
app.use('/v1/rip', zaakmapRouter);

const at = '2026-12-21T09:00:00.000Z';
const structuur = {
  mappen: [
    { id: 'root', parent: null, code: '', naam: 'Zaakmap' },
    { id: 'f10', parent: 'root', code: '10', naam: 'Projectmanagement' },
  ],
  sjablonen: [
    {
      edocsNummer: '2993896',
      naam: 'Projectplan',
      gebruik: 'R2.1',
      map: 'f10',
      bron: 'infra' as const,
    },
  ],
};
const sjabloon = { versie: 1, door: 'RONL', opmerking: '', createdAt: at, structuur };
const project = {
  projectNummer: '28103',
  keuze: 'sjabloon' as const,
  sjabloonVersie: 1,
  structuur,
  bestaandId: null,
  edocsMapId: null,
  status: 'gekozen' as const,
  melding: null,
  createdAt: at,
  updatedAt: at,
};
const kapot = {
  ...structuur,
  mappen: [{ ...structuur.mappen[0] }, { ...structuur.mappen[1], code: 'x' }],
};

const als = (...roles: string[]) => {
  mockUser = { userId: 'u', tenantId: 'flevoland', displayName: 'Test Infra', roles };
};

beforeEach(() => {
  jest.resetAllMocks();
  als('infra-projectteam');
});

const SJABLOON = '/rip/zaakmap-sjabloon';
const VERSIES = '/rip/zaakmap-sjabloon/versies';
const VERSIE = '/rip/zaakmap-sjabloon/versies/{versie}';
const PROJECT = '/rip/zaakmap/{projectNummer}';

describe('who may use it', () => {
  it.each([
    ['get', '/v1/rip/zaakmap-sjabloon', SJABLOON],
    ['get', '/v1/rip/zaakmap-sjabloon/versies', VERSIES],
    ['get', '/v1/rip/zaakmap-sjabloon/versies/1', VERSIE],
    ['post', '/v1/rip/zaakmap-sjabloon', SJABLOON],
    ['get', '/v1/rip/zaakmap/28103', PROJECT],
    ['put', '/v1/rip/zaakmap/28103', PROJECT],
  ] as const)('%s %s refuses someone outside the Infra team', async (method, url, operation) => {
    als('caseworker');
    const res = await request(app)[method](url);
    expect(res.status).toBe(403);
    expectToMatchOperation(res, method, operation);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('refuses a request without a user', async () => {
    mockUser = undefined;
    expect((await request(app).get('/v1/rip/zaakmap-sjabloon')).status).toBe(403);
  });

  it('says on the current template whether eDOCS is simulated', async () => {
    db.huidigSjabloon.mockResolvedValue(sjabloon);
    for (const [stubMode, create, aanmaken] of [
      [true, false, true],
      [false, false, false],
      [false, true, true],
    ]) {
      mockConfig.edocs = { stubMode, caseFolderCreateEnabled: create };
      const res = await request(app).get('/v1/rip/zaakmap-sjabloon');
      expectToMatchOperation(res, 'get', SJABLOON);
      expect(res.body.data).toEqual({ ...sjabloon, gesimuleerd: stubMode, aanmaken });
    }
  });

  it('lets the project team read the template but not change it', async () => {
    db.huidigSjabloon.mockResolvedValue(sjabloon);
    expect((await request(app).get('/v1/rip/zaakmap-sjabloon')).status).toBe(200);
    const res = await request(app)
      .post('/v1/rip/zaakmap-sjabloon')
      .send({ structuur, basisVersie: 1 });
    expect(res.status).toBe(403);
    expect(db.bewaarSjabloon).not.toHaveBeenCalled();
  });
});

describe('reading the template', () => {
  it('gives the current version of the caller’s organisation', async () => {
    db.huidigSjabloon.mockResolvedValue(sjabloon);
    const res = await request(app).get('/v1/rip/zaakmap-sjabloon');
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'get', SJABLOON);
    expect(res.body.data).toMatchObject(sjabloon);
    expect(db.huidigSjabloon).toHaveBeenCalledWith('flevoland');
  });

  it('is a 404 for an organisation without one', async () => {
    db.huidigSjabloon.mockResolvedValue(null);
    const res = await request(app).get('/v1/rip/zaakmap-sjabloon');
    expect(res.status).toBe(404);
    expectToMatchOperation(res, 'get', SJABLOON);
  });

  it('lists the versions', async () => {
    const versies = [{ versie: 1, door: 'RONL', opmerking: '', createdAt: at }];
    db.sjabloonVersies.mockResolvedValue(versies);
    const res = await request(app).get('/v1/rip/zaakmap-sjabloon/versies');
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'get', VERSIES);
    expect(res.body.data).toEqual(versies);
  });

  it('gives one version with its structure', async () => {
    db.sjabloonVersie.mockResolvedValue(sjabloon);
    const res = await request(app).get('/v1/rip/zaakmap-sjabloon/versies/1');
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'get', VERSIE);
    expect(res.body.data).toEqual(sjabloon);
    expect(db.sjabloonVersie).toHaveBeenCalledWith('flevoland', 1);
  });

  it.each([
    ['9', 404],
    ['0', 400],
    ['een', 400],
  ])('answers version %s with %i', async (versie, status) => {
    db.sjabloonVersie.mockResolvedValue(null);
    const res = await request(app).get(`/v1/rip/zaakmap-sjabloon/versies/${versie}`);
    expect(res.status).toBe(status);
    expectToMatchOperation(res, 'get', VERSIE);
  });

  it.each([new Error('db down'), 'db down'])('is a 500 when the database fails (%p)', async (e) => {
    db.huidigSjabloon.mockRejectedValue(e);
    const res = await request(app).get('/v1/rip/zaakmap-sjabloon');
    expect(res.status).toBe(500);
    expectToMatchOperation(res, 'get', SJABLOON);
    expect(res.body.code).toBe('ZAAKMAP_FAILED');
    expect(JSON.stringify(res.body)).not.toContain('db down');
  });
});

describe('saving the template', () => {
  const post = (body: unknown) =>
    request(app)
      .post('/v1/rip/zaakmap-sjabloon')
      .send(body as object);
  beforeEach(() => als('infra-zaakmap-beheer'));

  it('makes the next version, in the person’s name', async () => {
    db.bewaarSjabloon.mockResolvedValue({ ...sjabloon, versie: 2 });
    const res = await post({ structuur, basisVersie: 1, opmerking: ' Map 90 erbij ' });
    expect(res.status).toBe(201);
    expectToMatchOperation(res, 'post', SJABLOON);
    expect(db.bewaarSjabloon).toHaveBeenCalledWith({
      tenantId: 'flevoland',
      basisVersie: 1,
      structuur,
      door: 'Test Infra',
      opmerking: 'Map 90 erbij',
    });
    expect(auditLog).toHaveBeenCalledWith(
      expect.anything(),
      'rip.zaakmap.template.save',
      'success',
      { versie: 2, mappen: 2, sjablonen: 1 }
    );
  });

  it.each([
    [{ preferredUsername: 'infra' }, 'infra'],
    [{}, 'u'],
  ])('names the person by what the token has (%p)', async (velden, door) => {
    mockUser = { userId: 'u', tenantId: 'flevoland', roles: ['infra-zaakmap-beheer'], ...velden };
    db.bewaarSjabloon.mockResolvedValue({ ...sjabloon, versie: 2 });
    await post({ structuur, basisVersie: 1 });
    expect(db.bewaarSjabloon).toHaveBeenCalledWith(expect.objectContaining({ door }));
  });

  it('is refused when someone else saved a version meanwhile', async () => {
    db.bewaarSjabloon.mockResolvedValue(null);
    const res = await post({ structuur, basisVersie: 1 });
    expect(res.status).toBe(409);
    expectToMatchOperation(res, 'post', SJABLOON);
    expect(res.body.code).toBe('ZAAKMAP_VERSIE_VEROUDERD');
  });

  it('names the folder that makes a structure invalid', async () => {
    const res = await post({ structuur: kapot, basisVersie: 1 });
    expect(res.status).toBe(422);
    expectToMatchOperation(res, 'post', SJABLOON);
    expect(res.body).toMatchObject({ code: 'ZAAKMAP_CODE', item: 'f10' });
    expect(db.bewaarSjabloon).not.toHaveBeenCalled();
  });

  it.each([
    [undefined],
    [{ structuur }],
    [{ structuur, basisVersie: 1.5 }],
    [{ structuur, basisVersie: -1 }],
    [{ structuur, basisVersie: 1, opmerking: 7 }],
    [{ structuur, basisVersie: 1, opmerking: 'x'.repeat(501) }],
  ])('refuses an incomplete request', async (body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expectToMatchOperation(res, 'post', SJABLOON);
  });
});

describe('a project’s choice', () => {
  const put = (body: unknown, nr = '28103') =>
    request(app)
      .put(`/v1/rip/zaakmap/${encodeURIComponent(nr)}`)
      .send(body as object);

  it('is read back', async () => {
    db.leesProject.mockResolvedValue(project);
    const res = await request(app).get('/v1/rip/zaakmap/28103');
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'get', PROJECT);
    expect(db.leesProject).toHaveBeenCalledWith('flevoland', '28103');
  });

  it('is a 404 while there is none', async () => {
    db.leesProject.mockResolvedValue(null);
    const res = await request(app).get('/v1/rip/zaakmap/28103');
    expect(res.status).toBe(404);
    expectToMatchOperation(res, 'get', PROJECT);
  });

  it('copies the template as it stands, without asking eDOCS', async () => {
    db.huidigSjabloon.mockResolvedValue({ ...sjabloon, versie: 4 });
    db.bewaarProjectKeuze.mockResolvedValue(project);
    const res = await put({ keuze: 'sjabloon', structuur: kapot }, ' 28103 ');
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'put', PROJECT);
    expect(db.bewaarProjectKeuze).toHaveBeenCalledWith({
      tenantId: 'flevoland',
      projectNummer: '28103',
      keuze: 'sjabloon',
      sjabloonVersie: 4,
      structuur,
      bestaandId: null,
    });
    expect(mockEdocsAccess).not.toHaveBeenCalled();
  });

  it('stores an adjusted structure after checking it', async () => {
    db.huidigSjabloon.mockResolvedValue(sjabloon);
    db.bewaarProjectKeuze.mockResolvedValue({ ...project, keuze: 'aangepast' });
    const eigen = { mappen: structuur.mappen, sjablonen: [] };
    expect((await put({ keuze: 'aangepast', structuur: eigen })).status).toBe(200);
    expect(db.bewaarProjectKeuze).toHaveBeenCalledWith(
      expect.objectContaining({ keuze: 'aangepast', structuur: eigen })
    );

    const res = await put({ keuze: 'aangepast', structuur: kapot });
    expect(res.status).toBe(422);
    expectToMatchOperation(res, 'put', PROJECT);
    expect(res.body.item).toBe('f10');
    expect(db.bewaarProjectKeuze).toHaveBeenCalledTimes(1);
  });

  it('is a 404 when the organisation has no template', async () => {
    db.huidigSjabloon.mockResolvedValue(null);
    const res = await put({ keuze: 'sjabloon' });
    expect(res.status).toBe(404);
    expectToMatchOperation(res, 'put', PROJECT);
  });

  it('links an existing folder after looking it up as the caller', async () => {
    mockFindFolder.mockResolvedValue({ id: '3317829', name: '28103 Houtribweg' });
    db.bewaarProjectKeuze.mockResolvedValue({
      ...project,
      keuze: 'bestaand',
      sjabloonVersie: null,
      structuur: null,
      bestaandId: '3317829',
    });
    const res = await put({ keuze: 'bestaand', bestaandId: ' 3317829 ' });
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'put', PROJECT);
    expect(mockEdocsAccess).toHaveBeenCalled();
    expect(mockFindFolder).toHaveBeenCalledWith('3317829');
    expect(db.bewaarProjectKeuze).toHaveBeenCalledWith(
      expect.objectContaining({ keuze: 'bestaand', structuur: null, bestaandId: '3317829' })
    );
  });

  it('refuses a number that is no folder in eDOCS', async () => {
    mockFindFolder.mockResolvedValue(null);
    const res = await put({ keuze: 'bestaand', bestaandId: '1' });
    expect(res.status).toBe(422);
    expectToMatchOperation(res, 'put', PROJECT);
    expect(res.body.code).toBe('ZAAKMAP_BESTAAND_ONBEKEND');
    expect(db.bewaarProjectKeuze).not.toHaveBeenCalled();
  });

  it('says so when eDOCS cannot be asked', async () => {
    mockFindFolder.mockRejectedValue(new Error('timeout'));
    const res = await put({ keuze: 'bestaand', bestaandId: '1' });
    expect(res.status).toBe(502);
    expectToMatchOperation(res, 'put', PROJECT);
  });

  it('is final once the project has its case folder', async () => {
    db.huidigSjabloon.mockResolvedValue(sjabloon);
    db.bewaarProjectKeuze.mockResolvedValue(null);
    const res = await put({ keuze: 'sjabloon' });
    expect(res.status).toBe(409);
    expectToMatchOperation(res, 'put', PROJECT);
    expect(res.body.code).toBe('ZAAKMAP_VASTGELEGD');
  });

  it.each([
    [undefined, '28103'],
    [{ keuze: 'iets' }, '28103'],
    [{ keuze: 'bestaand' }, '28103'],
    [{ keuze: 'bestaand', bestaandId: '12a' }, '28103'],
    [{ keuze: 'sjabloon' }, '   '],
    [{ keuze: 'sjabloon' }, 'x'.repeat(65)],
    [{ keuze: 'sjabloon' }, 'a\nb'],
  ])('refuses %p for %p', async (body, nr) => {
    const res = await put(body, nr);
    expect(res.status).toBe(400);
    expectToMatchOperation(res, 'put', PROJECT);
  });
});
