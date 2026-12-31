/**
 * The live projects: every running and finished sub-phase the engine reports,
 * joined into one project per businessKey, with its position on the ladder. The
 * board shows it; the server uses it to see which sub-phases a new version of
 * the standard plan may still change.
 */
import { RIP_PHASE_KEYS } from './rip-phases';
import { calendarDay } from './rip-standard-plan';

export const phaseIndex = (code: string): number =>
  RIP_PHASE_KEYS.findIndex((p) => p.code === code);

/**
 * Where a project stands on the ladder. `current` is the sub-phase it is in or,
 * when it is between two sub-phases, the one it finished last.
 */
export interface Position {
  current: string;
  /** 'wachtend': current is finished, the next one has not started. */
  state: 'loopt' | 'wachtend' | 'afgerond';
}

export type PhaseStatus = 'done' | 'current' | 'todo';

export function subPhaseStatus(code: string, pos: Position): PhaseStatus {
  const idx = phaseIndex(code);
  const cur = phaseIndex(pos.current);
  if (idx < cur) return 'done';
  if (idx > cur) return 'todo';
  return pos.state === 'loopt' ? 'current' : 'done';
}

/** One run of a sub-phase, as the engine reports it, in Dutch calendar days. */
export interface PhaseRun {
  code: string;
  /** The process instance, for its own diagram and documents. */
  instanceId: string;
  start: Date;
  end?: Date;
}

/** A sub-phase instance as the engine lists it. */
export interface RipRunRow {
  id: string;
  businessKey: string | null;
  startTime: string;
  projectNumber: string;
  projectName: string;
  leadRole: string;
  phaseCode: string;
}
type Row = RipRunRow & { endTime?: string };

export interface LiveProject {
  /** The businessKey, or the instance id of a row that has none. */
  key: string;
  businessKey: string | null;
  /** The row the project's position comes from: its name, number and lead. */
  row: RipRunRow;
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
  const last = RIP_PHASE_KEYS[RIP_PHASE_KEYS.length - 1].code;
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
  active: ReadonlyArray<RipRunRow>,
  completed: ReadonlyArray<RipRunRow & { endTime: string }>
): LiveProject[] {
  const groups = new Map<string, Row[]>();
  for (const r of [...active, ...completed]) {
    if (phaseIndex(r.phaseCode) < 0) continue;
    const key = r.businessKey || r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([key, rows]) => toProject(key, rows));
}
