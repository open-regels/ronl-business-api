/**
 * The tasks of one sub-phase of a project, with their deadlines.
 *
 * The process history has every task, whoever it is for. The user's own list
 * (GET /v1/task) only has the tasks their roles may work on; a row carries that
 * task when there is one, and only then can its form open.
 */
import {
  calendarDay,
  parseDay,
  taskDeadline,
  type ActivityHistoryItem,
  type PhaseSwimlaneModel,
  type PlanContent,
  type Task,
} from '@ronl/shared';
import { deadlineStatus, type PlanStatus } from './planning';

export interface BordTaak {
  id: string;
  fase: string;
  nodeId: string;
  naam: string;
  /** The lane: who the task is meant for. */
  rol: string;
  assignee: string | null;
  /** Calculated from the plan; null while the plan or the process model is not known. */
  deadline: Date | null;
  eigen: Date | null;
  klaarOp: Date | null;
  /** Present when this user may work on it. */
  task?: Task;
}

/** Names in the process models hold line breaks. */
export const opEenRegel = (s: string): string => s.replace(/\s+/g, ' ').trim();

export const rolVan = (model: PhaseSwimlaneModel | null, nodeId: string): string => {
  const node = model?.nodes.find((n) => n.id === nodeId);
  return opEenRegel((node && model?.lanes[node.row]?.label) ?? '');
};

export function takenVanDeelfase({
  fase,
  instanceId,
  start,
  model,
  history,
  open,
  plan,
  eigenDeadlines,
}: {
  fase: string;
  instanceId: string;
  start: Date;
  model: PhaseSwimlaneModel | null;
  history: readonly Pick<
    ActivityHistoryItem,
    | 'taskId'
    | 'activityId'
    | 'activityName'
    | 'activityType'
    | 'assignee'
    | 'startTime'
    | 'endTime'
    | 'canceled'
  >[];
  open: readonly Task[];
  plan: PlanContent | null;
  eigenDeadlines: Record<string, string>;
}): BordTaak[] {
  const mijn = new Map(
    open.filter((t) => t.processInstanceId === instanceId).map((t) => [t.id, t])
  );
  const taak = (
    id: string,
    nodeId: string,
    naam: string,
    gestart: string,
    rest: Pick<BordTaak, 'assignee' | 'klaarOp' | 'task'>
  ): BordTaak => ({
    id,
    fase,
    nodeId,
    naam: opEenRegel(naam),
    rol: rolVan(model, nodeId),
    deadline:
      plan && model ? taskDeadline(plan, fase, model, nodeId, start, calendarDay(gestart)) : null,
    eigen: parseDay(eigenDeadlines[id]),
    ...rest,
  });

  const uit: BordTaak[] = [];
  for (const h of history) {
    if (h.activityType !== 'userTask' || h.canceled || !h.taskId) continue;
    const task = h.endTime ? undefined : mijn.get(h.taskId);
    mijn.delete(h.taskId);
    uit.push(
      taak(h.taskId, h.activityId, h.activityName ?? h.activityId, h.startTime, {
        assignee: (task ?? h).assignee ?? null,
        klaarOp: h.endTime ? calendarDay(h.endTime) : null,
        task,
      })
    );
  }
  // Tasks that started after the history was read.
  for (const task of mijn.values())
    uit.push(
      taak(task.id, task.taskDefinitionKey, task.name, task.created, {
        assignee: task.assignee ?? null,
        klaarOp: null,
        task,
      })
    );
  return uit;
}

/** The date that counts for the action owner: their own when it is earlier. */
export const geldend = ({ deadline, eigen }: BordTaak): Date | null =>
  eigen && deadline && eigen < deadline ? eigen : deadline;

export function taakStatus(t: BordTaak, vandaag: Date): PlanStatus | null {
  if (t.klaarOp) return 'done';
  return t.deadline && deadlineStatus(t.deadline, vandaag, t.eigen ?? undefined);
}

export type TaakFilter = 'open' | 'soon' | 'late' | 'done';
export const TAAK_FILTERS: [TaakFilter, string][] = [
  ['open', 'Openstaand'],
  ['soon', 'Deadline < 2 dagen'],
  ['late', 'Te laat'],
  ['done', 'Afgerond'],
];
export const inFilter = (f: TaakFilter, vandaag: Date) => (t: BordTaak) =>
  f === 'open' ? !t.klaarOp : taakStatus(t, vandaag) === f;

export const telTaken = (
  taken: BordTaak[],
  vandaag: Date
): Record<'open' | 'soon' | 'late', number> => {
  const tel = (f: TaakFilter) => taken.filter(inFilter(f, vandaag)).length;
  return { open: tel('open'), soon: tel('soon'), late: tel('late') };
};
