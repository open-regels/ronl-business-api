import { PLAN_V1 } from '@ronl/shared';
import { leesPlanInhoud, leesTeam } from './invoer';

const metStap = (deel: Record<string, unknown>) => ({
  ...PLAN_V1,
  lines: PLAN_V1.lines.map((l, i) => (i === 1 ? { ...l, ...deel } : l)),
});

describe('leesPlanInhoud', () => {
  it('takes version 1 as it is', () => {
    expect(leesPlanInhoud(PLAN_V1)).toEqual({ ok: true, waarde: PLAN_V1 });
  });

  it('keeps known fields only', () => {
    const uit = leesPlanInhoud({
      ...metStap({ extra: 1 }),
      startedLeadTimes: { 'R2.1': {} },
      rules: { 'R2.1/Task_A': { kind: 'overleg', days: 4, extra: 1 }, 'R2.1/Task_B': {} },
    });
    expect(uit).toEqual({
      ok: true,
      waarde: {
        ...PLAN_V1,
        rules: { 'R2.1/Task_A': { kind: 'overleg', days: 4 }, 'R2.1/Task_B': {} },
      },
    });
  });

  it.each([
    ['no object', null],
    ['no steps', { ...PLAN_V1, lines: [] }],
    ['a step that is no object', { ...PLAN_V1, lines: ['x'] }],
    ['a step without an id', metStap({ id: '' })],
    ['a name that is no text', metStap({ name: 3 })],
    ['a step without a name', metStap({ name: ' ' })],
    ['a duration of nothing', metStap({ amount: 0 })],
    ['an endless duration', metStap({ amount: 1e9 })],
    ['an unknown unit', metStap({ unit: 'm' })],
    ['a negative gap', metStap({ lag: -1 })],
    ['an unknown sub-phase', metStap({ phase: 'R9.1' })],
    ['a remark that is no text', metStap({ note: 3 })],
    ['a step twice', metStap({ id: '2.1' })],
    ['a step in an earlier sub-phase', metStap({ phase: 'R6.1' })],
    ['a missing lead time', { ...PLAN_V1, leadTimes: { overleg: 3, document: 5 } }],
    ['a rule for no task', { ...PLAN_V1, rules: { 'R2.1': { days: 3 } } }],
    ['a rule for an unknown sub-phase', { ...PLAN_V1, rules: { 'R9.1/a': { days: 3 } } }],
    ['a rule that is no object', { ...PLAN_V1, rules: { 'R2.1/a': 3 } }],
    ['a rule with an unknown kind', { ...PLAN_V1, rules: { 'R2.1/a': { kind: 'x' } } }],
    ['a rule with no days', { ...PLAN_V1, rules: { 'R2.1/a': { days: 0 } } }],
    [
      'too many rules',
      {
        ...PLAN_V1,
        rules: Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`R2.1/t${i}`, {}])),
      },
    ],
  ])('refuses %s', (_wat, x) => {
    expect(leesPlanInhoud(x)).toEqual({ ok: false, melding: expect.any(String) });
  });
});

describe('leesTeam', () => {
  it('takes two people, one, or nobody', () => {
    const jan = { id: 'u1', naam: 'Jan' };
    expect(leesTeam({ projectleider: jan, projectondersteuner: null })).toEqual({
      ok: true,
      waarde: { projectleider: jan, projectondersteuner: null },
    });
    expect(leesTeam(undefined)).toEqual({
      ok: true,
      waarde: { projectleider: null, projectondersteuner: null },
    });
  });

  it.each(['Jan', { id: 'u1' }, { id: '', naam: 'Jan' }, { id: 'u1', naam: 'Jan\n' }])(
    'refuses %p as a person',
    (wie) => {
      expect(leesTeam({ projectleider: wie }).ok).toBe(false);
      expect(leesTeam({ projectondersteuner: wie }).ok).toBe(false);
    }
  );
});
