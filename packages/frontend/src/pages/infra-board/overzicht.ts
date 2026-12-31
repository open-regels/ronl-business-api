/**
 * The project overview: every live project and every example one, with its
 * schedule, its open tasks and its status.
 */
import {
  addWorkdays,
  calendarDay,
  PLAN_V1,
  phaseDays,
  phaseIndex,
  UNPLANNED_DAYS,
  type PhaseRun,
  type PhaseSwimlaneModel,
  type Position,
  type RipOpenTask,
} from '@ronl/shared';
import type { BordProject } from './bord-project';
import { getMockPortfolio, pbHash } from './infra-board.data';
import {
  buildSchedule,
  projectStatus,
  type PlanStatus,
  type ProjectStatus,
  type Segment,
} from './planning';
import { RIP_PHASES } from './rip-phases.catalog';
import { geldend, taakStatus, takenVanDeelfase, type BordTaak } from './taken';

export interface OverzichtRij {
  sleutel: string;
  project: BordProject;
  voorbeeld: boolean;
  /** Empty while the project's plan is not known. */
  schema: Segment[];
  /** Null when it is not known: an example has no tasks, or they could not be read. */
  open: { aantal: number; teLaat: number; eerste: Date | null } | null;
  /** Null when the tasks or deadlines behind it are not known. */
  status: ProjectStatus | null;
}

/** The end of the last sub-phase: real when the project is finished, else an expectation. */
export const gereed = (r: OverzichtRij): Date | null => r.schema.at(-1)?.to ?? null;

const nogOpen = (taken: readonly BordTaak[], vandaag: Date): Exclude<PlanStatus, 'done'>[] =>
  taken
    .map((t) => taakStatus(t, vandaag))
    .filter((s): s is Exclude<PlanStatus, 'done'> => !!s && s !== 'done');

function liveRij(
  project: BordProject,
  openTaken: readonly RipOpenTask[] | null,
  modellen: ReadonlyMap<string, PhaseSwimlaneModel>,
  eigenDeadlines: Record<string, string>,
  vandaag: Date
): OverzichtRij {
  const { pos, plan, runs } = project;
  const schema = plan ? buildSchedule(runs, pos, vandaag, plan.lines) : [];
  const taken =
    openTaken &&
    runs.flatMap((run) => {
      const vanRun = openTaken.filter((t) => t.processInstanceId === run.instanceId);
      return takenVanDeelfase({
        fase: run.code,
        instanceId: run.instanceId,
        start: run.start,
        model: modellen.get(run.code) ?? null,
        // As history, not as the user's own: these are tasks of every role.
        history: vanRun.map((t) => ({
          taskId: t.id,
          activityId: t.taskDefinitionKey,
          activityName: t.name,
          activityType: 'userTask',
          assignee: t.assignee,
          startTime: t.created,
          endTime: null,
          canceled: false,
        })),
        open: [],
        plan,
        eigenDeadlines,
      });
    });
  const statussen = nogOpen(taken ?? [], vandaag);
  const status = projectStatus(pos, schema, statussen);
  // Late is certain with one late thing; the rest only when everything is known.
  const bekend = !!plan && !!taken && taken.every((t) => modellen.has(t.fase));
  const data = (taken ?? []).map(geldend).filter((d): d is Date => !!d);
  return {
    sleutel: project.sleutel!,
    project,
    voorbeeld: false,
    schema,
    open: taken && {
      aantal: taken.length,
      teLaat: statussen.filter((s) => s === 'late').length,
      eerste: data.length ? new Date(Math.min(...data.map(Number))) : null,
    },
    status: bekend || status === 'late' || status === 'done' ? status : null,
  };
}

/**
 * Made-up runs for an example project, laid along the standard plan so that it
 * is where its example data says it is today. The same project gets the same
 * runs every day; only today moves.
 */
export function voorbeeldRuns(
  nr: string,
  pos: Position,
  teLaat: boolean,
  vandaag: Date
): PhaseRun[] {
  const duur = (code: string) => phaseDays(PLAN_V1.lines, code) ?? UNPLANNED_DAYS;
  const los = pbHash(`${nr}|planning`);
  const dagen = duur(pos.current);
  const loopt = pos.state === 'loopt';
  // Workdays between the start of the current sub-phase and today.
  const bezig = teLaat ? dagen + 5 + (los % 15) : 1 + (los % Math.max(1, dagen - 1));
  const eind = addWorkdays(vandaag, -(1 + (los % 15)));
  const run = (code: string, start: Date, end?: Date): PhaseRun => ({
    code,
    instanceId: '',
    start,
    ...(end ? { end } : {}),
  });
  const runs = [
    loopt
      ? run(pos.current, addWorkdays(vandaag, -bezig))
      : run(pos.current, addWorkdays(eind, 1 - dagen), eind),
  ];
  for (let i = phaseIndex(pos.current) - 1; i >= 0; i--) {
    const { code } = RIP_PHASES[i];
    const end = addWorkdays(runs[0].start, -1);
    runs.unshift(run(code, addWorkdays(end, 1 - duur(code)), end));
  }
  return runs;
}

function voorbeeldRij(project: BordProject, vandaag: Date): OverzichtRij {
  const { ref, pos } = project;
  const teLaat = getMockPortfolio().find((m) => m.nr === ref.nr)?.health === 'rood';
  const runs = voorbeeldRuns(ref.nr, pos, teLaat, vandaag);
  const schema = buildSchedule(runs, pos, vandaag, PLAN_V1.lines);
  return {
    sleutel: `voorbeeld-${ref.nr}`,
    project,
    voorbeeld: true,
    schema,
    open: null,
    status: projectStatus(pos, schema, []),
  };
}

export function overzichtRijen({
  live,
  voorbeelden,
  openTaken,
  modellen,
  eigenDeadlines,
  nu,
}: {
  live: readonly BordProject[];
  voorbeelden: readonly BordProject[];
  /** Null when they could not be read. */
  openTaken: readonly RipOpenTask[] | null;
  modellen: ReadonlyMap<string, PhaseSwimlaneModel>;
  eigenDeadlines: Record<string, string>;
  nu: Date;
}): OverzichtRij[] {
  const vandaag = calendarDay(nu);
  return [
    ...live.map((p) => liveRij(p, openTaken, modellen, eigenDeadlines, vandaag)),
    ...voorbeelden.map((p) => voorbeeldRij(p, vandaag)),
  ];
}
