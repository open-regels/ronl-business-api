/**
 * Who may do what with a RIP task. The Infra team's rule (31 Dec 2026):
 *   the action owner does their own tasks;
 *   the projectleider and projectondersteuner also manage others' tasks, in
 *   their own project;
 *   the manager projectbeheersing and an administrator do so in every project.
 *
 * The server decides; the board uses the same functions to hide what is not
 * allowed. Realm roles are not per project, so the two project roles only
 * count together with the project's team.
 */

export const RIP_ROLE = {
  projectleider: 'rip-projectleider',
  projectondersteuner: 'rip-projectondersteuner',
  managerProjectbeheersing: 'rip-manager-pb',
  /**
   * Administrator of the Infra-board. Not `rip-beheerder`: in the process
   * models that is the road's manager, a task role in R5.3, R5.4 and R6.1.
   */
  bordbeheerder: 'infra-beheerder',
  /** Publishes the standard plan. */
  planningBeheer: 'infra-planning-beheer',
} as const;

export interface BoardUser {
  id: string;
  /** Realm roles, as the token carries them. */
  roles: readonly string[];
}

/** User ids; null while nobody has been filled in. */
export interface ProjectTeam {
  projectleider: string | null;
  projectondersteuner: string | null;
}

export interface TaskOwnership {
  assignee?: string | null;
  candidateGroups: readonly string[];
}

const has = (u: BoardUser, role: string): boolean => u.roles.includes(role);

/** May manage tasks in every project. */
export const managesAll = (u: BoardUser): boolean =>
  has(u, RIP_ROLE.bordbeheerder) || has(u, RIP_ROLE.managerProjectbeheersing);

export const inTeam = (u: BoardUser, team: ProjectTeam): boolean =>
  team.projectleider === u.id || team.projectondersteuner === u.id;

/** Reassign, finish and restart a task of someone else, and set its own deadline. */
export const canManageTasks = (u: BoardUser, team: ProjectTeam): boolean =>
  managesAll(u) ||
  (team.projectleider === u.id && has(u, RIP_ROLE.projectleider)) ||
  (team.projectondersteuner === u.id && has(u, RIP_ROLE.projectondersteuner));

/** Everyone on the board may read the plan; this is for changing it. */
export const canEditStandardPlan = (u: BoardUser): boolean => has(u, RIP_ROLE.planningBeheer);

/**
 * Finish a task. Its action owner does, and whoever may manage it; a task
 * nobody has claimed is open to everyone it is meant for.
 */
export const canFinishTask = (u: BoardUser, t: TaskOwnership, team: ProjectTeam): boolean =>
  isTaskOwner(u, t) || canClaimTask(u, t) || canManageTasks(u, team);

export const isTaskOwner = (u: BoardUser, t: TaskOwnership): boolean => t.assignee === u.id;

export const canClaimTask = (u: BoardUser, t: TaskOwnership): boolean =>
  !t.assignee && t.candidateGroups.some((g) => has(u, g));
