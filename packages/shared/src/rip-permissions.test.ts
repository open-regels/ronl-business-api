import { describe, expect, it } from 'vitest';
import {
  canClaimTask,
  canEditStandardPlan,
  canFinishTask,
  canManageTasks,
  inTeam,
  isTaskOwner,
  managesAll,
  type BoardUser,
} from './rip-permissions';

const user = (id: string, ...roles: string[]): BoardUser => ({ id, roles });
const team = { projectleider: 'jan', projectondersteuner: 'els' };
const nobody = { projectleider: null, projectondersteuner: null };

describe('canManageTasks', () => {
  it('lets the projectleider and projectondersteuner manage their own project', () => {
    expect(canManageTasks(user('jan', 'rip-projectleider'), team)).toBe(true);
    expect(canManageTasks(user('els', 'rip-projectondersteuner'), team)).toBe(true);
  });

  it('does not let them manage another project', () => {
    expect(canManageTasks(user('piet', 'rip-projectleider'), team)).toBe(false);
    expect(canManageTasks(user('piet', 'rip-projectondersteuner'), team)).toBe(false);
    expect(canManageTasks(user('jan', 'rip-projectleider'), nobody)).toBe(false);
  });

  it('needs the realm role as well as the place in the team', () => {
    expect(canManageTasks(user('jan'), team)).toBe(false);
    expect(canManageTasks(user('els', 'rip-projectleider'), team)).toBe(false);
  });

  it('lets the manager projectbeheersing and the administrator manage every project', () => {
    expect(canManageTasks(user('x', 'rip-manager-pb'), nobody)).toBe(true);
    expect(canManageTasks(user('x', 'infra-beheerder'), nobody)).toBe(true);
  });

  it("does not read rip-beheerder, the road's manager, as the administrator", () => {
    expect(managesAll(user('x', 'rip-beheerder'))).toBe(false);
    expect(canManageTasks(user('x', 'rip-beheerder'), team)).toBe(false);
  });

  it('gives an action owner no rights over the tasks of others', () => {
    expect(canManageTasks(user('x', 'rip-directievoerder'), team)).toBe(false);
  });
});

describe('the other rules', () => {
  it('lets only the planning role change the standard plan', () => {
    expect(canEditStandardPlan(user('x', 'infra-planning-beheer'))).toBe(true);
    expect(canEditStandardPlan(user('x', 'rip-manager-pb', 'infra-zaakmap-beheer'))).toBe(false);
  });

  it('knows who is in the team', () => {
    expect(inTeam(user('jan'), team)).toBe(true);
    expect(inTeam(user('els'), team)).toBe(true);
    expect(inTeam(user('piet'), team)).toBe(false);
  });

  it('lets someone claim an open task of a role they have', () => {
    const task = { candidateGroups: ['rip-ontwerper', 'rip-adviseur'] };
    expect(canClaimTask(user('x', 'rip-adviseur'), task)).toBe(true);
    expect(canClaimTask(user('x', 'rip-ao'), task)).toBe(false);
    expect(canClaimTask(user('x', 'rip-adviseur'), { ...task, assignee: 'y' })).toBe(false);
  });

  it("keeps a colleague's claimed task from others of the same role, not from who manages it", () => {
    const task = { assignee: 'y', candidateGroups: ['rip-adviseur'] };
    expect(canFinishTask(user('y'), task, team)).toBe(true);
    expect(canFinishTask(user('x', 'rip-adviseur'), task, team)).toBe(false);
    expect(canFinishTask(user('x', 'rip-adviseur'), { ...task, assignee: null }, team)).toBe(true);
    expect(canFinishTask(user('jan', 'rip-projectleider'), task, team)).toBe(true);
    expect(canFinishTask(user('jan', 'rip-projectleider'), task, nobody)).toBe(false);
  });

  it('knows whose task it is', () => {
    expect(isTaskOwner(user('x'), { assignee: 'x', candidateGroups: [] })).toBe(true);
    expect(isTaskOwner(user('x'), { assignee: null, candidateGroups: [] })).toBe(false);
  });
});
