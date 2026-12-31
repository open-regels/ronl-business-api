/** Unit tests for the planning tables. The pg db is mocked. */
jest.mock('@services/audit.service', () => ({
  db: { none: jest.fn(), oneOrNone: jest.fn(), any: jest.fn() },
}));
const mockWarn = jest.fn();
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: mockWarn, error: jest.fn(), debug: jest.fn() }),
}));

import { PLAN_V1, type LiveProject, type Position } from '@ronl/shared';
import { db, type Queryable } from '@services/audit.service';
import {
  alleProjecten,
  bewaarTeam,
  eigenDeadlines,
  huidigePlanning,
  initPlanningDb,
  leesProjectPlanning,
  maakProject,
  PLAN_ZONDER_KOPIE,
  planningVersies,
  publiceerPlanning,
  verwijderProject,
  zetEigenDeadline,
} from './planning.db';

const m = db as unknown as Record<'none' | 'oneOrNone' | 'any', jest.Mock>;
const t = db as unknown as Queryable;
const at = new Date('2026-12-21T09:00:00Z');
const rij = {
  versie: 2,
  inhoud: PLAN_V1,
  door: 'Bea',
  aanleiding: 'Correctie',
  toelichting: 'x',
  toepassen_op: 'lopend',
  created_at: at,
};
const live = (key: string, pos: Position) => ({ key, pos }) as LiveProject;

beforeEach(() => {
  mockWarn.mockReset();
  for (const f of Object.values(m)) f.mockReset();
  m.any.mockResolvedValue([]);
});

describe('initPlanningDb', () => {
  it('creates the tables and seeds version 1, never overwriting it', async () => {
    await initPlanningDb();
    const [create, seed] = m.none.mock.calls;
    for (const tabel of [
      'rip_planning_versies',
      'rip_project',
      'rip_eigen_deadline',
      'rip_bordgebruiker',
    ])
      expect(create[0]).toContain(`CREATE TABLE IF NOT EXISTS ${tabel}`);
    expect(seed[0]).toContain('DO NOTHING');
    expect(seed[1]).toEqual(['flevoland', JSON.stringify(PLAN_V1)]);
  });

  it.each([new Error('db down'), 'db down'])('does not stop the server on %p', async (err) => {
    m.none.mockRejectedValue(err);
    await expect(initPlanningDb()).resolves.toBeUndefined();
    expect(mockWarn).toHaveBeenCalledWith(expect.any(String), { error: 'db down' });
  });
});

describe('versions', () => {
  const versie = {
    versie: 2,
    inhoud: PLAN_V1,
    door: 'Bea',
    aanleiding: 'Correctie',
    toelichting: 'x',
    toepassenOp: 'lopend',
    createdAt: at.toISOString(),
  };

  it('reads the current one and all of them', async () => {
    m.oneOrNone.mockResolvedValueOnce(rij).mockResolvedValueOnce(null);
    expect(await huidigePlanning('flevoland')).toEqual(versie);
    expect(await huidigePlanning('utrecht')).toBeNull();
    m.any.mockResolvedValue([rij]);
    expect(await planningVersies('flevoland')).toEqual([versie]);
  });

  const invoer = {
    tenantId: 'flevoland',
    basisVersie: 1,
    inhoud: { ...PLAN_V1, leadTimes: { overleg: 9, document: 9, overig: 9 } },
    door: 'Bea',
    aanleiding: 'Correctie',
    toelichting: 'x',
    toepassenOp: 'lopend' as const,
    projecten: [] as LiveProject[],
  };

  it('publishes nothing when someone else was first', async () => {
    m.oneOrNone.mockResolvedValue(null);
    expect(await publiceerPlanning(t, invoer)).toBeNull();
    expect(m.none).not.toHaveBeenCalled();
  });

  it('leaves running projects alone for new projects only', async () => {
    m.oneOrNone.mockResolvedValue(rij);
    const uit = await publiceerPlanning(t, { ...invoer, toepassenOp: 'nieuw' });
    expect(uit).toEqual({ versie, bijgewerkt: [] });
    expect(m.none).not.toHaveBeenCalled();
  });

  it('changes running projects from where they are, and not the finished ones', async () => {
    m.oneOrNone.mockResolvedValue(rij);
    m.any.mockImplementation(async (sql: string) =>
      sql.includes('rip_project')
        ? [
            { sleutel: 'met-kopie', plan: { ...PLAN_ZONDER_KOPIE, version: 1 } },
            { sleutel: 'net-gestart', plan: PLAN_ZONDER_KOPIE },
          ]
        : []
    );
    const uit = await publiceerPlanning(t, {
      ...invoer,
      projecten: [
        live('met-kopie', { current: 'R2.2', state: 'loopt' }),
        live('zonder-kopie', { current: 'R2.3', state: 'wachtend' }),
        live('klaar', { current: 'R6.1', state: 'afgerond' }),
      ],
    });
    expect(uit?.bijgewerkt).toEqual(['met-kopie', 'zonder-kopie', 'net-gestart']);
    const begonnen = m.none.mock.calls.map(([, [, sleutel, plan]]) => [
      sleutel,
      Object.keys(JSON.parse(plan).startedLeadTimes),
    ]);
    expect(begonnen).toEqual([
      ['met-kopie', ['R2.1', 'R2.2']],
      ['zonder-kopie', ['R2.1', 'R2.2', 'R2.3']],
      ['net-gestart', ['R2.1']],
    ]);
  });
});

describe('projects', () => {
  const jan = { id: 'u1', naam: 'Jan' };
  const team = { projectleider: jan, projectondersteuner: null };

  it('counts with version 1 and nobody for a project that is not stored', async () => {
    m.oneOrNone.mockResolvedValue(null);
    expect(await leesProjectPlanning('flevoland', 'k')).toEqual({
      sleutel: 'k',
      projectleider: null,
      projectondersteuner: null,
      plan: PLAN_ZONDER_KOPIE,
    });
    const bewaard = { sleutel: 'k', ...team, plan: PLAN_ZONDER_KOPIE };
    m.oneOrNone.mockResolvedValue(bewaard);
    expect(await leesProjectPlanning('flevoland', 'k')).toBe(bewaard);
    m.any.mockResolvedValue([bewaard]);
    expect(await alleProjecten('flevoland')).toEqual([bewaard]);
  });

  it('gives a new project a copy of the current version', async () => {
    m.oneOrNone.mockResolvedValueOnce(rij).mockResolvedValueOnce({ sleutel: 'k' });
    expect(await maakProject(t, 'flevoland', 'k', team)).toEqual({ versie: 2 });
    const waarden = m.oneOrNone.mock.calls[1][1];
    expect(waarden.slice(2, 4)).toEqual([JSON.stringify(jan), null]);
    expect(JSON.parse(waarden[4])).toEqual({ version: 2, ...PLAN_V1 });
  });

  it('keeps what is stored when the project exists, and starts without a plan too', async () => {
    m.oneOrNone.mockResolvedValue(null);
    expect(await maakProject(t, 'utrecht', 'k', team)).toBeNull();
    expect(JSON.parse(m.oneOrNone.mock.calls[1][1][4])).toEqual(PLAN_ZONDER_KOPIE);
  });

  it('saves a team without touching the plan, and removes a project', async () => {
    await bewaarTeam(t, 'flevoland', 'k', team);
    const [sql] = m.none.mock.calls[0];
    expect(sql.split('DO UPDATE')[1]).not.toContain('plan');
    await verwijderProject(t, 'flevoland', 'k');
    expect(m.none).toHaveBeenLastCalledWith(expect.stringContaining('DELETE'), ['flevoland', 'k']);
  });
});

describe('own deadlines', () => {
  it('lists them by task', async () => {
    m.any.mockResolvedValue([{ task_id: 't1', datum: '2026-12-22' }]);
    expect(await eigenDeadlines('flevoland')).toEqual({ t1: '2026-12-22' });
  });

  it('sets or removes one, and says what it was', async () => {
    m.oneOrNone.mockResolvedValueOnce(null).mockResolvedValueOnce({ datum: '2026-12-22' });
    expect(await zetEigenDeadline(t, 'flevoland', 't1', '2026-12-22')).toBeNull();
    expect(m.none.mock.calls[0][0]).toContain('INSERT');
    expect(await zetEigenDeadline(t, 'flevoland', 't1', null)).toBe('2026-12-22');
    expect(m.none.mock.calls[1][0]).toContain('DELETE');
  });
});
