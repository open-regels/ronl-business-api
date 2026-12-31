/**
 * The Infra-board's standard plan, what one project uses of it, and the log,
 * as /v1/rip and /v1/task/{id}/eigen-deadline send them.
 */
import type { RIP_ROLE } from '../rip-permissions';
import type { PlanContent, PlanCopy } from '../rip-standard-plan';

/** `lopend`: also sub-phases of running projects that have not started. */
export type PlanToepassing = 'nieuw' | 'lopend';

export interface StandaardplanningVersie {
  versie: number;
  inhoud: PlanContent;
  door: string;
  /** Why it was published, in short: 'Wijziging in wet- of regelgeving'. */
  aanleiding: string;
  toelichting: string;
  toepassenOp: PlanToepassing;
  createdAt: string;
}

/** `id` is the Keycloak user id, which decides; `naam` is what is shown. */
export interface Persoon {
  id: string;
  naam: string;
}

/** Someone who has opened the Infra-board, with the roles they had then. */
export interface BordPersoon extends Persoon {
  /** Only the roles of RIP projects and the board. */
  rollen: string[];
}

export interface Projectteam {
  projectleider: Persoon | null;
  projectondersteuner: Persoon | null;
}

/** What is stored of a project. `sleutel` is its businessKey (LiveProject.key). */
export interface ProjectPlanning extends Projectteam {
  sleutel: string;
  plan: PlanCopy;
}

export interface ProjectenPlanning {
  projecten: ProjectPlanning[];
  /** For a project that is not in the list: it started before copies were kept. */
  planZonderKopie: PlanCopy;
  /** By task id, 'YYYY-MM-DD'. The earlier of this and the calculated deadline counts. */
  eigenDeadlines: Record<string, string>;
  /** Everyone who has opened the board in the past year, by name: who can be chosen for a team. */
  personen: BordPersoon[];
}

export type LogActie =
  | 'project-gestart'
  | 'team-gewijzigd'
  | 'planning-gepubliceerd'
  | 'taak-geclaimd'
  | 'taak-afgehandeld'
  | 'taak-overgezet'
  | 'taak-ondertekening'
  | 'eigen-deadline';

/** The role someone acted in; null for the action owner. */
export type LogRol = keyof typeof RIP_ROLE | null;

export interface LogRegel {
  id: number;
  wanneer: string;
  /** Null for a change that is not about one project. */
  project: { sleutel: string; nummer: string; naam: string } | null;
  door: Persoon;
  rol: LogRol;
  actie: LogActie;
  /** What it was about: the task, or the plan version. */
  onderwerp: string;
  /** Days as 'YYYY-MM-DD'; people by name, or by user id when the name is not known. */
  van: string | null;
  naar: string | null;
  reden: string | null;
  /** The line was written, but the process engine then refused the change. */
  mislukt: boolean;
}
