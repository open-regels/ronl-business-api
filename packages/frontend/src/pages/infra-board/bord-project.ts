/**
 * A project as "Mijn projecten" shows it: a live one, joined from its runs and
 * its stored plan and team, or an example.
 */
import {
  buildProjects,
  type LiveProject,
  type PhaseRun,
  type PlanCopy,
  type Position,
  type ProjectenPlanning,
  type ProjectTeam,
  type Projectteam,
  type RipRunRow,
} from '@ronl/shared';
import {
  finishedProjectName,
  getMockPortfolio,
  liveProjectName,
  liveProjectNumber,
} from './infra-board.data';
import type { ProjectRef } from './board-plek';

export interface BordProject {
  ref: ProjectRef;
  naam: string;
  pos: Position;
  runs: PhaseRun[];
  /** The key of its plan, team and log; null for an example project. */
  sleutel: string | null;
  team: Projectteam;
  /** Null while it is not known. */
  plan: PlanCopy | null;
}

export const teamIds = (t: Projectteam): ProjectTeam => ({
  projectleider: t.projectleider?.id ?? null,
  projectondersteuner: t.projectondersteuner?.id ?? null,
});

const GEEN_TEAM: Projectteam = { projectleider: null, projectondersteuner: null };

function liveProject(p: LiveProject, planning: ProjectenPlanning | null): BordProject {
  const { row, pos } = p;
  const opgeslagen = planning?.projecten.find((x) => x.sleutel === p.key);
  const naam = pos.state === 'loopt' ? liveProjectName : finishedProjectName;
  return {
    ref: { nr: liveProjectNumber(row.projectNumber, row.id), instanceId: row.id },
    naam: naam(row.projectName, row.phaseCode),
    pos,
    runs: p.runs,
    sleutel: p.key,
    team: opgeslagen ?? GEEN_TEAM,
    plan: opgeslagen?.plan ?? planning?.planZonderKopie ?? null,
  };
}

type Klaar = RipRunRow & { endTime: string };

export const liveProjecten = (
  active: readonly RipRunRow[] | null,
  completed: readonly Klaar[] | null,
  planning: ProjectenPlanning | null
): BordProject[] =>
  buildProjects(active ?? [], completed ?? []).map((p) => liveProject(p, planning));

export const voorbeeldProjecten = (live: readonly BordProject[]): BordProject[] =>
  getMockPortfolio()
    .filter((m) => !live.some((p) => p.ref.nr === m.nr))
    .map((m) => ({
      ref: { nr: m.nr },
      naam: m.naam,
      pos: { current: m.ripPhaseCode, state: m.ripPhaseState === 'wip' ? 'loopt' : 'wachtend' },
      runs: [],
      sleutel: null,
      team: GEEN_TEAM,
      plan: null,
    }));

/**
 * The project a reference means. A link names an instance, and the project may
 * have moved on to a later one since, so every run it had counts.
 */
export function vindProject(
  ref: ProjectRef,
  projecten: readonly BordProject[],
  rijen: readonly RipRunRow[]
): BordProject | undefined {
  const { instanceId } = ref;
  if (!instanceId) return projecten.find((p) => !p.ref.instanceId && p.ref.nr === ref.nr);
  const rij = rijen.find((r) => r.id === instanceId);
  return rij && projecten.find((p) => p.sleutel === (rij.businessKey || rij.id));
}
