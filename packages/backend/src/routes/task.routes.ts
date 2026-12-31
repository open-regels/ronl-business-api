import axios from 'axios';
import express from 'express';
import type { Request, Response } from 'express';
import { jwtMiddleware } from '@auth/jwt.middleware';
import { tenantMiddleware } from '@middleware/tenant.middleware';
import { operatonService } from '@services/operaton.service';
import { edocsAuthorVariables, withoutEdocsAuthor } from '@services/edocs-author';
import { edocsService } from '@services/edocs.service';
import { checkTaskCompletion } from '@services/rip-documents/rip-documents.service';
import { isLinkVariable } from '../rip-swimlane/linked-docs';
import { createLogger } from '@utils/logger';
import { sendProblem } from '@utils/problem';
import { auditLog } from '@middleware/audit.middleware';
import { OperatonVariable, Task } from '@ronl/shared';
import { toOperatonVariable } from '@utils/operaton-variables';
import { denyTenant, reservedVariablesIn, tenantAllows } from '@auth/tenant-access';
import { mayWorkTask, refuseNonCandidate } from '@auth/task-access';
import { db } from '@services/audit.service';
import { calendarDay, checkOwnDeadline, isoDay, parseDay } from '@ronl/shared';
import { metLogregel, schrijfRegel } from '@/infra-planning/logboek';
import { zetEigenDeadline } from '@/infra-planning/planning.db';
import { bordPersonen } from '@/infra-planning/personen';
import {
  berekendeDeadline,
  claimRegel,
  magBeheren,
  magPlannen,
  ripTaak,
  taakRegel,
  weiger,
  weigerAfronden,
} from '@/infra-planning/rip-taak';

const router = express.Router();
const logger = createLogger('task-routes');

// All task routes require authentication and tenant context
router.use(jwtMiddleware);
router.use(tenantMiddleware);

/**
 * The tenant a task belongs to is its process instance's municipality
 * variable -- the only tenant label access checks read (#218, #219) -- not
 * Operaton's task.tenantId, which is the deployment's. For a task in a
 * called subprocess this is the child instance's copy, inherited through
 * <camunda:in variables="all"/>.
 */
async function taskMunicipality(task: Task): Promise<unknown> {
  // getAccessVariables, not getProcessVariables: a deserialising read can
  // write an object variable back and collide with another read (ENGINE-03005).
  const { municipality } = await operatonService.getAccessVariables(task.processInstanceId);
  return municipality;
}

/**
 * GET /v1/task
 * List open tasks for the authenticated caseworker's municipality.
 * Caseworkers see all unassigned tasks for their tenant.
 */
router.get('/', async (req, res) => {
  if (!req.user) {
    return sendProblem(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Authentication required',
    });
  }

  try {
    // Filter Operaton's task list by the caller's Keycloak realm roles so users
    // only see tasks they could actually claim. Candidate groups in the BPMN
    // map 1:1 to realm role names in this platform (manager, hr-medewerker,
    // board-secretary, etc.), so passing req.user.roles verbatim is correct.
    const tasks = await operatonService.getUserTasks(
      req.user.userId,
      req.user.tenantId,
      req.user.roles
    );

    auditLog(req, 'task.list', 'success', { tenantId: req.user.tenantId, count: tasks.length });

    res.json({ success: true, data: tasks });
  } catch (error) {
    logger.error('Failed to list tasks', {
      tenantId: req.user.tenantId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    sendProblem(res, req, {
      status: 500,
      code: 'TASK_LIST_FAILED',
      detail: 'Failed to retrieve tasks',
    });
  }
});

/**
 * GET /v1/task/history
 * List completed tasks for the authenticated caseworker's tenant.
 * Uses Operaton historic task API filtered by municipality variable.
 */
router.get('/history', async (req, res) => {
  if (!req.user) {
    return sendProblem(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Authentication required',
    });
  }

  try {
    const tasks = await operatonService.getCompletedTasks(req.user.tenantId);

    auditLog(req, 'task.history', 'success', {
      tenantId: req.user.tenantId,
      count: tasks.length,
    });

    res.json({ success: true, data: tasks });
  } catch (error) {
    logger.error('Failed to list completed tasks', {
      tenantId: req.user?.tenantId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    sendProblem(res, req, {
      status: 500,
      code: 'TASK_HISTORY_FAILED',
      detail: 'Failed to retrieve completed tasks',
    });
  }
});

/**
 * GET /v1/task/:id
 * Get a single task by ID.
 */
router.get('/:id', async (req, res) => {
  if (!req.user) {
    return sendProblem(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Authentication required',
    });
  }

  const { id } = req.params;

  try {
    const task = await operatonService.getTask(id);

    const taskTenant = await taskMunicipality(task);
    if (!tenantAllows(req.user, taskTenant)) {
      return denyTenant(req, res, { taskId: id, taskTenant });
    }

    res.json({ success: true, data: task });
  } catch (error) {
    logger.error('Failed to get task', {
      taskId: id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    sendProblem(res, req, { status: 404, code: 'TASK_NOT_FOUND', detail: 'Task not found' });
  }
});

/**
 * GET /v1/task/:id/variables
 * Get all variables of a task's process instance.
 * Used to populate the caseworker task detail form.
 */
router.get('/:id/variables', async (req, res) => {
  if (!req.user) {
    return sendProblem(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Authentication required',
    });
  }

  const { id } = req.params;

  try {
    const task = await operatonService.getTask(id);

    const taskTenant = await taskMunicipality(task);
    if (!tenantAllows(req.user, taskTenant)) {
      return denyTenant(req, res, { taskId: id, taskTenant });
    }

    // The full read only once access is settled: these are returned.
    const variables = await operatonService.getProcessVariables(task.processInstanceId);

    // Return plain values; the eDOCS author is the backend's own (spec §6)
    const plainVariables: Record<string, unknown> = {};
    for (const [key, variable] of Object.entries(withoutEdocsAuthor(variables))) {
      plainVariables[key] = (variable as OperatonVariable).value;
    }

    res.json({ success: true, data: plainVariables });
  } catch (error) {
    logger.error('Failed to get task variables', {
      taskId: id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    sendProblem(res, req, {
      status: 500,
      code: 'TASK_VARIABLES_FAILED',
      detail: 'Failed to retrieve task variables',
    });
  }
});

/**
 * GET /v1/task/:id/form-schema
 * Proxy the deployed task form schema for a user task.
 * Only Camunda Forms (JSON, schemaVersion 16) are supported.
 * Returns 415 if the deployed form is an embedded HTML form.
 *
 * Note: named /form-schema (not /form) because GET /task/:id/form is already
 * taken by Operaton's own "Get Form Key" meaning — returning only { key, contextPath }.
 */
router.get('/:id/form-schema', async (req, res) => {
  if (!req.user) {
    return sendProblem(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Authentication required',
    });
  }

  const { id } = req.params;

  try {
    const task = await operatonService.getTask(id);

    const taskTenant = await taskMunicipality(task);
    if (!tenantAllows(req.user, taskTenant)) {
      return denyTenant(req, res, { taskId: id, taskTenant });
    }

    const { data, contentType } = await operatonService.getDeployedTaskForm(id);

    if (!contentType.includes('application/json')) {
      return sendProblem(res, req, {
        status: 415,
        code: 'UNSUPPORTED_FORM_TYPE',
        detail: `Task '${id}' has an embedded HTML form. Only Camunda Forms (JSON) are supported.`,
      });
    }

    const schema = JSON.parse(data);
    res.json({ success: true, data: schema });
  } catch (error) {
    logger.error('Failed to fetch task form schema', {
      taskId: id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    const status =
      axios.isAxiosError(error) &&
      (error.response?.status === 404 || error.response?.status === 400)
        ? 404
        : 500;
    sendProblem(res, req, {
      status: status,
      code: status === 404 ? 'FORM_NOT_FOUND' : 'FORM_FETCH_FAILED',
      detail:
        status === 404
          ? `No deployed form found for task '${id}'`
          : 'Failed to retrieve task form schema',
    });
  }
});

/**
 * POST /v1/task/:id/claim
 * Claim a task for the caller, who must be one of the people it names.
 */
router.post('/:id/claim', async (req, res) => {
  if (!req.user) {
    return sendProblem(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Authentication required',
    });
  }

  const { id } = req.params;

  try {
    const task = await operatonService.getTask(id);

    const taskTenant = await taskMunicipality(task);
    if (!tenantAllows(req.user, taskTenant)) {
      return denyTenant(req, res, { taskId: id, taskTenant });
    }

    if (await refuseNonCandidate(req, res, req.user, task, 'task.claim')) return;

    const { userId, tenantId } = req.user;
    const claim = () => operatonService.claimTask(id, userId);
    const rip = await ripTaak(task, tenantId);
    if (rip) await metLogregel(req, claimRegel(req, rip), claim);
    else await claim();

    auditLog(req, 'task.claim', 'success', { taskId: id, userId: req.user.userId });

    res.json({ success: true, data: { taskId: id, assignee: req.user.userId } });
  } catch (error) {
    logger.error('Failed to claim task', {
      taskId: id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    sendProblem(res, req, {
      status: 500,
      code: 'TASK_CLAIM_FAILED',
      detail: 'Failed to claim task',
    });
  }
});

/**
 * POST /v1/task/:id/complete
 * Complete a task with the submitted variables. The caller must be one of the
 * people the task names, also when a colleague has claimed it. On the
 * Infra-board a claimed task is its action owner's: only they finish it, or
 * someone who manages the project's tasks, and then the log says so.
 */
router.post('/:id/complete', async (req, res) => {
  if (!req.user) {
    return sendProblem(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Authentication required',
    });
  }

  const { id } = req.params;
  const { variables = {} } = req.body;

  try {
    const task = await operatonService.getTask(id);

    const taskTenant = await taskMunicipality(task);
    if (!tenantAllows(req.user, taskTenant)) {
      return denyTenant(req, res, { taskId: id, taskTenant });
    }

    const rip = await ripTaak(task, req.user.tenantId);
    if (rip) {
      if (await weigerAfronden(req, res, rip)) return;
    } else if (await refuseNonCandidate(req, res, req.user, task, 'task.complete')) return;

    // The tenant label and the applicant are set at start and must not be
    // rewritten by a completion (#218): Operaton would store them on the
    // process instance and move the case.
    const reserved = reservedVariablesIn(variables);
    if (reserved.length > 0) {
      auditLog(req, 'task.complete', 'failure', {
        taskId: id,
        reason: 'RESERVED_VARIABLE',
        reserved,
      });
      return sendProblem(res, req, {
        status: 400,
        code: 'RESERVED_VARIABLE',
        detail: `Variables set at process start cannot be changed: ${reserved.join(', ')}`,
        extensions: { reserved },
      });
    }

    // Links to eDOCS documents are written only by the link and upload
    // routes, which check the document and the caller. One sent here would
    // skip those checks, so it is dropped rather than stored.
    const sent: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(variables as Record<string, unknown>)) {
      if (isLinkVariable(key)) continue;
      sent[key] = value;
    }

    // Linked documents, B+ figures and the kredietcheck must be complete
    // before the task may close (Infra-board documenten). A server check, not
    // only a disabled button: the API refuses as the UI does.
    //
    // A map's checklist is read as the eDOCS service account, not as the
    // person (#498): the link route already checked the person's own access
    // to the folder, and the gate learns only which checklist names are
    // present, nothing it returns. A listing that fails counts every item
    // as missing, so the completion is refused rather than let through.
    const documentCheck = await checkTaskCompletion(task, sent, edocsService);
    if (documentCheck.missing.length > 0) {
      auditLog(req, 'task.complete', 'failure', {
        taskId: id,
        reason: 'LINKED_DOCUMENT_MISSING',
        missing: documentCheck.missing.map((m) => `${m.slug}:${m.what}`),
      });
      return sendProblem(res, req, {
        status: 422,
        code: 'LINKED_DOCUMENT_MISSING',
        detail: `Deze taak kan nog niet worden afgerond. Nog nodig: ${documentCheck.missing
          .map((m) => m.label)
          .join(', ')}.`,
        extensions: { missing: documentCheck.missing },
      });
    }

    // Transform plain values to Operaton variable format
    const operatonVariables: Record<string, OperatonVariable> = {};
    for (const [key, value] of Object.entries(sent)) {
      operatonVariables[key] = toOperatonVariable(value);
    }
    // Figures and the projectkrediet as Long, and the kredietcheck suggestion
    // as recomputed here -- never as sent.
    Object.assign(operatonVariables, documentCheck.variables);
    // The member of staff who completed it is the employee later archiving is
    // done for (spec §6). The reserved check above has already refused a sent value.
    Object.assign(operatonVariables, edocsAuthorVariables(req.user));

    const complete = () => operatonService.completeTask(id, { variables: operatonVariables });
    if (rip && task.assignee !== req.user.userId) {
      const regel = taakRegel(req, rip, { actie: 'taak-afgehandeld', van: task.assignee ?? null });
      await metLogregel(req, regel, complete);
    } else await complete();

    auditLog(req, 'task.complete', 'success', { taskId: id, userId: req.user.userId });

    res.json({ success: true, data: { taskId: id, status: 'completed' } });
  } catch (error) {
    logger.error('Failed to complete task', {
      taskId: id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    sendProblem(res, req, {
      status: 500,
      code: 'TASK_COMPLETE_FAILED',
      detail: 'Failed to complete task',
    });
  }
});

/**
 * PUT /v1/task/:id/eigen-deadline   { datum }
 * DELETE /v1/task/:id/eigen-deadline
 * A deadline of one's own on a RIP task, never later than the calculated one.
 * For the action owner and whoever may manage the task.
 */
const eigenDeadline = async (req: Request, res: Response) => {
  const { id } = req.params;
  const datum = req.method === 'DELETE' ? null : parseDay(req.body?.datum);
  if (req.method !== 'DELETE' && !datum) {
    return sendProblem(res, req, {
      status: 400,
      code: 'INVALID_REQUEST',
      detail: 'datum is a day, as YYYY-MM-DD.',
    });
  }
  try {
    const task = await operatonService.getTask(id);
    const taskTenant = await taskMunicipality(task);
    if (!req.user || !tenantAllows(req.user, taskTenant)) {
      return denyTenant(req, res, { taskId: id, taskTenant });
    }
    const { tenantId } = req.user;
    const rip = await ripTaak(task, tenantId);
    if (!rip || !magPlannen(req, rip)) return weiger(req, res, task, 'task.eigen-deadline');

    const deadline = await berekendeDeadline(rip);
    if (datum) {
      const fout = deadline
        ? checkOwnDeadline(datum, deadline, calendarDay(new Date()))
        : 'Deze taak heeft geen deadline uit de planning.';
      if (fout) {
        return sendProblem(res, req, {
          status: 422,
          code: 'EIGEN_DEADLINE_ONGELDIG',
          detail: fout,
          extensions: { deadline: deadline && isoDay(deadline) },
        });
      }
    }
    const naar = datum && isoDay(datum);
    await db.tx(async (t) => {
      const van = await zetEigenDeadline(t, tenantId, id, naar);
      if (van !== naar)
        await schrijfRegel(t, req, taakRegel(req, rip, { actie: 'eigen-deadline', van, naar }));
    });
    res.json({
      success: true,
      data: { taskId: id, eigenDeadline: naar, deadline: deadline && isoDay(deadline) },
    });
  } catch (error) {
    logger.error('Failed to set own deadline', {
      taskId: id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    const weg = axios.isAxiosError(error) && error.response?.status === 404;
    sendProblem(res, req, {
      status: weg ? 404 : 500,
      code: weg ? 'TASK_NOT_FOUND' : 'EIGEN_DEADLINE_FAILED',
      detail: weg ? 'Task not found' : 'The deadline could not be saved. Nothing was changed.',
    });
  }
};
/**
 * Reads a RIP task its caller may manage, with the people it can go to: those
 * the board knows with a role the task accepts. Null when it has answered.
 */
async function overTeZetten(req: Request, res: Response) {
  const task = await operatonService.getTask(req.params.id);
  const taskTenant = await taskMunicipality(task);
  if (!req.user || !tenantAllows(req.user, taskTenant)) {
    denyTenant(req, res, { taskId: task.id, taskTenant });
    return null;
  }
  const { tenantId } = req.user;
  const rip = await ripTaak(task, tenantId);
  if (!rip || !magBeheren(req, rip)) {
    weiger(req, res, task, 'task.assignee');
    return null;
  }
  const [candidates, personen] = await Promise.all([
    operatonService.getTaskCandidates(task.id),
    bordPersonen(tenantId),
  ]);
  const mogelijk = personen.filter((p) =>
    // Without the assignee: being it now says nothing about having the role.
    mayWorkTask({ userId: p.id, roles: p.rollen }, {}, candidates)
  );
  return { task, rip, personen, mogelijk };
}

const overzettenMislukt = (req: Request, res: Response, error: unknown) => {
  logger.error('Failed to reassign task', {
    taskId: req.params.id,
    error: error instanceof Error ? error.message : 'Unknown error',
  });
  const weg = axios.isAxiosError(error) && error.response?.status === 404;
  sendProblem(res, req, {
    status: weg ? 404 : 500,
    code: weg ? 'TASK_NOT_FOUND' : 'TASK_ASSIGNEE_FAILED',
    detail: weg ? 'Task not found' : 'The task could not be put on another name.',
  });
};

/** GET /v1/task/:id/assignee: who has the RIP task, and who it can go to. */
router.get('/:id/assignee', async (req, res) => {
  try {
    const gevonden = await overTeZetten(req, res);
    if (!gevonden) return;
    const { task, mogelijk } = gevonden;
    res.json({
      success: true,
      data: {
        taskId: task.id,
        assignee: task.assignee ?? null,
        personen: mogelijk.map(({ id, naam }) => ({ id, naam })),
      },
    });
  } catch (error) {
    overzettenMislukt(req, res, error);
  }
});

const REDEN = { min: 4, max: 500 };

/**
 * POST /v1/task/:id/assignee   { assignee, reden }
 * Puts a RIP task on another name. For whoever manages the project's tasks;
 * the reason goes in the log. Deadlines stay as they are.
 */
router.post('/:id/assignee', async (req, res) => {
  const { assignee } = req.body ?? {};
  const reden = typeof req.body?.reden === 'string' ? req.body.reden.trim() : '';
  if (typeof assignee !== 'string' || reden.length < REDEN.min || reden.length > REDEN.max) {
    return sendProblem(res, req, {
      status: 400,
      code: 'INVALID_REQUEST',
      detail: `assignee and a reden of ${REDEN.min} to ${REDEN.max} characters are required.`,
    });
  }
  try {
    const gevonden = await overTeZetten(req, res);
    if (!gevonden) return;
    const { task, rip, personen, mogelijk } = gevonden;
    const persoon = mogelijk.find((p) => p.id === assignee);
    if (!persoon || task.assignee === assignee) {
      return sendProblem(res, req, {
        status: 422,
        code: 'ACTIEHOUDER_ONGELDIG',
        detail: persoon
          ? `Deze taak staat al op naam van ${persoon.naam}.`
          : 'Kies iemand met een rol voor deze taak die het Infra-board al eens heeft geopend.',
      });
    }
    const van = personen.find((p) => p.id === task.assignee)?.naam ?? task.assignee ?? null;
    await metLogregel(
      req,
      taakRegel(req, rip, { actie: 'taak-overgezet', van, naar: persoon.naam, reden }),
      () => operatonService.setTaskAssignee(task.id, persoon.id)
    );
    auditLog(req, 'task.assignee', 'success', { taskId: task.id, assignee: persoon.id });
    res.json({ success: true, data: { taskId: task.id, assignee: persoon.id } });
  } catch (error) {
    overzettenMislukt(req, res, error);
  }
});

router.put('/:id/eigen-deadline', eigenDeadline);
router.delete('/:id/eigen-deadline', eigenDeadline);

export default router;
