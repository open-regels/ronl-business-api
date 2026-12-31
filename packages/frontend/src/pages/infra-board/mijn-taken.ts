/**
 * "Mijn taken": the tasks on this user's name in every live project, and the
 * unclaimed ones their role may claim in the projects they lead or support.
 */
import {
  calendarDay,
  inTeam,
  type BoardUser,
  type HistoricTask,
  type PhaseSwimlaneModel,
  type RipRunRow,
  type Task,
} from '@ronl/shared';
import { teamIds, type BordProject } from './bord-project';
import { takenVanDeelfase, type BordTaak } from './taken';

export interface MijnTaak extends BordTaak {
  project: BordProject;
}

/** The tasks that are mine, per run of a sub-phase. */
export interface MijnRun {
  project: BordProject;
  rij: RipRunRow;
  open: Task[];
  klaar: HistoricTask[];
}

/** The engine also lists a task as finished when its process was stopped. */
const isAfgerond = (t: HistoricTask) => !t.deleteReason || t.deleteReason === 'completed';

export function mijnRuns({
  ik,
  projecten,
  rijen,
  open,
  klaar,
}: {
  ik: BoardUser;
  projecten: readonly BordProject[];
  /** Every run, running or finished: a task names its run, not its project. */
  rijen: readonly RipRunRow[];
  /** GET /v1/task: only what this user's roles may work on. */
  open: readonly Task[];
  klaar: readonly HistoricTask[];
}): MijnRun[] {
  return rijen.flatMap((rij) => {
    const project = projecten.find((p) => p.sleutel === (rij.businessKey || rij.id));
    if (!project) return [];
    const mijnProject = inTeam(ik, teamIds(project.team));
    const run: MijnRun = {
      project,
      rij,
      open: open.filter(
        (t) => t.processInstanceId === rij.id && (t.assignee ? t.assignee === ik.id : mijnProject)
      ),
      klaar: klaar.filter(
        (t) => t.processInstanceId === rij.id && t.assignee === ik.id && isAfgerond(t)
      ),
    };
    return run.open.length || run.klaar.length ? [run] : [];
  });
}

export const mijnTaken = (
  runs: readonly MijnRun[],
  modellen: ReadonlyMap<string, PhaseSwimlaneModel>,
  eigenDeadlines: Record<string, string>
): MijnTaak[] =>
  runs.flatMap(({ project, rij, open, klaar }) =>
    takenVanDeelfase({
      fase: rij.phaseCode,
      instanceId: rij.id,
      start: calendarDay(rij.startTime),
      model: modellen.get(rij.phaseCode) ?? null,
      history: klaar.map((t) => ({
        taskId: t.id,
        activityId: t.taskDefinitionKey,
        activityName: t.name,
        activityType: 'userTask',
        assignee: t.assignee,
        startTime: t.startTime,
        endTime: t.endTime,
        canceled: false,
      })),
      open,
      plan: project.plan,
      eigenDeadlines,
    }).map((t) => ({ ...t, project }))
  );
