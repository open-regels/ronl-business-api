/**
 * A project's schedule, built from what the engine already knows.
 *
 * Finished sub-phases use their real start and end (GET /v1/rip/phases/completed),
 * the running one its real start (GET /v1/rip/phases/active). Everything after
 * that is an expectation: the project's own copy of the standard plan, chained
 * from the expected end of the running sub-phase. The UI must call future
 * segments an expectation.
 */
import {
  addWorkdays,
  finishOf,
  firstWorkday,
  linesOf,
  phaseDays,
  UNPLANNED_DAYS,
  type PlanLine,
} from '@ronl/shared';
import { phaseIndex, type Position } from './phases';
import { RIP_PHASES } from './rip-phases.catalog';

const DAY = 86_400_000;
export const daysBetween = (a: Date, b: Date): number =>
  Math.round((b.getTime() - a.getTime()) / DAY);

/** One run of a sub-phase, as the engine reports it, in Dutch calendar days. */
export interface PhaseRun {
  code: string;
  /** The process instance, for its own diagram and documents. */
  instanceId: string;
  start: Date;
  end?: Date;
}

export type SegmentState = 'done' | 'current' | 'planned';
export interface Segment {
  code: string;
  state: SegmentState;
  from: Date;
  to: Date;
  /** Current only: the day it should have ended, when that has passed. */
  overdueFrom?: Date;
}

/**
 * One segment per sub-phase that ran or is still to come. `runs` holds at most
 * one run per sub-phase (see projects.ts).
 *
 * A sub-phase before the current one without a run gets no segment: the
 * project passed it outside the IOU, and its dates are not known. A finished
 * run after the current one gets none either: the project went back (R5.3 to
 * R5.2) and will do that sub-phase again.
 */
export function buildSchedule(
  runs: PhaseRun[],
  pos: Position,
  today: Date,
  lines: PlanLine[]
): Segment[] {
  const out: Segment[] = [];
  const at = phaseIndex(pos.current);
  let cursor = today;
  RIP_PHASES.forEach((p, i) => {
    const run = i <= at ? runs.find((r) => r.code === p.code) : undefined;
    if (run?.end) {
      out.push({ code: p.code, state: 'done', from: run.start, to: run.end });
      cursor = run.end;
    } else if (run) {
      const planned = finishOf(run.start, phaseDays(lines, p.code) ?? UNPLANNED_DAYS);
      const late = planned < today;
      out.push({
        code: p.code,
        state: 'current',
        from: run.start,
        to: late ? today : planned,
        ...(late ? { overdueFrom: planned } : {}),
      });
      cursor = late ? today : planned;
    } else if (i > at) {
      const days = phaseDays(lines, p.code);
      if (days === null) return;
      // Not started yet, so it cannot start before today.
      const free = addWorkdays(cursor, 1 + linesOf(lines, p.code)[0].lag);
      const from = firstWorkday(free < today ? today : free);
      const to = finishOf(from, days);
      out.push({ code: p.code, state: 'planned', from, to });
      cursor = to;
    }
  });
  return out;
}

// ── Deadlines ───────────────────────────────────────────────────────────────

/** 'own': past the date someone set themselves, but still in time for the plan. */
export type PlanStatus = 'late' | 'own' | 'soon' | 'ok' | 'done';
export const PLAN_LABEL: Record<PlanStatus, string> = {
  late: 'Te laat',
  own: 'Eigen deadline voorbij',
  soon: 'Deadline nadert',
  ok: 'Op schema',
  done: 'Afgerond',
};

/**
 * Only the calculated deadline makes a task late, because only that puts the
 * project behind. Under two days away counts as 'soon': today and tomorrow.
 */
export function deadlineStatus(due: Date, today: Date, own?: Date): Exclude<PlanStatus, 'done'> {
  if (due < today) return 'late';
  if (own && own < today) return 'own';
  return daysBetween(today, own && own < due ? own : due) < 2 ? 'soon' : 'ok';
}

export type ProjectStatus = 'late' | 'soon' | 'ok' | 'waiting' | 'done';
export const PROJECT_LABEL: Record<ProjectStatus, string> = {
  late: 'Te laat',
  soon: 'Deadline nadert',
  ok: 'Op schema',
  waiting: 'Wacht op start',
  done: 'Afgerond',
};

/** A project is as late as its latest open task, or its sub-phase when that overran. */
export function projectStatus(
  pos: Position,
  schedule: Segment[],
  openTasks: Exclude<PlanStatus, 'done'>[]
): ProjectStatus {
  if (pos.state === 'afgerond') return 'done';
  if (openTasks.includes('late') || schedule.some((s) => s.overdueFrom)) return 'late';
  if (openTasks.includes('soon')) return 'soon';
  return pos.state === 'wachtend' ? 'waiting' : 'ok';
}

// ── Month axis ──────────────────────────────────────────────────────────────

export interface MonthTick {
  key: string;
  year: number;
  month: number;
}

/** Every month from the first project's start up to and including the last one's end. */
export function monthAxis(schedules: Segment[][]): MonthTick[] {
  const all = schedules.flat();
  if (all.length === 0) return [];
  const min = new Date(Math.min(...all.map((s) => s.from.getTime())));
  const max = new Date(Math.max(...all.map((s) => s.to.getTime())));
  const out: MonthTick[] = [];
  let y = min.getFullYear();
  let m = min.getMonth();
  while (y < max.getFullYear() || (y === max.getFullYear() && m <= max.getMonth())) {
    out.push({ key: `${y}-${m}`, year: y, month: m });
    m += 1;
    if (m === 12) {
      m = 0;
      y += 1;
    }
  }
  return out;
}

/** Position of a date on the axis, in months: 2.5 is halfway through the third month. */
export function axisPosition(d: Date, axis: MonthTick[]): number {
  const first = axis[0];
  const inMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return (
    (d.getFullYear() - first.year) * 12 + (d.getMonth() - first.month) + (d.getDate() - 1) / inMonth
  );
}
