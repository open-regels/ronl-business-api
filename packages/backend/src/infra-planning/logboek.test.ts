/** The log, and starting a project: the audit log's database is mocked. */
const mockInsert = jest.fn();
jest.mock('@services/audit.service', () => {
  const db = { none: jest.fn(), any: jest.fn(), tx: jest.fn() };
  return { db, insertAuditLog: (...a: unknown[]) => mockInsert(...a) };
});
const mockConfig = { audit: { includeIp: true } };
jest.mock('@utils/config', () => ({ config: mockConfig }));
const mockError = jest.fn();
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: mockError, debug: jest.fn() }),
}));
jest.mock('./planning.db', () => ({ maakProject: jest.fn(), verwijderProject: jest.fn() }));

import type { Request } from 'express';
import { db } from '@services/audit.service';
import { leesLogboek, metLogregel, persoonVan, rolIn, type NieuweRegel } from './logboek';
import { maakProject, verwijderProject } from './planning.db';
import { startProject, teamTekst } from './project-start';

const m = db as unknown as Record<'none' | 'any' | 'tx', jest.Mock>;
const maak = maakProject as jest.Mock;
const verwijder = verwijderProject as unknown as jest.Mock;
const req = {
  user: { userId: 'u1', tenantId: 'flevoland', displayName: 'Jan', roles: ['rip-projectleider'] },
  auth: { ipAddress: '1.2.3.4', userAgent: 'x', requestId: 'r' },
} as unknown as Request;
const regel: NieuweRegel = {
  actie: 'taak-geclaimd',
  project: { sleutel: 'k', nummer: '24102', naam: 'Weg' },
  onderwerp: 'Opstellen memo',
  rol: null,
  naar: 'Jan',
  taskId: 't1',
};

beforeEach(() => {
  jest.resetAllMocks();
  mockConfig.audit.includeIp = true;
  mockInsert.mockResolvedValue(7);
  m.none.mockResolvedValue(null);
  m.tx.mockImplementation((doe: (t: unknown) => unknown) => doe(db));
  verwijder.mockResolvedValue(null);
});

describe('metLogregel', () => {
  it('saves the line before the change', async () => {
    const doe = jest.fn(async () => {
      expect(mockInsert).toHaveBeenCalledTimes(1);
      return 'klaar';
    });
    expect(await metLogregel(req, regel, doe)).toBe('klaar');
    expect(mockInsert.mock.calls[0][1]).toMatchObject({
      tenantId: 'flevoland',
      userId: 'u1',
      action: 'rip.taak-geclaimd',
      resourceId: 'k',
      result: 'success',
      ipAddress: '1.2.3.4',
      details: { onderwerp: 'Opstellen memo', naar: 'Jan', taskId: 't1', doorNaam: 'Jan' },
    });
    expect(m.none).not.toHaveBeenCalled();
  });

  it('makes no change when the line cannot be saved', async () => {
    mockInsert.mockRejectedValue(new Error('db down'));
    const doe = jest.fn();
    await expect(metLogregel(req, regel, doe)).rejects.toThrow('db down');
    expect(doe).not.toHaveBeenCalled();
  });

  it.each([new Error('engine down'), 'engine down'])(
    'marks the line when the engine refuses with %p',
    async (fout) => {
      await expect(metLogregel(req, regel, () => Promise.reject(fout))).rejects.toBe(fout);
      expect(m.none).toHaveBeenCalledWith(expect.stringContaining('UPDATE audit_logs'), [
        7,
        'engine down',
      ]);
    }
  );

  it.each([new Error('db down'), 'db down'])(
    'reports the engine error, also when marking fails with %p',
    async (fout) => {
      m.none.mockRejectedValue(fout);
      const engine = new Error('engine down');
      await expect(metLogregel(req, regel, () => Promise.reject(engine))).rejects.toBe(engine);
      expect(mockError).toHaveBeenCalledWith(expect.any(String), { id: 7, error: 'db down' });
    }
  );

  it('leaves the address out when the audit log may not hold it', async () => {
    mockConfig.audit.includeIp = false;
    await metLogregel(req, regel, async () => null);
    expect(mockInsert.mock.calls[0][1].ipAddress).toBeUndefined();
  });
});

describe('who acted', () => {
  it('goes by the name the token has', () => {
    const met = (user?: object) => persoonVan({ user } as unknown as Request).naam;
    expect(met({ userId: 'u', preferredUsername: 'jan', displayName: 'Jan' })).toBe('Jan');
    expect(met({ userId: 'u', preferredUsername: 'jan' })).toBe('jan');
    expect(met({ userId: 'u' })).toBe('u');
    expect(met()).toBe('');
  });

  it('is named with the role that gives the right', () => {
    const team = { projectleider: 'jan', projectondersteuner: 'els' };
    const u = (id: string, ...roles: string[]) => ({ id, roles });
    expect(rolIn(u('jan', 'rip-projectleider', 'rip-manager-pb'), team)).toBe('projectleider');
    expect(rolIn(u('els', 'rip-projectondersteuner'), team)).toBe('projectondersteuner');
    expect(rolIn(u('x', 'rip-projectleider', 'rip-manager-pb'), team)).toBe(
      'managerProjectbeheersing'
    );
    expect(rolIn(u('x', 'infra-beheerder'), team)).toBe('bordbeheerder');
    expect(rolIn(u('x', 'rip-beheerder'), team)).toBeNull();
  });
});

describe('leesLogboek', () => {
  it('returns the lines as the board shows them', async () => {
    const rij = {
      id: 7,
      timestamp: new Date('2026-12-21T09:00:00Z'),
      user_id: 'u1',
      action: 'rip.taak-geclaimd',
      result: 'success',
      details: { ...regel, doorNaam: 'Jan' },
    };
    const kaal = { ...rij, id: 6, result: 'error', details: { ...rij.details, naar: undefined } };
    m.any.mockResolvedValue([rij, kaal]);
    const [eerste, tweede] = await leesLogboek('flevoland', { project: 'k', voor: 9, aantal: 5 });
    expect(eerste).toEqual({
      id: 7,
      wanneer: '2026-12-21T09:00:00.000Z',
      project: regel.project,
      door: { id: 'u1', naam: 'Jan' },
      rol: null,
      actie: 'taak-geclaimd',
      onderwerp: 'Opstellen memo',
      van: null,
      naar: 'Jan',
      reden: null,
      mislukt: false,
    });
    expect(tweede).toMatchObject({ naar: null, mislukt: true });
    expect(m.any.mock.calls[0][1]).toEqual({
      tenantId: 'flevoland',
      project: 'k',
      voor: 9,
      aantal: 5,
    });
    await leesLogboek('flevoland', { aantal: 5 });
    expect(m.any.mock.calls[1][1]).toMatchObject({ project: null, voor: null });
  });
});

describe('startProject', () => {
  const team = {
    projectleider: { id: 'u1', naam: 'Jan' },
    projectondersteuner: { id: 'u2', naam: 'Els' },
  };
  const project = { sleutel: 'k', nummer: '24102', naam: 'Weg', team };

  it('stores the project and the line, then starts the process', async () => {
    maak.mockResolvedValue({ versie: 3 });
    expect(await startProject(req, project, async () => 'gestart')).toBe('gestart');
    expect(maak).toHaveBeenCalledWith(db, 'flevoland', 'k', team);
    expect(mockInsert.mock.calls[0][1].details).toMatchObject({
      onderwerp: 'Standaardplanning versie 3',
      naar: 'projectleider Jan, projectondersteuner Els',
      rol: 'projectleider',
    });
  });

  it('does not start when the line cannot be saved', async () => {
    mockInsert.mockRejectedValue(new Error('db down'));
    const start = jest.fn();
    await expect(startProject(req, project, start)).rejects.toThrow('db down');
    expect(start).not.toHaveBeenCalled();
  });

  it('removes the project again when the process did not start', async () => {
    maak.mockResolvedValue({ versie: 3 });
    const fout = new Error('engine down');
    await expect(startProject(req, project, () => Promise.reject(fout))).rejects.toBe(fout);
    expect(verwijder).toHaveBeenCalledWith(db, 'flevoland', 'k');
    for (const weigering of [new Error('db down'), 'db down']) {
      verwijder.mockRejectedValue(weigering);
      await expect(startProject(req, project, () => Promise.reject(fout))).rejects.toBe(fout);
      expect(mockError).toHaveBeenCalledWith(expect.any(String), {
        sleutel: 'k',
        error: 'db down',
      });
    }
  });

  it('keeps a project that was there already', async () => {
    maak.mockResolvedValue(null);
    await expect(
      startProject(req, project, () => Promise.reject(new Error('x')))
    ).rejects.toThrow();
    expect(verwijder).not.toHaveBeenCalled();
    expect(mockInsert.mock.calls[0][1].details.onderwerp).toBe('R2.1 opnieuw gestart');
  });

  it('writes nothing about an empty team', () => {
    expect(teamTekst({ projectleider: null, projectondersteuner: null })).toBeNull();
  });
});
