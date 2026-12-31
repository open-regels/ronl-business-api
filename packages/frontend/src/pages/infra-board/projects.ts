/**
 * The live projects: every running and finished sub-phase the engine reports,
 * joined into one project per businessKey, with its position on the ladder.
 */
import { calendarDay } from '@ronl/shared';
import type { RipPhaseCompletedRow, RipPhaseInstanceRow } from '../../services/infra.api';
import { phaseIndex, type Position } from './phases';
import type { PhaseRun } from './planning';
import { RIP_PHASES } from './rip-phases.catalog';

type ActiveRow = Pick<
  RipPhaseInstanceRow,
  'id' | 'businessKey' | 'startTime' | 'projectNumber' | 'projectName' | 'leadRole' | 'phaseCode'
>;
type CompletedRow = ActiveRow & Pick<RipPhaseCompletedRow, 'endTime'>;
type Row = ActiveRow & { endTime?: string };

export interface LiveProject {
  /** The businessKey, or the instance id of a row that has none. */
  key: string;
  businessKey: string | null;
  /** The row the project's position comes from: its name, number and lead. */
  row: ActiveRow;
  pos: Position;
  /** One per sub-phase that ran, in ladder order. */
  runs: PhaseRun[];
}

const time = (iso: string | undefined): number => (iso ? new Date(iso).getTime() : 0);

/** Of two runs of one sub-phase: the running one, else the one that ended last. */
function laterRun(a: Row, b: Row): Row {
  if (!a.endTime !== !b.endTime) return a.endTime ? b : a;
  return a.endTime
    ? time(b.endTime) > time(a.endTime)
      ? b
      : a
    : time(b.startTime) > time(a.startTime)
      ? b
      : a;
}

function toProject(key: string, rows: Row[]): LiveProject {
  const perPhase = new Map<string, Row>();
  for (const r of rows) {
    const seen = perPhase.get(r.phaseCode);
    perPhase.set(r.phaseCode, seen ? laterRun(seen, r) : r);
  }
  const latest = [...perPhase.values()].sort(
    (a, b) => phaseIndex(a.phaseCode) - phaseIndex(b.phaseCode)
  );
  // A running sub-phase always decides, also when a later one has a finished
  // run: after R5.3 a project can go back to R5.2. Of two, the last started.
  const running = latest
    .filter((r) => !r.endTime)
    .sort((a, b) => time(b.startTime) - time(a.startTime))[0];
  // Otherwise the one that finished last: a project that went back to R5.2 and
  // finished it again waits for R5.3, although R5.3 has a finished run.
  const row = running ?? latest.reduce((a, b) => (time(b.endTime) >= time(a.endTime) ? b : a));
  const last = RIP_PHASES[RIP_PHASES.length - 1].code;
  return {
    key,
    businessKey: row.businessKey,
    row,
    pos: {
      current: row.phaseCode,
      state: running ? 'loopt' : row.phaseCode === last ? 'afgerond' : 'wachtend',
    },
    runs: latest.map((r) => ({
      code: r.phaseCode,
      instanceId: r.id,
      start: calendarDay(r.startTime),
      ...(r.endTime ? { end: calendarDay(r.endTime) } : {}),
    })),
  };
}

/**
 * The sub-phase that finished last stands for a project that is not running.
 * As in waitingInstances, the latest run counts when a sub-phase finished
 * twice, and a row without a businessKey is a project of its own, because a
 * duplicate is recoverable and a hidden project is not.
 */
export function buildProjects(
  active: ReadonlyArray<ActiveRow>,
  completed: ReadonlyArray<CompletedRow>
): LiveProject[] {
  const groups = new Map<string, Row[]>();
  for (const r of [...active, ...completed] as Row[]) {
    if (phaseIndex(r.phaseCode) < 0) continue;
    const key = r.businessKey || r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([key, rows]) => toProject(key, rows));
}
