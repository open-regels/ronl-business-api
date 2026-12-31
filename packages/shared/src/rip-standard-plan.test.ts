import { describe, expect, it } from 'vitest';
import type { PhaseSwimlaneModel, SwimNode } from './rip-swimlane';
import { RIP_PHASE_KEYS } from './rip-phases';
import {
  addWorkdays,
  applyToRunning,
  calendarDay,
  checkOwnDeadline,
  checkPlan,
  EXCEL_LINES,
  finishOf,
  firstWorkday,
  isoDay,
  isRework,
  parseDay,
  milestoneOf,
  phaseDays,
  PLAN_V1,
  planDates,
  planTasks,
  taskDays,
  taskDeadline,
  taskKind,
  totalDays,
  type PlanContent,
  type PlanLine,
} from './rip-standard-plan';

const day = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const iso = (d: Date): string =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

const node = (id: string, label: string, more: Partial<SwimNode> = {}): SwimNode => ({
  id,
  bpmnId: id,
  kind: 'task',
  col: 0,
  row: 0,
  label,
  ...more,
});
const model = (
  nodes: SwimNode[],
  edges: [string, string, boolean?][],
  phaseCode = 'R6.1'
): PhaseSwimlaneModel => ({
  phaseCode,
  lanes: [],
  nodes,
  edges: edges.map(([from, to, back]) => ({ from, to, ...(back ? { back } : {}) })),
});

/** Start and finish of every step in StandaardRIPplanning_V2.xlsx (columns B and D). */
const EXCEL: [nr: string, from: string, to: string][] = [
  ['2.1', '2025-05-27', '2025-06-23'],
  ['2.2', '2025-06-24', '2025-09-15'],
  ['2.3', '2025-09-16', '2025-10-27'],
  ['2.4', '2025-10-28', '2025-11-10'],
  ['2.5', '2025-11-11', '2026-01-19'],
  ['2.6', '2026-01-20', '2026-02-16'],
  ['2.7', '2026-02-17', '2026-03-02'],
  ['3.1', '2026-03-03', '2026-03-16'],
  ['3.2', '2026-03-17', '2026-04-13'],
  ['3.3', '2026-04-14', '2026-06-08'],
  ['3.4', '2026-06-09', '2026-07-06'],
  ['3.5', '2026-07-07', '2026-07-20'],
  ['4.1', '2026-07-21', '2026-08-17'],
  ['4.2', '2026-08-18', '2026-12-07'],
  ['5.1', '2026-12-09', '2027-02-02'],
  ['5.2', '2027-02-04', '2027-04-28'],
  ['5.3', '2027-04-30', '2027-10-28'],
  ['6.1', '2027-10-29', '2027-12-16'],
];

describe('version 1 of the plan', () => {
  it('gives every start and finish in the Excel for a project started on 27 May 2025', () => {
    const got = planDates(PLAN_V1.lines, day('2025-05-27')).map((x) => [
      x.line.nr,
      iso(x.from),
      iso(x.to),
    ]);
    expect(got).toEqual(EXCEL);
  });

  it('can be published as it is', () => {
    expect(
      checkPlan(
        PLAN_V1.lines,
        RIP_PHASE_KEYS.map((p) => p.code)
      )
    ).toBeNull();
  });

  it('has a step for every sub-phase except R5.3', () => {
    const without = RIP_PHASE_KEYS.filter((p) => phaseDays(PLAN_V1.lines, p.code) === null);
    expect(without.map((p) => p.code)).toEqual(['R5.3']);
  });
});

describe('days', () => {
  it('counts Monday to Friday, public holidays included', () => {
    expect(iso(addWorkdays(day('2026-12-24'), 1))).toBe('2026-12-25');
    expect(iso(addWorkdays(day('2026-12-25'), 1))).toBe('2026-12-28');
    expect(iso(addWorkdays(day('2026-12-28'), -1))).toBe('2026-12-25');
  });

  it('is not shifted by the change to or from summer time', () => {
    expect(iso(addWorkdays(day('2026-03-27'), 1))).toBe('2026-03-30');
    expect(iso(addWorkdays(day('2026-10-23'), 1))).toBe('2026-10-26');
    expect(addWorkdays(day('2026-03-27'), 1).getHours()).toBe(0);
  });

  it('counts work that starts in a weekend from the Monday', () => {
    expect(iso(firstWorkday(day('2026-12-19')))).toBe('2026-12-21');
    expect(iso(finishOf(day('2026-12-19'), 5))).toBe('2026-12-25');
    expect(iso(finishOf(day('2026-12-21'), 5))).toBe('2026-12-25');
    expect(iso(planDates(PLAN_V1.lines, day('2026-12-20'))[0].from)).toBe('2026-12-21');
  });

  it('takes the Dutch calendar day of an engine timestamp, winter and summer', () => {
    expect(iso(calendarDay('2026-12-15T23:30:00.000+0000'))).toBe('2026-12-16');
    expect(iso(calendarDay('2026-12-15T22:30:00.000+0000'))).toBe('2026-12-15');
    expect(iso(calendarDay('2026-07-15T22:30:00.000+0000'))).toBe('2026-07-16');
  });
});

describe('isoDay and parseDay', () => {
  it('write and read the same day', () => {
    expect(isoDay(day('2026-03-29'))).toBe('2026-03-29');
    expect(parseDay('2026-03-29')).toEqual(day('2026-03-29'));
  });
  it('refuse what is no existing day', () => {
    for (const x of ['2026-02-30', '2026-2-3', 'morgen', '', null, 20260203])
      expect(parseDay(x)).toBeNull();
  });
});

describe('checkPlan', () => {
  const ladder = RIP_PHASE_KEYS.map((p) => p.code);
  const change = (nr: string, part: Partial<PlanLine>) =>
    EXCEL_LINES.map((l) => (l.nr === nr ? { ...l, ...part } : l));

  it('refuses a step without a name or a valid duration', () => {
    expect(checkPlan(change('2.2', { name: ' ' }), ladder)).toMatch('Stap 2.2');
    expect(checkPlan(change('2.2', { amount: 0 }), ladder)).toMatch('geldige duur');
    expect(checkPlan(change('2.2', { amount: 1.5 }), ladder)).toMatch('geldige duur');
  });

  it('refuses a step linked to an earlier sub-phase than the one before it', () => {
    expect(checkPlan(change('3.1', { phase: 'R2.1' }), ladder)).toMatch('Stap 3.1');
  });
});

describe('taskKind and taskDays', () => {
  it('reads a meeting and a document from the name or the documents', () => {
    expect(taskKind(node('a', 'Organiseren\nPSU'))).toBe('overleg');
    expect(taskKind(node('a', 'Opstellen memo'))).toBe('document');
    expect(taskKind(node('a', 'Toetsen', { docs: ['Bevindingen'] }))).toBe('document');
    expect(taskKind(node('a', 'Toetsen', { linkedDocs: ['Bestek'] }))).toBe('document');
    expect(taskKind(node('a', 'Toetsen bestek'))).toBe('overig');
    expect(taskKind(node('a', 'Mail', { kind: 'service' }))).toBeNull();
  });

  it('uses the lead time of the kind, unless the task has its own rule', () => {
    const memo = node('a', 'Opstellen memo');
    expect(taskDays(PLAN_V1, 'R6.1', memo)).toBe(5);
    expect(taskDays({ ...PLAN_V1, rules: { 'R6.1/a': { days: 9 } } }, 'R6.1', memo)).toBe(9);
    expect(taskDays({ ...PLAN_V1, rules: { 'R6.1/a': { kind: 'overleg' } } }, 'R6.1', memo)).toBe(
      3
    );
    expect(taskDays(PLAN_V1, 'R6.1', node('a', 'Mail', { kind: 'service' }))).toBe(0);
  });
});

describe('deadlines', () => {
  // start → a (5) → gateway → b (3) → c (5), with a rework loop c → a.
  const chain = model(
    [
      node('start', '', { kind: 'start' }),
      node('a', 'Opstellen dossier'),
      node('gw', '', { kind: 'gateway' }),
      node('b', 'Toetsen dossier'),
      node('Task_AanpassenDossier', 'Aanpassen dossier'),
      node('c', 'Opstellen brief'),
      node('end', '', { kind: 'end' }),
    ],
    [
      ['start', 'a'],
      ['c', 'end'],
      ['a', 'gw'],
      ['gw', 'b'],
      ['gw', 'Task_AanpassenDossier'],
      ['Task_AanpassenDossier', 'a', true],
      ['b', 'c'],
      ['c', 'a', true],
    ]
  );

  it('counts back from the end of the step along the longest chain after the task', () => {
    const { tasks, fit } = planTasks(PLAN_V1, 'R6.1', chain);
    expect(tasks.get('a')!.before).toBe(8);
    expect(tasks.get('b')!.before).toBe(5);
    expect(tasks.get('c')!.before).toBe(0);
    expect(fit).toMatchObject([{ need: 13, have: 35 }]);
  });

  it('gives rework its own lead time from the day it starts, and no date before that', () => {
    const at = day('2026-01-05');
    const id = 'Task_AanpassenDossier';
    expect(planTasks(PLAN_V1, 'R6.1', chain).tasks.has(id)).toBe(false);
    expect(taskDeadline(PLAN_V1, 'R6.1', chain, id, at)).toBeNull();
    expect(iso(taskDeadline(PLAN_V1, 'R6.1', chain, id, at, day('2026-01-14'))!)).toBe(
      '2026-01-16'
    );
  });

  it('recognises rework by where it leads, also through a gateway', () => {
    const m = model(
      [
        node('a', 'Controleren'),
        node('b', 'Opvragen verduidelijking'),
        node('gw', '', { kind: 'gateway' }),
        node('c', 'Afronden'),
        node('end', '', { kind: 'end' }),
      ],
      [
        ['a', 'b'],
        ['b', 'gw'],
        ['gw', 'a', true],
        ['a', 'c'],
        ['c', 'end'],
      ]
    );
    expect(['a', 'b', 'c'].map((id) => isRework(m, id))).toEqual([false, true, false]);
    expect(isRework(chain, 'c')).toBe(false);
    expect(isRework(m, 'Task_LatenAanpassenRechtenRelatics')).toBe(false);
  });

  it('counts back along an alternative route, which takes up no planned time itself', () => {
    const m = model(
      [
        node('a', 'Controleren'),
        node('Task_NotaAo', 'Opstellen nota'),
        node('Task_NotaConcerndirecteur', 'Opstellen nota'),
        node('Task_VaststellenConcerndirecteur', 'Vaststellen nota'),
        node('z', 'Afronden'),
      ],
      [
        ['a', 'Task_NotaAo'],
        ['a', 'Task_NotaConcerndirecteur'],
        ['Task_NotaConcerndirecteur', 'Task_VaststellenConcerndirecteur'],
        ['Task_VaststellenConcerndirecteur', 'z'],
        ['Task_NotaAo', 'z'],
      ]
    );
    const { tasks, fit } = planTasks(PLAN_V1, 'R6.1', m);
    expect(tasks.get('Task_NotaConcerndirecteur')!.before).toBe(6);
    expect(tasks.get('Task_VaststellenConcerndirecteur')!.before).toBe(3);
    expect(tasks.get('a')!.before).toBe(8);
    expect(fit[0].need).toBe(11);
  });

  it('gives a date from the real start of the sub-phase', () => {
    const at = day('2026-01-05');
    expect(iso(taskDeadline(PLAN_V1, 'R6.1', chain, 'c', at)!)).toBe('2026-02-20');
    expect(iso(taskDeadline(PLAN_V1, 'R6.1', chain, 'b', at)!)).toBe('2026-02-13');
    expect(taskDeadline(PLAN_V1, 'R6.1', chain, 'start', at)).toBeNull();
    expect(taskDeadline(PLAN_V1, 'R6.1', chain, 'unknown', at)).toBeNull();
  });

  it('spreads the deadlines, none before the start, when the chain is longer than the step', () => {
    const short: PlanContent = {
      ...PLAN_V1,
      lines: EXCEL_LINES.map((l) => (l.nr === '6.1' ? { ...l, amount: 5, unit: 'd' } : l)),
    };
    const at = day('2026-01-05');
    expect(planTasks(short, 'R6.1', chain).fit).toMatchObject([{ need: 13, have: 5 }]);
    const due = ['a', 'b', 'c'].map((id) => iso(taskDeadline(short, 'R6.1', chain, id, at)!));
    expect(due).toEqual(['2026-01-06', '2026-01-08', '2026-01-09']);
  });

  it('counts 20 working days for R5.3, which the plan has no step for', () => {
    const m = model([node('a', 'Schouw'), node('s', '', { kind: 'start' })], [], 'R5.3');
    expect(iso(taskDeadline(PLAN_V1, 'R5.3', m, 'a', day('2026-12-07'))!)).toBe('2027-01-01');
    expect(taskDeadline(PLAN_V1, 'R5.3', m, 's', day('2026-12-07'))).toBeNull();
    expect(planTasks(PLAN_V1, 'R5.3', m)).toEqual({ tasks: new Map(), fit: [] });
    expect(milestoneOf(PLAN_V1.lines, 'R5.3', 'a')).toBeNull();
  });

  it('counts a task back from its own step where a sub-phase has several', () => {
    const at = (id: string) => milestoneOf(PLAN_V1.lines, 'R2.2', id)!.nr;
    expect(at('Task_OpstellenConceptVO')).toBe('2.2');
    expect(at('Task_BesprekenConceptVO')).toBe('2.3');
    expect(at('Task_IetsAnders')).toBe('2.3');
  });

  it('does not hang on a loop the parser did not mark', () => {
    const loop = model(
      [node('a', 'Toetsen'), node('b', 'Toetsen')],
      [
        ['a', 'b'],
        ['b', 'a'],
      ]
    );
    expect(planTasks(PLAN_V1, 'R6.1', loop).tasks.get('a')!.before).toBe(3);
  });
});

describe('checkOwnDeadline', () => {
  const today = day('2026-12-21');
  const calculated = day('2026-12-30');
  it('accepts a day from today up to the calculated deadline', () => {
    expect(checkOwnDeadline(today, calculated, today)).toBeNull();
    expect(checkOwnDeadline(calculated, calculated, today)).toBeNull();
  });
  it('refuses a later day and a day in the past', () => {
    expect(checkOwnDeadline(day('2026-12-31'), calculated, today)).toMatch('niet na');
    expect(checkOwnDeadline(day('2026-12-18'), calculated, today)).toMatch('vanaf vandaag');
  });
});

describe('applyToRunning', () => {
  const doc = model([node('a', 'Opstellen dossier')], []);
  const a = doc.nodes[0];
  const next = {
    version: 2,
    lines: EXCEL_LINES.map((l) => ({ ...l, amount: l.amount + 1 })),
    leadTimes: { overleg: 4, document: 6, overig: 4 },
    rules: { 'R6.1/a': { days: 2 }, 'R2.1/a': { days: 1 } },
  };
  const old = { version: 1, ...PLAN_V1 };
  const inR21 = (p: string) => p === 'R2.1';

  it('keeps the steps, lead times and deadlines of a sub-phase that has started', () => {
    const out = applyToRunning(old, next, inR21);
    expect(out.version).toBe(2);
    expect(out.lines.map((l) => l.nr)).toEqual(EXCEL_LINES.map((l) => l.nr));
    expect(out.lines[0].amount).toBe(4);
    expect(out.lines[1].amount).toBe(13);
    expect(taskDays(out, 'R2.1', a)).toBe(5);
    expect(taskDays(out, 'R2.2', a)).toBe(6);
    expect(taskDays(out, 'R6.1', a)).toBe(2);
    const at = day('2026-01-05');
    expect(taskDeadline(out, 'R2.1', doc, 'a', at)).toEqual(
      taskDeadline(old, 'R2.1', doc, 'a', at)
    );
  });

  it('keeps an exception made in a started sub-phase', () => {
    const own = { ...old, rules: { 'R2.1/a': { days: 8 } } };
    expect(applyToRunning(own, next, inR21).rules['R2.1/a'].days).toBe(8);
  });

  it('keeps what a sub-phase started with through several versions', () => {
    const second = applyToRunning(old, next, inR21);
    const third = { ...next, version: 3, leadTimes: { overleg: 9, document: 9, overig: 9 } };
    const out = applyToRunning(second, third, (p) => inR21(p) || p === 'R2.2');
    expect([taskDays(out, 'R2.1', a), taskDays(out, 'R2.2', a), taskDays(out, 'R2.3', a)]).toEqual([
      5, 6, 9,
    ]);
  });
});

describe('totalDays', () => {
  it('includes the days left free before a step', () => {
    expect(totalDays(EXCEL_LINES.filter((l) => l.phase === 'R5.1'))).toBe(41);
    expect(phaseDays(EXCEL_LINES, 'R5.1')).toBe(40);
  });
});
