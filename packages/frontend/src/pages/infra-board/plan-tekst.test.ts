import { describe, expect, it } from 'vitest';
import { PLAN_V1, type PhaseSwimlaneModel, type PlanContent } from '@ronl/shared';
import { duur, metNieuweStap, planWijzigingen, stapGewijzigd, weken } from './plan-tekst';

const model = {
  phaseCode: 'R2.1',
  lanes: [],
  nodes: [{ id: 'A', bpmnId: 'A', kind: 'task', col: 0, row: 0, label: 'Opstellen\nplan' }],
  edges: [],
} as unknown as PhaseSwimlaneModel;
const modellen = new Map([['R2.1', model]]);
const met = (over: Partial<PlanContent>): PlanContent => ({ ...PLAN_V1, ...over });
const wijzig = (nieuw: PlanContent) => planWijzigingen(PLAN_V1, nieuw, modellen);
const [eerste, ...rest] = PLAN_V1.lines;

describe('what differs between two plans', () => {
  it('says nothing about the same plan', () => {
    expect(wijzig(structuredClone(PLAN_V1))).toEqual([]);
    expect(stapGewijzigd(eerste, { ...eerste })).toBe(false);
    expect(stapGewijzigd(undefined, eerste)).toBe(true);
  });

  it.each([
    [{ amount: 1 }, '2.1 Projectplan planvoorbereiding: 4 weken → 1 week'],
    [{ amount: 1, unit: 'd' as const }, '2.1 Projectplan planvoorbereiding: 4 weken → 1 werkdag'],
    [{ name: 'Anders' }, '2.1: “Projectplan planvoorbereiding” heet nu “Anders”'],
    [{ note: undefined }, '2.1 Projectplan planvoorbereiding: opmerking gewijzigd'],
    [{ lag: 2 }, '2.1 Projectplan planvoorbereiding: 0 → 2 werkdagen vrij ervoor'],
    [{ phase: 'R2.2' }, '2.1 Projectplan planvoorbereiding: hoort bij 2.2 in plaats van 2.1'],
  ])('names a change to a step: %j', (deel, tekst) => {
    const l = { ...eerste, ...deel };
    expect(wijzig(met({ lines: [l, ...rest] }))).toEqual([tekst]);
    expect(stapGewijzigd(eerste, l)).toBe(true);
  });

  it('names a step that came or went', () => {
    expect(wijzig(met({ lines: rest }))).toEqual(['2.1 Projectplan planvoorbereiding: verwijderd']);
    const erbij = metNieuweStap(PLAN_V1.lines, '2', 'R2.1', 'x');
    expect(wijzig(met({ lines: erbij }))).toEqual(['2.8 : toegevoegd (1 week)']);
  });

  it('names lead times and exceptions, also for a task whose model is not known', () => {
    expect(
      wijzig(
        met({
          leadTimes: { ...PLAN_V1.leadTimes, overleg: 1 },
          rules: { 'R2.1/A': { days: 9 }, 'R2.2/B': { days: 2 } },
        })
      )
    ).toEqual([
      'Overleg plannen of houden: 3 → 1 werkdag',
      'Taak Opstellen plan (2.1): 5 → 9 werkdagen',
      'Taak B (2.2): uitzondering gewijzigd',
    ]);
    const zelfde = met({ rules: { 'R2.1/A': { kind: 'document', days: 9 } } });
    const omgekeerd = met({ rules: { 'R2.1/A': { days: 9, kind: 'document' } } });
    expect(planWijzigingen(zelfde, omgekeerd, modellen)).toEqual([]);
  });
});

describe('a new step', () => {
  it('goes last in its main phase, in the sub-phase of the step before it', () => {
    const lines = metNieuweStap(PLAN_V1.lines, '3', 'R3.1', 'x');
    const i = lines.findIndex((l) => l.id === '3.6-x');
    expect(lines[i]).toMatchObject({ nr: '3.6', phase: 'R3.2', name: '' });
    expect(lines[i - 1].nr).toBe('3.5');
    expect(lines[i + 1].nr).toBe('4.1');
  });

  it('also fits in a main phase without steps', () => {
    const zonder4 = PLAN_V1.lines.filter((l) => l.nr[0] !== '4');
    const lines = metNieuweStap(zonder4, '4', 'R4.1', 'x');
    const i = lines.findIndex((l) => l.nr === '4.1');
    expect(lines[i].phase).toBe('R4.1');
    expect(lines[i + 1].nr).toBe('5.1');
  });
});

it('writes durations as the team says them', () => {
  expect(weken(668)).toBe('133,6 weken');
  expect(duur({ ...eerste, amount: 10, unit: 'd' })).toBe('10 werkdagen');
});
