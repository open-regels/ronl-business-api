/** What the process diagram shows for each step of a sub-phase. */
import type { ActivityHistoryItem, PhaseStatus, PhaseSwimlaneModel } from '@ronl/shared';
import { nodeStatusFromHistory, type StatusKey } from './rip-model';
import { taakStatus, type BordTaak } from './taken';

type Stappen = Record<string, StatusKey>;

/** From the run's own history; an open task past its calculated deadline is late. */
export function stappenVanRun(
  history: ActivityHistoryItem[],
  taken: readonly BordTaak[],
  vandaag: Date
): Stappen {
  const uit = nodeStatusFromHistory(history);
  for (const t of taken) {
    if (!t.klaarOp) uit[t.nodeId] = taakStatus(t, vandaag) === 'late' ? 'overdue' : 'active';
  }
  return uit;
}

/** An example project has no run: everything done, nothing done, or halfway. */
export function stappenVanVoorbeeld(
  model: PhaseSwimlaneModel | null,
  status: PhaseStatus
): Stappen {
  const nodes = model?.nodes ?? [];
  const midden = Math.floor(Math.max(0, ...nodes.map((n) => n.col)) / 2);
  return Object.fromEntries(
    nodes.map((n) => [
      n.id,
      status === 'done' || (status === 'current' && n.col < midden)
        ? 'done'
        : status === 'current' && n.col === midden
          ? 'active'
          : 'todo',
    ])
  );
}
