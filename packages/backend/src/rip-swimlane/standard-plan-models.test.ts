import { readFileSync } from 'fs';
import { join } from 'path';
import {
  isRework,
  phaseDays,
  PLAN_V1,
  planTasks,
  RIP_PHASE_KEYS,
  taskDays,
  taskDeadline,
  taskKind,
  finishOf,
} from '@ronl/shared';
import { parseSwimlane } from './bpmn-swimlane';

/** The standard plan (@ronl/shared) against the twelve deployed process models. */
const MODELS = RIP_PHASE_KEYS.map(
  ({ code, processDefinitionKey }) =>
    [
      code,
      parseSwimlane(
        readFileSync(join(__dirname, '__fixtures__', `${processDefinitionKey}.bpmn`), 'utf-8'),
        code
      ),
    ] as const
);
const START = new Date(2026, 0, 5);

describe('the standard plan against the deployed models', () => {
  it.each(MODELS)('%s: every task has a deadline within the sub-phase', (code, model) => {
    const end = finishOf(START, phaseDays(PLAN_V1.lines, code) ?? 20);
    const tasks = model.nodes.filter((n) => taskKind(n));
    expect(tasks.length).toBeGreaterThan(0);
    for (const n of tasks.filter((t) => !isRework(model, t.id))) {
      const due = taskDeadline(PLAN_V1, code, model, n.id, START)!;
      expect(due >= START && due <= end).toBe(true);
    }
  });

  it('finds the six steps whose tasks need more time than the plan gives', () => {
    const tight = MODELS.flatMap(([code, model]) =>
      planTasks(PLAN_V1, code, model)
        .fit.filter((f) => f.need > f.have)
        .map((f) => [f.line.nr, f.need, f.have])
    );
    expect(tight).toEqual([
      ['2.1', 46, 20],
      ['2.4', 34, 10],
      ['2.7', 44, 10],
      ['4.1', 48, 30],
      ['5.1', 41, 40],
      ['6.1', 40, 35],
    ]);
  });

  /**
   * The calculation reads what a task is from its name, its documents and its
   * id. A change to a model can therefore move a deadline without anyone
   * meaning it to: this list shows which ones moved. Check the difference with
   * the Infra team before updating it (docs/rip-planning-and-models.md).
   */
  it.each(MODELS)('%s: kind, lead time and place in the plan of every task', (code, model) => {
    const planned = planTasks(PLAN_V1, code, model).tasks;
    const list = model.nodes
      .filter((n) => taskKind(n))
      .map((n) => {
        const t = planned.get(n.id);
        const place = isRework(model, n.id)
          ? 'rework, from its own start'
          : t
            ? `${t.before} days before the end of ${t.milestone.nr}`
            : '20 days after the start';
        return `${n.id}: ${taskKind(n)}, ${taskDays(PLAN_V1, code, n)} days, ${place}`;
      });
    expect(list).toMatchSnapshot();
  });
});
