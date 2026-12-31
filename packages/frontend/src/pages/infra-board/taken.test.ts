import { describe, expect, it } from 'vitest';
import {
  PLAN_V1,
  type ActivityHistoryItem,
  type PhaseSwimlaneModel,
  type Task,
} from '@ronl/shared';
import {
  geldend,
  inFilter,
  opEenRegel,
  taakStatus,
  takenVanDeelfase,
  telTaken,
  type BordTaak,
} from './taken';

const dag = (d: number) => new Date(2026, 0, d);
const VANDAAG = dag(5);
const model = {
  phaseCode: 'R2.1',
  lanes: [{ key: 'pl', label: 'Project-\nleider', candidateGroups: [] }],
  nodes: [
    { id: 'A', bpmnId: 'A', kind: 'task', col: 0, row: 0, label: 'A' },
    { id: 'B', bpmnId: 'B', kind: 'task', col: 1, row: 0, label: 'B' },
  ],
  edges: [{ from: 'A', to: 'B' }],
} as unknown as PhaseSwimlaneModel;
const stap = (over: Partial<ActivityHistoryItem>) =>
  ({
    id: 'h',
    activityId: 'A',
    activityName: 'Taak\nA',
    activityType: 'userTask',
    taskId: 't1',
    assignee: 'jan',
    startTime: '2026-01-01T09:00:00Z',
    endTime: null,
    canceled: false,
    ...over,
  }) as ActivityHistoryItem;
const task = (over: Partial<Task> = {}) =>
  ({
    id: 't1',
    name: 'Taak A',
    created: '2026-01-01T09:00:00Z',
    processInstanceId: 'pi',
    taskDefinitionKey: 'A',
    ...over,
  }) as Task;
const taken = (over: Partial<Parameters<typeof takenVanDeelfase>[0]> = {}) =>
  takenVanDeelfase({
    fase: 'R2.1',
    instanceId: 'pi',
    start: dag(1),
    model,
    history: [],
    open: [],
    plan: PLAN_V1,
    eigenDeadlines: {},
    ...over,
  });

describe('takenVanDeelfase', () => {
  it('takes the tasks from the history, whoever they are for, and only the tasks', () => {
    const uit = taken({
      history: [
        stap({}),
        stap({ taskId: 't0', endTime: '2026-01-02T09:00:00Z' }),
        stap({ taskId: null }),
        stap({ taskId: 't8', canceled: true }),
        stap({ taskId: null, activityType: 'serviceTask' }),
      ],
      eigenDeadlines: { t1: '2026-01-03' },
    });
    expect(uit.map((t) => t.id)).toEqual(['t1', 't0']);
    expect(uit[0]).toMatchObject({
      naam: 'Taak A',
      rol: 'Project- leider',
      assignee: 'jan',
      klaarOp: null,
      eigen: dag(3),
    });
    expect(uit[0].task).toBeUndefined();
    expect(uit[0].deadline).toBeInstanceOf(Date);
    expect(uit[1].klaarOp).toEqual(dag(2));
  });

  it('adds the task the user may work on, also one that started after the history was read', () => {
    const nieuw = task({ id: 't2', taskDefinitionKey: 'B', assignee: 'ik' });
    const uit = taken({
      history: [stap({}), stap({ taskId: 't3', activityName: null })],
      open: [task(), nieuw, task({ id: 't9', processInstanceId: 'ander' })],
    });
    expect(uit.map((t) => [t.id, t.assignee])).toEqual([
      ['t1', null],
      ['t3', 'jan'],
      ['t2', 'ik'],
    ]);
    expect(uit[1].naam).toBe('A');
    expect(uit[2].task).toBe(nieuw);
  });

  it('knows no deadline without the plan or the process model', () => {
    expect(taken({ open: [task()], plan: null })[0].deadline).toBeNull();
    const [zonder] = taken({ open: [task()], model: null });
    expect(zonder).toMatchObject({ deadline: null, rol: '' });
  });
});

describe('deadlines and filters', () => {
  const t = (over: Partial<BordTaak>): BordTaak => ({
    id: 'x',
    fase: 'R2.1',
    nodeId: 'A',
    naam: 'A',
    rol: '',
    assignee: null,
    deadline: dag(20),
    eigen: null,
    klaarOp: null,
    ...over,
  });

  it('the own deadline counts only when it is earlier than the calculated one', () => {
    expect(geldend(t({ eigen: dag(10) }))).toEqual(dag(10));
    expect(geldend(t({ eigen: dag(25) }))).toEqual(dag(20));
    expect(geldend(t({ deadline: null, eigen: dag(10) }))).toBeNull();
  });

  it('late follows the calculated deadline only', () => {
    expect(taakStatus(t({ deadline: dag(4) }), VANDAAG)).toBe('late');
    expect(taakStatus(t({ eigen: dag(4) }), VANDAAG)).not.toBe('late');
    expect(taakStatus(t({ deadline: null }), VANDAAG)).toBeNull();
    expect(taakStatus(t({ deadline: dag(4), klaarOp: dag(5) }), VANDAAG)).toBe('done');
  });

  it('counts and filters', () => {
    const alle = [t({}), t({ deadline: dag(4) }), t({ deadline: dag(6) }), t({ klaarOp: dag(2) })];
    expect(telTaken(alle, VANDAAG)).toEqual({ open: 3, soon: 1, late: 1 });
    expect(alle.filter(inFilter('done', VANDAAG))).toHaveLength(1);
  });

  it('puts a name with line breaks on one line', () => {
    expect(opEenRegel(' a\n b ')).toBe('a b');
  });
});
