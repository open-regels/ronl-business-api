/**
 * The standard RIP plan: what every new project's schedule and task deadlines
 * are calculated from. Version 1 is the Infra team's StandaardRIPplanning_V2.xlsx.
 *
 * Used by the board and the server alike: the server needs the same
 * calculation to check a deadline somebody enters.
 */
import { RIP_PHASE_KEYS } from './rip-phases';
import type { PhaseSwimlaneModel, SwimNode } from './rip-swimlane';

// ── Days ────────────────────────────────────────────────────────────────────
// A day is a Date at local midnight. All arithmetic goes through the calendar
// (year, month, day), never through milliseconds, so the change to and from
// summer time cannot shift it.

const AMSTERDAM = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Amsterdam',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The Dutch calendar day an engine timestamp falls on. ACC and PROD run in
 * UTC and a browser in local time; without a fixed zone a sub-phase started
 * late in the evening would get a different deadline on each side.
 */
export function calendarDay(instant: string | Date): Date {
  const [y, m, d] = AMSTERDAM.format(new Date(instant)).split('-').map(Number);
  return new Date(y, m - 1, d);
}

// Working days: Monday to Friday, public holidays included, exactly as the
// Excel counts.

const isWorkday = (d: Date): boolean => d.getDay() !== 0 && d.getDay() !== 6;
const shift = (d: Date, n: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** The date n working days after (or, when negative, before) d. */
export function addWorkdays(d: Date, n: number): Date {
  let out = d;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0;) {
    out = shift(out, step);
    if (isWorkday(out)) left -= 1;
  }
  return out;
}
/** 'YYYY-MM-DD', as the API writes a day. */
export const isoDay = (d: Date): string =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
/** The day `isoDay` wrote; null for anything that is no existing day. */
export function parseDay(text: unknown): Date | null {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [y, m, d] = text.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  return isoDay(day) === text ? day : null;
}
/** d itself, or the Monday after when d falls in a weekend. */
export const firstWorkday = (d: Date): Date => (isWorkday(d) ? d : addWorkdays(d, 1));
/** Last day of work that starts on `start` and takes `days` working days. */
export const finishOf = (start: Date, days: number): Date =>
  addWorkdays(firstWorkday(start), Math.max(0, days - 1));

// ── The plan ────────────────────────────────────────────────────────────────

export interface PlanLine {
  id: string;
  /** The number in the Infra team's plan. Not always the board's sub-phase number. */
  nr: string;
  name: string;
  amount: number;
  unit: 'd' | 'w';
  /** The board's sub-phase this step is part of. */
  phase: string;
  /** Working days left free before this step. */
  lag: number;
  /** A remark that comes with the step. */
  note?: string;
}
export const lineDays = (l: PlanLine): number => (l.unit === 'w' ? l.amount * 5 : l.amount);

export type TaskKind = 'overleg' | 'document' | 'overig';
/** An exception for one task, by `${phase}/${nodeId}`. */
export interface TaskRule {
  kind?: TaskKind;
  days?: number;
}

/** What a plan version, and a project's own copy of one, consists of. */
export interface PlanContent {
  lines: PlanLine[];
  leadTimes: Record<TaskKind, number>;
  rules: Record<string, TaskRule>;
  /**
   * Only in a project's copy: the lead times of sub-phases that had started
   * when a new version was applied to it (see applyToRunning).
   */
  startedLeadTimes?: Record<string, Record<TaskKind, number>>;
}

const line = (
  nr: string,
  name: string,
  amount: number,
  unit: 'd' | 'w',
  phase: string,
  lag = 0,
  note?: string
): PlanLine => ({ id: nr, nr, name, amount, unit, phase, lag, ...(note ? { note } : {}) });

export const PLAN_MAIN: Record<string, string> = {
  '2': 'Planvoorbereiding',
  '3': 'Contractvorming',
  '4': 'Aanbesteding',
  '5': 'Contractbeheersing',
  '6': 'Decharge',
};

export const EXCEL_LINES: PlanLine[] = [
  line(
    '2.1',
    'Projectplan planvoorbereiding',
    4,
    'w',
    'R2.1',
    0,
    'PSU binnen 6 weken na het intakegesprek'
  ),
  line('2.2', 'Opstellen voorlopig ontwerp', 12, 'w', 'R2.2'),
  line('2.3', 'Toetsen voorlopig ontwerp', 6, 'w', 'R2.2'),
  line('2.4', 'Opstellen VO-raming', 2, 'w', 'R2.3', 0, 'VO-evaluatie binnen 2 weken na afronding'),
  line('2.5', 'Opstellen definitief ontwerp', 10, 'w', 'R2.4'),
  line('2.6', 'Toetsen definitief ontwerp', 4, 'w', 'R2.4'),
  line('2.7', 'Opstellen DO-raming', 2, 'w', 'R2.4'),
  line('3.1', 'Opstellen bestekstekeningen', 10, 'd', 'R3.1'),
  line('3.2', 'Toetsen bestekstekeningen', 4, 'w', 'R3.1'),
  line('3.3', 'Opstellen bestek', 8, 'w', 'R3.1'),
  line('3.4', 'Toetsen bestek', 4, 'w', 'R3.1'),
  line(
    '3.5',
    'Opstellen besteksraming',
    2,
    'w',
    'R3.2',
    0,
    'DO- en bestekevaluatie binnen 2 weken na afronding'
  ),
  line('4.1', 'Opstellen contractdocumenten', 4, 'w', 'R3.2'),
  line(
    '4.2',
    'Aanbesteden contract',
    16,
    'w',
    'R4.1',
    0,
    'Kluis openen 6 weken na uploaden op TenderNed'
  ),
  line('5.1', 'Voorbereiden uitvoering', 8, 'w', 'R5.1', 1),
  line(
    '5.2',
    'Uitvoeren contract',
    12,
    'w',
    'R5.2',
    1,
    'Evaluatie uitvoering binnen 2 weken na afronding'
  ),
  line('5.3', 'Onderhoudstermijn', 26, 'w', 'R5.4', 1),
  line('6.1', 'Uitvoeren decharge', 7, 'w', 'R6.1'),
];

/** Version 1: StandaardRIPplanning_V2.xlsx and the lead times Infra gave on 31 Dec 2026. */
export const PLAN_V1: PlanContent = {
  lines: EXCEL_LINES,
  leadTimes: { overleg: 3, document: 5, overig: 3 },
  rules: {},
};

export const totalDays = (lines: PlanLine[]): number =>
  lines.reduce((n, l) => n + l.lag + lineDays(l), 0);

/** Start and finish of every step for a project that starts on `start`. */
export function planDates(
  lines: PlanLine[],
  start: Date
): { line: PlanLine; from: Date; to: Date }[] {
  let next = firstWorkday(start);
  return lines.map((l) => {
    const from = l.lag ? addWorkdays(next, l.lag) : next;
    const to = finishOf(from, lineDays(l));
    next = addWorkdays(to, 1);
    return { line: l, from, to };
  });
}

export const linesOf = (lines: PlanLine[], phase: string): PlanLine[] =>
  lines.filter((l) => l.phase === phase);
/** Working days of a sub-phase; null when the plan has no step for it (R5.3 today). */
export function phaseDays(lines: PlanLine[], phase: string): number | null {
  const own = linesOf(lines, phase);
  return own.length ? totalDays(own) - own[0].lag : null;
}

/** Null when the plan can be published, else what is wrong. */
export function checkPlan(lines: PlanLine[], ladder: string[]): string | null {
  for (const l of lines) {
    if (!l.name.trim()) return `Stap ${l.nr} heeft geen omschrijving.`;
    if (!Number.isInteger(l.amount) || l.amount < 1) return `Stap ${l.nr} heeft geen geldige duur.`;
  }
  for (let i = 1; i < lines.length; i++)
    if (ladder.indexOf(lines[i].phase) < ladder.indexOf(lines[i - 1].phase))
      return `Stap ${lines[i].nr} hoort bij een eerdere deelfase dan de stap ervoor.`;
  return null;
}

// ── Task deadlines ──────────────────────────────────────────────────────────

/**
 * Tasks that repair earlier work, by node id. `isRework` also recognises a
 * task that only leads back. Changing rights in Relatics is a normal closing
 * task of R6.1, not rework.
 */
const REWORK = /Verberen|Aanpassen(?!Rechten)|Aanpassingen|Herstellen|RetourSturen/;
/** Tasks on another route than the usual one, by node id. They take up no planned time. */
const ALTERNATIVE = /Terzijde|Afwijzen|LatenOpstellenVoRaming|Concerndirecteur/;

/**
 * Whether a task repairs earlier work. Nobody can plan when it is needed, so
 * its deadline counts from the moment it starts.
 */
export function isRework(model: PhaseSwimlaneModel, nodeId: string): boolean {
  if (REWORK.test(nodeId)) return true;
  const kinds = new Map(model.nodes.map((n) => [n.id, n.kind]));
  const seen = new Set([nodeId]);
  let back = false;
  // Everything reachable without passing another task, start or end.
  for (const id of seen)
    for (const e of model.edges.filter((x) => x.from === id)) {
      if (e.back) back = true;
      else if (kinds.get(e.to) === 'task' || kinds.get(e.to) === 'end') return false;
      else seen.add(e.to);
    }
  return back;
}

/** Null for anything nobody does by hand: automatic steps, gateways, start and end. */
export function taskKind(n: SwimNode): TaskKind | null {
  if (n.kind !== 'task') return null;
  const label = n.label.trim();
  if (/^(Organiseren|Initi|Houden|Bespreken|Uitvoeren intake)/i.test(label)) return 'overleg';
  if (
    n.docs?.length ||
    n.linkedDocs?.length ||
    /^(Laten opstellen|Opstellen|Updaten|Aanvullen|Uitwerken|Invullen)/i.test(label)
  )
    return 'document';
  return 'overig';
}
export function taskDays(
  plan: Pick<PlanContent, 'leadTimes' | 'rules' | 'startedLeadTimes'>,
  phase: string,
  n: SwimNode
): number {
  const own = taskKind(n);
  if (!own) return 0;
  const rule = plan.rules[`${phase}/${n.id}`];
  return rule?.days ?? (plan.startedLeadTimes?.[phase] ?? plan.leadTimes)[rule?.kind ?? own];
}

/**
 * Which step's end a task counts back from, where a sub-phase holds several
 * steps: the first match wins, no match means the last step of the sub-phase.
 */
const MILESTONES: Record<string, [string, RegExp][]> = {
  'R2.2': [
    [
      '2.2',
      /ConditionerendeOnderzoeken|ConceptVO$|VerzamelenKlanteisen|InventariserenKabels|AanvragenRaam/,
    ],
  ],
  'R2.4': [
    [
      '2.5',
      /OpdrachtExternIB|AanvullendeOnderzoeken|InventariserenVergunningen|LatenOpstellenConceptDO/,
    ],
    ['2.6', /BesprekenConceptDO|LatenAanpassenDO|ToetsenAanpassingen|DefinitiefDO$/],
  ],
  'R3.1': [
    ['3.1', /OpstellenConceptBestekstekeningen/],
    ['3.2', /Bestekstekeningen/],
    ['3.3', /OpstellenBestek/],
  ],
};
export function milestoneOf(lines: PlanLine[], phase: string, nodeId: string): PlanLine | null {
  const own = linesOf(lines, phase);
  // 'Bespreken concept VO' tests the design, so it belongs to the next step.
  const hit = (MILESTONES[phase] ?? []).find(
    ([, re]) => re.test(nodeId) && !(phase === 'R2.2' && /Bespreken/.test(nodeId))
  );
  return own.find((l) => l.id === hit?.[0]) ?? own.at(-1) ?? null;
}

export interface TaskPlanning {
  /** Working days between this task's deadline and the milestone. */
  before: number;
  milestone: PlanLine;
}
export interface PhaseTasks {
  /** Every task that counts back from a milestone; rework does not (see isRework). */
  tasks: Map<string, TaskPlanning>;
  /** Per milestone: what the longest chain of tasks needs, and what the plan has. */
  fit: { line: PlanLine; need: number; have: number }[];
}

/**
 * Counts back from each milestone: a task must be finished early enough for the
 * longest chain of tasks after it. When that chain needs more days than the
 * plan has, the deadlines are spread over the days there are, so that none
 * falls before the start. `fit` tells which steps that happened in.
 */
export function planTasks(plan: PlanContent, phase: string, model: PhaseSwimlaneModel): PhaseTasks {
  const own = linesOf(plan.lines, phase);
  const tasks = new Map<string, TaskPlanning>();
  if (!own.length) return { tasks, fit: [] };
  const node = new Map(model.nodes.map((n) => [n.id, n]));
  const rework = new Set(
    model.nodes.filter((n) => taskKind(n) && isRework(model, n.id)).map((n) => n.id)
  );
  const next = new Map<string, string[]>();
  for (const e of model.edges)
    if (!e.back && !rework.has(e.to)) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  const mile = (id: string) => milestoneOf(plan.lines, phase, id)!;
  const days = (id: string) => taskDays(plan, phase, node.get(id)!);

  /**
   * Longest chain after `id`, counting only tasks with the same milestone. The
   * usual route does not count tasks on an alternative one; a task that is on
   * an alternative route itself does.
   */
  const after = (id: string, m: string, seen: Set<string>, alternative: boolean): number => {
    let max = 0;
    for (const to of next.get(id) ?? []) {
      if (seen.has(to) || (ALTERNATIVE.test(to) && !alternative)) continue;
      const mine = mile(to).id === m && taskKind(node.get(to)!) ? days(to) : 0;
      max = Math.max(max, mine + after(to, m, new Set(seen).add(to), alternative));
    }
    return max;
  };
  const fit: PhaseTasks['fit'] = [];
  let from = 0;
  own.forEach((l, i) => {
    const ids = model.nodes
      .filter((n) => taskKind(n) && !rework.has(n.id) && mile(n.id).id === l.id)
      .map((n) => n.id);
    if (!ids.length) return;
    const have = totalDays(own.slice(from, i + 1)) - (from === 0 ? own[0].lag : 0);
    from = i + 1;
    const tail = new Map(
      ids.map((id) => [id, after(id, l.id, new Set([id]), ALTERNATIVE.test(id))])
    );
    const need = Math.max(
      ...ids.filter((id) => !ALTERNATIVE.test(id)).map((id) => tail.get(id)! + days(id))
    );
    const squeeze = need > have ? have / need : 1;
    for (const id of ids)
      tasks.set(id, {
        before: Math.min(have - 1, Math.floor(tail.get(id)! * squeeze)),
        milestone: l,
      });
    fit.push({ line: l, need, have });
  });
  return { tasks, fit };
}

/** For a sub-phase the plan has no step for (R5.3): four weeks from its start. */
export const UNPLANNED_DAYS = 20;

/**
 * A task's deadline in a sub-phase that started on `start`. Null for a step
 * nobody does by hand, and for rework that has not started: `taskStart` is
 * the day the task itself started. An expectation for the board's own use: it
 * is not written to the engine's dueDate.
 */
export function taskDeadline(
  plan: PlanContent,
  phase: string,
  model: PhaseSwimlaneModel,
  nodeId: string,
  start: Date,
  taskStart?: Date
): Date | null {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (!node || !taskKind(node)) return null;
  if (isRework(model, nodeId))
    return taskStart ? finishOf(taskStart, taskDays(plan, phase, node)) : null;
  const own = linesOf(plan.lines, phase);
  if (!own.length) return finishOf(start, UNPLANNED_DAYS);
  const { before, milestone } = planTasks(plan, phase, model).tasks.get(nodeId)!;
  const dates = planDates([{ ...own[0], lag: 0 }, ...own.slice(1)], start);
  return addWorkdays(dates.find((x) => x.line.id === milestone.id)!.to, -before);
}

/** An own deadline may be earlier than the calculated one, never later. */
export function checkOwnDeadline(own: Date, calculated: Date, today: Date): string | null {
  if (own > calculated) return 'Je eigen deadline kan niet na de deadline uit de planning liggen.';
  if (own < today) return 'Kies een datum vanaf vandaag.';
  return null;
}

/** A project's own copy, with the version it was taken from. */
export interface PlanCopy extends PlanContent {
  version: number;
}

/**
 * A new version on a running project: sub-phases that have started keep their
 * steps, lead times and exceptions, so no deadline moves under someone's
 * hands. The rest takes the new ones.
 *
 * It does not look at the process model. A running sub-phase stays on the
 * version of the model it started with, which need not be the deployed one.
 */
export function applyToRunning(
  old: PlanCopy,
  next: PlanCopy,
  started: (phase: string) => boolean
): PlanCopy {
  const pick = <T>(from: Record<string, T>, keep: (phase: string) => boolean): Record<string, T> =>
    Object.fromEntries(Object.entries(from).filter(([key]) => keep(key.split('/')[0])));
  const phases = RIP_PHASE_KEYS.map((p) => p.code).filter(started);
  return {
    version: next.version,
    leadTimes: next.leadTimes,
    rules: { ...pick(old.rules, started), ...pick(next.rules, (p) => !started(p)) },
    startedLeadTimes: Object.fromEntries(
      phases.map((p) => [p, old.startedLeadTimes?.[p] ?? old.leadTimes])
    ),
    lines: [
      ...old.lines.filter((l) => started(l.phase)),
      ...next.lines.filter((l) => !started(l.phase)),
    ],
  };
}
