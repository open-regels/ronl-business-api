/** A task of a RIP process: which project it is in, who may do what with it, and by when. */
import type { Request, Response } from 'express';
import {
  calendarDay,
  canFinishTask,
  canManageTasks,
  isTaskOwner,
  RIP_PHASE_KEYS,
  taskDeadline,
  type LogRegel,
  type ProjectPlanning,
  type Task,
} from '@ronl/shared';
import { auditLog } from '@middleware/audit.middleware';
import { operatonService } from '@services/operaton.service';
import { sendProblem } from '@utils/problem';
import { boardUser, persoonVan, rolIn, teamIds, type NieuweRegel } from './logboek';
import { leesProjectPlanning } from './planning.db';

export interface RipTaak {
  task: Task;
  fase: string;
  /** Start of the sub-phase, and the version of the model it runs on. */
  start: string;
  definitionId: string;
  project: NonNullable<LogRegel['project']>;
  planning: ProjectPlanning;
}

/** Null for a task of any other process, which these rules do not touch. */
export async function ripTaak(task: Task, tenantId: string): Promise<RipTaak | null> {
  const key = task.processDefinitionId?.split(':')[0];
  const fase = RIP_PHASE_KEYS.find((p) => p.processDefinitionKey === key)?.code;
  if (!fase) return null;
  const kop = await operatonService.getRipInstanceHead(task.processInstanceId);
  const sleutel = kop.businessKey || task.processInstanceId;
  return {
    task,
    fase,
    start: kop.startTime,
    definitionId: kop.processDefinitionId,
    project: { sleutel, nummer: kop.projectNumber, naam: kop.projectName },
    planning: await leesProjectPlanning(tenantId, sleutel),
  };
}

const eigenaarschap = (taak: RipTaak, candidateGroups: string[]) => ({
  assignee: taak.task.assignee ?? null,
  candidateGroups,
});

/** Projectleider and projectondersteuner of the project, and the managers of every project. */
export const magBeheren = (req: Request, taak: RipTaak): boolean =>
  canManageTasks(boardUser(req), teamIds(taak.planning));

/** The same for a project known by its key only, as the document routes have it. */
export const beheertProject = async (req: Request, sleutel: string): Promise<boolean> =>
  canManageTasks(
    boardUser(req),
    teamIds(await leesProjectPlanning(req.user?.tenantId ?? '', sleutel))
  );

/** The action owner and whoever may manage the task. */
export const magPlannen = (req: Request, taak: RipTaak): boolean =>
  isTaskOwner(boardUser(req), eigenaarschap(taak, [])) || magBeheren(req, taak);

/** Answers 403, audited, when the caller may not finish the task. Returns whether it did. */
export async function weigerAfronden(
  req: Request,
  res: Response,
  taak: RipTaak,
  action = 'task.complete'
): Promise<boolean> {
  const { groups } = await operatonService.getTaskCandidates(taak.task.id);
  if (canFinishTask(boardUser(req), eigenaarschap(taak, groups), teamIds(taak.planning)))
    return false;
  weiger(req, res, taak.task, action);
  return true;
}

export function weiger(req: Request, res: Response, task: Task, action: string): void {
  auditLog(req, action, 'failure', { taskId: task.id, reason: 'NOT_CANDIDATE' });
  sendProblem(res, req, {
    status: 403,
    code: 'NOT_CANDIDATE',
    detail: 'U mag deze taak niet uitvoeren.',
  });
}

/** The calculated deadline, on the project's own plan and the model its sub-phase runs on. */
export async function berekendeDeadline(taak: RipTaak): Promise<Date | null> {
  const model = await operatonService.getSwimlaneModelOfDefinition(taak.definitionId, taak.fase);
  return taskDeadline(
    taak.planning.plan,
    taak.fase,
    model,
    taak.task.taskDefinitionKey,
    calendarDay(taak.start),
    calendarDay(taak.task.created)
  );
}

/** A log line about this task, by this caller. */
export const taakRegel = (
  req: Request,
  taak: RipTaak,
  regel: Pick<NieuweRegel, 'actie' | 'van' | 'naar' | 'reden'>
): NieuweRegel => ({
  project: taak.project,
  onderwerp: taak.task.name,
  rol: rolIn(boardUser(req), teamIds(taak.planning)),
  taskId: taak.task.id,
  ...regel,
});

export const claimRegel = (req: Request, taak: RipTaak): NieuweRegel =>
  taakRegel(req, taak, { actie: 'taak-geclaimd', naar: persoonVan(req).naam });
