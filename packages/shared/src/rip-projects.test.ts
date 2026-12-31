import { describe, expect, it } from 'vitest';
import { buildProjects, subPhaseStatus, type Position } from './rip-projects';

const at = (current: string, state: Position['state'] = 'loopt'): Position => ({ current, state });

const active = (id: string, phaseCode: string, businessKey: string | null, start: string) => ({
  id,
  phaseCode,
  businessKey,
  startTime: `${start}T08:00:00.000+0000`,
  projectNumber: '24102',
  projectName: `Project ${id}`,
  leadRole: '',
});
const done = (
  id: string,
  phaseCode: string,
  businessKey: string | null,
  start: string,
  end: string
) => ({ ...active(id, phaseCode, businessKey, start), endTime: `${end}T15:00:00.000+0000` });

describe('buildProjects', () => {
  it('joins the runs of a project on its businessKey, in ladder order', () => {
    const [p, ...rest] = buildProjects(
      [active('c', 'R2.3', 'k', '2026-12-15')],
      [
        done('b', 'R2.2', 'k', '2026-08-01', '2026-12-14'),
        done('a', 'R2.1', 'k', '2026-06-01', '2026-07-31'),
      ]
    );
    expect(rest).toEqual([]);
    expect(p.key).toBe('k');
    expect(p.pos).toEqual({ current: 'R2.3', state: 'loopt' });
    expect(p.runs.map((r) => [r.code, r.instanceId, !!r.end])).toEqual([
      ['R2.1', 'a', true],
      ['R2.2', 'b', true],
      ['R2.3', 'c', false],
    ]);
  });

  it('waits after the sub-phase it finished last when nothing runs', () => {
    const [p] = buildProjects(
      [],
      [
        done('b', 'R2.2', 'k', '2026-08-01', '2026-12-14'),
        done('a', 'R2.1', 'k', '2026-06-01', '2026-07-31'),
      ]
    );
    expect(p.pos).toEqual({ current: 'R2.2', state: 'wachtend' });
    expect(p.row.id).toBe('b');
  });

  it('is finished after the last sub-phase', () => {
    const [p] = buildProjects([], [done('a', 'R6.1', 'k', '2026-10-05', '2026-11-20')]);
    expect(p.pos).toEqual({ current: 'R6.1', state: 'afgerond' });
  });

  it('takes the latest run when a sub-phase finished twice, in either order', () => {
    const old = done('old', 'R2.1', 'k', '2026-01-01', '2026-02-01');
    const fresh = done('new', 'R2.1', 'k', '2026-03-01', '2026-04-01');
    for (const rows of [
      [old, fresh],
      [fresh, old],
    ])
      expect(buildProjects([], rows)[0].runs.map((r) => r.instanceId)).toEqual(['new']);
  });

  it('is back in R5.2 when that runs again after a finished R5.3', () => {
    const [p] = buildProjects(
      [active('again', 'R5.2', 'k', '2026-12-10')],
      [
        done('first', 'R5.2', 'k', '2026-06-01', '2026-11-01'),
        done('schouw', 'R5.3', 'k', '2026-11-02', '2026-12-09'),
      ]
    );
    expect(p.pos).toEqual({ current: 'R5.2', state: 'loopt' });
    expect(p.runs.map((r) => r.instanceId)).toEqual(['again', 'schouw']);
  });

  it('waits for R5.3 again when R5.2 finished a second time', () => {
    const [p] = buildProjects(
      [],
      [
        done('again', 'R5.2', 'k', '2026-12-10', '2026-12-18'),
        done('schouw', 'R5.3', 'k', '2026-11-02', '2026-12-09'),
      ]
    );
    expect(p.pos).toEqual({ current: 'R5.2', state: 'wachtend' });
  });

  it('takes the run that started last when two run at once', () => {
    const early = active('early', 'R5.2', 'k', '2026-06-01');
    const late = active('late', 'R5.3', 'k', '2026-11-02');
    expect(buildProjects([early, late], [])[0].pos.current).toBe('R5.3');
    const twice = active('twice', 'R5.2', 'k', '2026-12-01');
    for (const rows of [
      [early, twice],
      [twice, early],
    ])
      expect(buildProjects(rows, [])[0].row.id).toBe('twice');
  });

  it('keeps every row without a businessKey as a project of its own', () => {
    const got = buildProjects(
      [active('x', 'R2.1', null, '2026-12-01')],
      [done('y', 'R2.1', null, '2026-06-01', '2026-07-01')]
    );
    expect(got.map((p) => [p.key, p.businessKey])).toEqual([
      ['x', null],
      ['y', null],
    ]);
  });

  it('ignores a phase the catalogue does not know', () => {
    expect(buildProjects([active('x', 'R9.9', 'k', '2026-12-01')], [])).toEqual([]);
  });

  it('reads a start late in the evening as the Dutch day', () => {
    const row = { ...active('x', 'R2.1', 'k', '2026-12-15'), startTime: '2026-12-15T23:30:00Z' };
    expect(buildProjects([row], [])[0].runs[0].start).toEqual(new Date(2026, 11, 16));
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
