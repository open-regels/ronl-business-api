import { describe, expect, it } from 'vitest';
import {
  defaultSubPhase,
  MAIN_PHASES,
  mainPhaseStatus,
  shortCode,
  subPhasesOf,
  subPhaseStatus,
  type Position,
} from './phases';
import { RIP_PHASES } from './rip-phases.catalog';

const at = (current: string, state: Position['state'] = 'loopt'): Position => ({ current, state });
const mains = (pos: Position) => MAIN_PHASES.map((m) => mainPhaseStatus(m.code, pos));

describe('the ladder', () => {
  it('has six main phases, of which Verkenning has no process', () => {
    expect(MAIN_PHASES.map((m) => `${m.nr} ${m.name}`)).toEqual([
      '1 Verkenning',
      '2 Planvoorbereiding',
      '3 Contractvorming',
      '4 Aanbesteding',
      '5 Uitvoering',
      '6 Decharge',
    ]);
    expect(MAIN_PHASES.filter((m) => !m.inIou).map((m) => m.code)).toEqual(['R1']);
  });

  it('gives every sub-phase a main phase', () => {
    expect(MAIN_PHASES.flatMap((m) => subPhasesOf(m.code))).toEqual(RIP_PHASES);
  });

  it('writes a code as the team says it', () => {
    expect(shortCode('R2.1')).toBe('2.1');
  });
});

describe('mainPhaseStatus', () => {
  it('is finished only when every sub-phase in it is', () => {
    expect(mains(at('R2.3'))).toEqual(['done', 'current', 'todo', 'todo', 'todo', 'todo']);
    expect(mains(at('R2.4'))).toEqual(['done', 'current', 'todo', 'todo', 'todo', 'todo']);
    expect(mains(at('R2.4', 'wachtend'))).toEqual(['done', 'done', 'todo', 'todo', 'todo', 'todo']);
  });

  it('is not finished between two sub-phases of the same main phase', () => {
    expect(mainPhaseStatus('R2', at('R2.2', 'wachtend'))).toBe('current');
  });

  it('is finished throughout for a finished project', () => {
    expect(new Set(mains(at('R6.1', 'afgerond')))).toEqual(new Set(['done']));
  });

  it('has no argument for what the user selected', () => {
    expect(mainPhaseStatus).toHaveLength(2);
  });
});

describe('subPhaseStatus', () => {
  it('counts an earlier sub-phase as finished and a later one as to do', () => {
    expect(subPhaseStatus('R2.1', at('R2.2'))).toBe('done');
    expect(subPhaseStatus('R2.2', at('R2.2'))).toBe('current');
    expect(subPhaseStatus('R2.2', at('R2.2', 'wachtend'))).toBe('done');
    expect(subPhaseStatus('R2.3', at('R2.2'))).toBe('todo');
  });
});

describe('defaultSubPhase', () => {
  it('opens where the project is, else the last finished, else the first', () => {
    expect(defaultSubPhase('R2', at('R2.3'))).toBe('R2.3');
    expect(defaultSubPhase('R2', at('R2.3', 'wachtend'))).toBe('R2.3');
    expect(defaultSubPhase('R2', at('R3.1'))).toBe('R2.4');
    expect(defaultSubPhase('R5', at('R2.3'))).toBe('R5.1');
    expect(defaultSubPhase('R1', at('R2.3'))).toBeNull();
  });
});
