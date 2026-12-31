import { describe, expect, it } from 'vitest';
import { PLAN_V1 } from '@ronl/shared';
import type { Position } from './phases';
import {
  axisPosition,
  buildSchedule,
  daysBetween,
  deadlineStatus,
  monthAxis,
  projectStatus,
  type PhaseRun,
} from './planning';

const day = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const TODAY = day('2026-12-21');
const run = (code: string, start: string, end?: string): PhaseRun => ({
  code,
  instanceId: code,
  start: day(start),
  ...(end ? { end: day(end) } : {}),
});
const schedule = (runs: PhaseRun[], current: string, state: Position['state'] = 'loopt') =>
  buildSchedule(runs, { current, state }, TODAY, PLAN_V1.lines);

describe('buildSchedule', () => {
  it('uses real dates for what ran, and an expectation for the rest', () => {
    const s = schedule(
      [run('R5.4', '2026-06-01', '2026-12-11'), run('R6.1', '2026-12-14')],
      'R6.1'
    );
    expect(s).toEqual([
      { code: 'R5.4', state: 'done', from: day('2026-06-01'), to: day('2026-12-11') },
      { code: 'R6.1', state: 'current', from: day('2026-12-14'), to: day('2027-01-29') },
    ]);
  });

  it('chains later sub-phases from the expected end, and leaves R5.3 out', () => {
    const s = schedule([run('R5.1', '2026-11-30')], 'R5.1');
    expect(s.map((x) => [x.code, x.state])).toEqual([
      ['R5.1', 'current'],
      ['R5.2', 'planned'],
      ['R5.4', 'planned'],
      ['R6.1', 'planned'],
    ]);
    // Eight weeks to 22 January, then one day left free before 5.2.
    expect(s[0].to).toEqual(day('2027-01-22'));
    expect(s[1].from).toEqual(day('2027-01-26'));
  });

  it('marks the overrun of a sub-phase that should have ended', () => {
    const [s, next] = schedule([run('R2.3', '2026-12-01')], 'R2.3');
    expect(s).toMatchObject({ to: TODAY, overdueFrom: day('2026-12-14') });
    expect(next.from).toEqual(day('2026-12-22'));
  });

  it('is not late on the last planned day itself', () => {
    const [s] = schedule([run('R2.3', '2026-12-08')], 'R2.3');
    expect(s.to).toEqual(TODAY);
    expect(s.overdueFrom).toBeUndefined();
  });

  it('expects the next sub-phase from today at the earliest while waiting', () => {
    const s = schedule([run('R3.2', '2026-08-01', '2026-10-01')], 'R3.2', 'wachtend');
    expect(s[1]).toMatchObject({ code: 'R4.1', state: 'planned', from: TODAY });
  });

  it('expects nothing more of a finished project', () => {
    const s = schedule([run('R6.1', '2026-10-05', '2026-11-20')], 'R6.1', 'afgerond');
    expect(s.map((x) => x.state)).toEqual(['done']);
  });

  it('leaves out an earlier sub-phase without a run instead of inventing dates', () => {
    const s = schedule([run('R3.1', '2026-12-01')], 'R3.1');
    expect(s[0].code).toBe('R3.1');
  });

  it('does not show the old R5.3 of a project that went back to R5.2', () => {
    const s = schedule(
      [run('R5.2', '2026-12-10'), run('R5.3', '2026-11-02', '2026-12-09')],
      'R5.2'
    );
    expect(s.map((x) => [x.code, x.state])).toEqual([
      ['R5.2', 'current'],
      ['R5.4', 'planned'],
      ['R6.1', 'planned'],
    ]);
    expect(s[1].from > s[0].to).toBe(true);
  });

  it('counts four weeks for a running R5.3', () => {
    expect(schedule([run('R5.3', '2026-12-07')], 'R5.3')[0].to).toEqual(day('2027-01-01'));
  });
});

describe('deadlineStatus', () => {
  it('is late only after the calculated deadline', () => {
    expect(deadlineStatus(day('2026-12-18'), TODAY)).toBe('late');
    expect(deadlineStatus(TODAY, TODAY)).toBe('soon');
    expect(deadlineStatus(day('2026-12-22'), TODAY)).toBe('soon');
    expect(deadlineStatus(day('2026-12-23'), TODAY)).toBe('ok');
  });

  it('calls a missed own deadline by its own name, not late', () => {
    expect(deadlineStatus(day('2026-12-30'), TODAY, day('2026-12-18'))).toBe('own');
    expect(deadlineStatus(day('2026-12-18'), TODAY, day('2026-12-15'))).toBe('late');
  });

  it('nears the earlier of the two', () => {
    expect(deadlineStatus(day('2026-12-30'), TODAY, day('2026-12-22'))).toBe('soon');
    expect(deadlineStatus(day('2026-12-22'), TODAY, day('2026-12-30'))).toBe('soon');
  });

  it('counts calendar days across the change to summer time', () => {
    expect(daysBetween(day('2026-03-28'), day('2026-03-30'))).toBe(2);
    expect(daysBetween(day('2026-10-24'), day('2026-10-26'))).toBe(2);
    expect(deadlineStatus(day('2026-03-30'), day('2026-03-28'))).toBe('ok');
  });
});

describe('projectStatus', () => {
  const at = (state: Position['state']): Position => ({ current: 'R2.3', state });
  const onTime = schedule([run('R2.3', '2026-12-15')], 'R2.3');
  const overrun = schedule([run('R2.3', '2026-12-01')], 'R2.3');

  it('is as late as its latest open task, or its sub-phase', () => {
    expect(projectStatus(at('loopt'), onTime, ['ok', 'late'])).toBe('late');
    expect(projectStatus(at('loopt'), overrun, [])).toBe('late');
    expect(projectStatus(at('loopt'), onTime, ['ok', 'soon'])).toBe('soon');
    expect(projectStatus(at('loopt'), onTime, ['own'])).toBe('ok');
  });

  it('waits between two sub-phases, and is finished at the end', () => {
    expect(projectStatus(at('wachtend'), [], [])).toBe('waiting');
    expect(projectStatus(at('afgerond'), overrun, ['late'])).toBe('done');
  });
});

describe('the month axis', () => {
  it('runs from the first start up to the last end, across a year', () => {
    const axis = monthAxis([
      [{ code: 'R2.1', state: 'done', from: day('2026-11-15'), to: day('2027-01-05') }],
    ]);
    expect(axis.map((m) => m.key)).toEqual(['2026-10', '2026-11', '2027-0']);
    expect(axisPosition(day('2026-11-01'), axis)).toBe(0);
    expect(axisPosition(day('2026-11-16'), axis)).toBe(0.5);
    expect(axisPosition(day('2027-01-01'), axis)).toBe(2);
  });

  it('is empty without projects', () => {
    expect(monthAxis([])).toEqual([]);
  });
});
