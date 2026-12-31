/**
 * The RIP ladder as the board shows it: six main phases, twelve sub-phases.
 *
 * The sub-phases are RIP_PHASES. RIP_STAGES starts at R2, because the API and
 * the process models do; Verkenning (R1) exists only in MAIN_PHASES.
 */
import { RIP_PHASES, RIP_STAGES, type RipPhase } from './rip-phases.catalog';

export interface MainPhase {
  code: string;
  nr: number;
  name: string;
  /** False for Verkenning: it runs outside the IOU and has no process model. */
  inIou: boolean;
}

export const MAIN_PHASES: MainPhase[] = [
  { code: 'R1', nr: 1, name: 'Verkenning', inIou: false },
  ...RIP_STAGES.map((s) => ({
    code: s.code,
    nr: Number(s.code.slice(1)),
    name: s.name,
    inIou: true,
  })),
];

export const phaseIndex = (code: string): number => RIP_PHASES.findIndex((p) => p.code === code);
export const subPhasesOf = (main: string): RipPhase[] => RIP_PHASES.filter((p) => p.stage === main);
/** 'R2.1' as the team says it: '2.1'. */
export const shortCode = (code: string): string => code.replace(/^R/, '');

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

/**
 * Status of a main phase. It is 'done' ONLY when every sub-phase in it is
 * done: this drives the green top border. It takes the project's position and
 * nothing else; which phase the user has selected is deliberately not an
 * argument, because that was the fault in the v9 prototype.
 */
export function mainPhaseStatus(main: string, pos: Position): PhaseStatus {
  const subs = subPhasesOf(main);
  // Verkenning has no process. Starting R2.1 is what closes it, and every
  // project on the board has started R2.1.
  if (subs.length === 0) return 'done';
  const statuses = subs.map((s) => subPhaseStatus(s.code, pos));
  if (statuses.every((s) => s === 'done')) return 'done';
  if (statuses.every((s) => s === 'todo')) return 'todo';
  return 'current';
}

/** The sub-phase to open when a main phase is chosen: where the project is, else the last finished, else the first. */
export function defaultSubPhase(main: string, pos: Position): string | null {
  const subs = subPhasesOf(main);
  if (subs.length === 0) return null;
  const at = (st: PhaseStatus) => subs.filter((s) => subPhaseStatus(s.code, pos) === st);
  return (at('current')[0] ?? at('done').at(-1) ?? subs[0]).code;
}
