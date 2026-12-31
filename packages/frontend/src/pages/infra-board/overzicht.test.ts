import { describe, expect, it } from 'vitest';
import { PLAN_V1, type PhaseSwimlaneModel, type Position, type RipOpenTask } from '@ronl/shared';
import type { BordProject } from './bord-project';
import { getMockPortfolio } from './infra-board.data';
import { gereed, overzichtRijen, voorbeeldRuns } from './overzicht';

const NU = new Date('2026-06-15T10:00:00Z'); // a Monday
const VANDAAG = new Date(2026, 5, 15);
const model = {
  phaseCode: 'R2.1',
  lanes: [{ key: 'pl', label: 'Projectleider', candidateGroups: [] }],
  nodes: [{ id: 'A', bpmnId: 'A', kind: 'task', col: 0, row: 0, label: 'A' }],
  edges: [],
} as unknown as PhaseSwimlaneModel;
const live = (over: Partial<BordProject> = {}): BordProject => ({
  ref: { nr: '1', instanceId: 'pi' },
  naam: 'Een',
  pos: { current: 'R2.1', state: 'loopt' },
  runs: [{ code: 'R2.1', instanceId: 'pi', start: new Date(2026, 5, 12) }],
  sleutel: 'k',
  team: { projectleider: null, projectondersteuner: null },
  plan: { version: 1, ...PLAN_V1 },
  ...over,
});
const taak = (id: string, processInstanceId = 'pi'): RipOpenTask => ({
  id,
  name: id,
  assignee: null,
  created: '2026-06-12T09:00:00Z',
  processInstanceId,
  taskDefinitionKey: 'A',
});
const rij = (project: BordProject, over: Partial<Parameters<typeof overzichtRijen>[0]> = {}) =>
  overzichtRijen({
    live: [project],
    voorbeelden: [],
    openTaken: [taak('t1'), taak('t2'), taak('ander', 'pi-x')],
    modellen: new Map([['R2.1', model]]),
    eigenDeadlines: {},
    nu: NU,
    ...over,
  })[0];
const gestart = (maand: number) =>
  live({ runs: [{ code: 'R2.1', instanceId: 'pi', start: new Date(2026, maand, 1) }] });

describe('a live project', () => {
  it('counts its own open tasks, whoever they are for, with the first deadline', () => {
    const r = rij(live());
    expect(r.open).toMatchObject({ aantal: 2, teLaat: 0 });
    expect(r.status).toBe('ok');
    expect(r.open!.eerste! > VANDAAG).toBe(true);
    // Someone's own, earlier deadline counts for them.
    const eigen = rij(live(), { eigenDeadlines: { t2: '2026-06-16' } });
    expect(eigen.open!.eerste).toEqual(new Date(2026, 5, 16));
    expect(eigen.status).toBe('soon');
  });

  it('is late when a task is, and says how many', () => {
    const r = rij(gestart(0));
    expect(r.open!.teLaat).toBe(2);
    expect(r.status).toBe('late');
  });

  it('claims no status when the tasks, a model or the plan are not known', () => {
    expect(rij(live(), { openTaken: null })).toMatchObject({ open: null, status: null });
    expect(rij(live(), { modellen: new Map() }).status).toBeNull();
    const zonderPlan = rij(live({ plan: null }));
    expect(zonderPlan).toMatchObject({
      schema: [],
      status: null,
      open: { aantal: 2, eerste: null },
    });
    expect(gereed(zonderPlan)).toBeNull();
  });

  it('is late all the same when its sub-phase has overrun', () => {
    expect(rij(gestart(0), { openTaken: null }).status).toBe('late');
  });

  it('waits, or is finished', () => {
    const runs = [
      { code: 'R2.1', instanceId: 'pi', start: new Date(2026, 4, 1), end: new Date(2026, 5, 1) },
    ];
    expect(
      rij(live({ runs, pos: { current: 'R2.1', state: 'wachtend' } }), { openTaken: [] }).status
    ).toBe('waiting');
    const klaar = live({
      runs: [{ ...runs[0], code: 'R6.1' }],
      pos: { current: 'R6.1', state: 'afgerond' },
    });
    const r = rij(klaar, { openTaken: null });
    expect(r.status).toBe('done');
    expect(gereed(r)).toEqual(new Date(2026, 5, 1));
  });
});

describe('an example project', () => {
  const voorbeeld = (nr: string, pos: Position) =>
    live({ ref: { nr }, sleutel: null, plan: null, runs: [], pos });

  it.each([
    [{ current: 'R3.1', state: 'loopt' } as Position, false, 'current'],
    [{ current: 'R3.1', state: 'wachtend' } as Position, false, 'done'],
  ])('is today where its data says it is: %o', (pos, teLaat, staat) => {
    const runs = voorbeeldRuns('24102', pos, teLaat, VANDAAG);
    expect(runs.map((r) => r.code)).toEqual(['R2.1', 'R2.2', 'R2.3', 'R2.4', 'R3.1']);
    runs.forEach((r, i) => {
      expect(r.start <= (r.end ?? VANDAAG)).toBe(true);
      expect(!r.end || r.end < VANDAAG).toBe(true);
      if (i) expect(runs[i - 1].end! < r.start).toBe(true);
    });
    expect(voorbeeldRuns('24102', pos, teLaat, VANDAAG)).toEqual(runs);
    const [r] = overzichtRijen({
      live: [],
      voorbeelden: [voorbeeld('x', pos)],
      openTaken: [],
      modellen: new Map(),
      eigenDeadlines: {},
      nu: NU,
    });
    expect(r.schema.find((s) => s.code === 'R3.1')!.state).toBe(staat);
    expect(r).toMatchObject({
      voorbeeld: true,
      open: null,
      status: staat === 'done' ? 'waiting' : 'ok',
    });
  });

  it('is late exactly when its example data has it in the red', () => {
    const lopend = getMockPortfolio().filter((m) => m.ripPhaseState === 'wip');
    const rijen = overzichtRijen({
      live: [],
      voorbeelden: lopend.map((m) => voorbeeld(m.nr, { current: m.ripPhaseCode, state: 'loopt' })),
      openTaken: [],
      modellen: new Map(),
      eigenDeadlines: {},
      nu: NU,
    });
    expect(rijen.filter((r) => r.status === 'late').map((r) => r.project.ref.nr)).toEqual(
      lopend.filter((m) => m.health === 'rood').map((m) => m.nr)
    );
  });
});
