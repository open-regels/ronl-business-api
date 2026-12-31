import { subPhaseStatus, type Task } from '@ronl/shared';
import type { BordProject } from '../../pages/infra-board/bord-project';
import { takenVanDeelfase } from '../../pages/infra-board/taken';
import { useActivityHistory, usePhaseSwimlane } from '../../services/infra.api';

/**
 * What the board knows of one sub-phase of a project: its own run, that run's
 * history, the process model and the tasks. Null skips the requests.
 *
 * A sub-phase that is not finished or running has no run here, also when it
 * ran before: the project went back (R5.3 to R5.2) and will do it again.
 */
export function useDeelfase(
  project: BordProject,
  code: string | null,
  openTaken: readonly Task[],
  eigenDeadlines: Record<string, string>
) {
  const status = code ? subPhaseStatus(code, project.pos) : 'todo';
  const run = status === 'todo' ? undefined : project.runs.find((r) => r.code === code);
  const history = useActivityHistory(run?.instanceId ?? null);
  const model = usePhaseSwimlane(code);
  const taken =
    code && run
      ? takenVanDeelfase({
          fase: code,
          instanceId: run.instanceId,
          start: run.start,
          model: model.data,
          history: history.data ?? [],
          open: openTaken,
          plan: project.plan,
          eigenDeadlines,
        })
      : [];
  return { status, run, history, model, taken };
}

export type DeelfaseGegevens = ReturnType<typeof useDeelfase>;
