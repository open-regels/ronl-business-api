/**
 * What the Infra-board adds to /v1/task: who finishes a claimed RIP task, own
 * deadlines, and the log line without which nothing changes. The rules are the
 * real ones; storage and the engine are mocked.
 */
import type { NextFunction, Request, Response } from 'express';

let mockUser: Record<string, unknown> | undefined;
jest.mock('@auth/jwt.middleware', () => ({
  jwtMiddleware: (req: Request, _res: Response, next: NextFunction) => {
    req.user = mockUser as unknown as Request['user'];
    next();
  },
}));
jest.mock('@middleware/tenant.middleware', () => ({
  tenantMiddleware: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
jest.mock('@middleware/audit.middleware', () => ({ auditLog: jest.fn() }));
const mockInsert = jest.fn();
jest.mock('@services/audit.service', () => ({
  db: { tx: jest.fn(), none: jest.fn() },
  insertAuditLog: (...a: unknown[]) => mockInsert(...a),
}));
jest.mock('@services/operaton.service', () => ({
  operatonService: {
    getTask: jest.fn(),
    getAccessVariables: jest.fn(),
    getTaskCandidates: jest.fn(),
    getRipInstanceHead: jest.fn(),
    getSwimlaneModelOfDefinition: jest.fn(),
    claimTask: jest.fn(),
    completeTask: jest.fn(),
    setTaskAssignee: jest.fn(),
  },
}));
jest.mock('@services/edocs.service', () => ({ edocsService: {} }));
jest.mock('@services/rip-documents/rip-documents.service', () => ({
  checkTaskCompletion: jest.fn(async () => ({ missing: [], variables: {} })),
}));
const mockPersonen = jest.fn();
jest.mock('@/infra-planning/personen', () => ({
  bordPersonen: (...a: unknown[]) => mockPersonen(...a),
}));
jest.mock('@/infra-planning/planning.db', () => ({
  leesProjectPlanning: jest.fn(),
  zetEigenDeadline: jest.fn(),
}));
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import express from 'express';
import request from 'supertest';
import { PLAN_V1 } from '@ronl/shared';
import { versionMiddleware } from '@middleware/version.middleware';
import { db } from '@services/audit.service';
import { operatonService } from '@services/operaton.service';
import { expectToMatchOperation } from '@/openapi/testing/conformance';
import { leesProjectPlanning, zetEigenDeadline } from '@/infra-planning/planning.db';
import taskRouter from './task.routes';

const svc = operatonService as unknown as Record<string, jest.Mock>;
const planning = leesProjectPlanning as jest.Mock;
const zet = zetEigenDeadline as jest.Mock;
const app = express();
app.use(versionMiddleware);
app.use(express.json());
app.use('/v1/task', taskRouter);

const task = {
  id: 't1',
  name: 'Opstellen concept VO',
  created: '2026-12-14T09:00:00.000+0000',
  assignee: 'els',
  processInstanceId: 'pi-1',
  taskDefinitionKey: 'Task_OpstellenConceptVO',
  processDefinitionId: 'RipR22Process:3:x',
};
const als = (userId: string, ...roles: string[]) => {
  mockUser = { userId, tenantId: 'flevoland', displayName: `Naam ${userId}`, roles };
};

beforeEach(() => {
  jest.clearAllMocks();
  // Only the clock: supertest needs real timers.
  jest.useFakeTimers({
    now: new Date('2026-12-21T09:00:00Z'),
    doNotFake: [
      'nextTick',
      'setImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
    ],
  });
  mockInsert.mockResolvedValue(7);
  (db.tx as jest.Mock).mockImplementation((doe: (t: unknown) => unknown) => doe(db));
  svc.getTask.mockResolvedValue(task);
  svc.getAccessVariables.mockResolvedValue({ municipality: 'flevoland' });
  svc.getTaskCandidates.mockResolvedValue({ groups: ['rip-ontwerper'], users: [] });
  svc.getRipInstanceHead.mockResolvedValue({
    processDefinitionId: 'RipR22Process:3:x',
    businessKey: 'k',
    startTime: '2026-12-14T09:00:00.000+0000',
    projectNumber: '24102',
    projectName: 'Weg',
  });
  svc.getSwimlaneModelOfDefinition.mockResolvedValue({
    phaseCode: 'R2.2',
    lanes: [],
    edges: [],
    nodes: [
      { id: task.taskDefinitionKey, bpmnId: 'x', kind: 'task', col: 0, row: 0, label: task.name },
    ],
  });
  svc.claimTask.mockResolvedValue(undefined);
  svc.completeTask.mockResolvedValue(undefined);
  svc.setTaskAssignee.mockReset().mockResolvedValue(undefined);
  mockPersonen.mockResolvedValue([
    { id: 'els', naam: 'Els', rollen: ['rip-ontwerper'] },
    { id: 'piet', naam: 'Piet', rollen: ['rip-ontwerper'] },
    { id: 'kim', naam: 'Kim', rollen: ['rip-projectleider'] },
  ]);
  planning.mockResolvedValue({
    sleutel: 'k',
    projectleider: { id: 'jan', naam: 'Jan' },
    projectondersteuner: { id: 'ria', naam: 'Ria' },
    plan: { version: 1, ...PLAN_V1 },
  });
  zet.mockResolvedValue(null);
});
afterEach(() => jest.useRealTimers());

const inEigenProject = (id: string) =>
  planning.mockResolvedValue({
    sleutel: 'k',
    projectleider: { id, naam: id },
    projectondersteuner: null,
    plan: { version: 1, ...PLAN_V1 },
  });

describe('finishing a claimed task', () => {
  const complete = () => request(app).post('/v1/task/t1/complete').send({ variables: {} });

  it.each([
    ['the action owner', 'els', [], 200],
    ['a colleague of the same role', 'piet', ['rip-ontwerper'], 403],
    ['the projectleider', 'jan', ['rip-projectleider'], 200],
    ['the projectondersteuner', 'ria', ['rip-projectondersteuner'], 200],
    ['the projectleider of another project', 'kim', ['rip-projectleider'], 403],
    ['the manager projectbeheersing', 'x', ['rip-manager-pb'], 200],
    ['the administrator', 'x', ['infra-beheerder'], 200],
    ["the road's manager", 'x', ['rip-beheerder'], 403],
  ])('by %s', async (_wie, id, roles, status) => {
    als(id as string, ...(roles as string[]));
    const res = await complete();
    expect(res.status).toBe(status);
    expectToMatchOperation(res, 'post', '/task/{id}/complete');
    expect(svc.completeTask).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it('is logged with whose task it was, when it was not their own', async () => {
    als('els');
    await complete();
    expect(mockInsert).not.toHaveBeenCalled();
    als('jan', 'rip-projectleider');
    await complete();
    expect(mockInsert.mock.calls[0][1].details).toMatchObject({
      onderwerp: task.name,
      van: 'els',
      rol: 'projectleider',
    });
  });

  it('is open to the role when nobody claimed it', async () => {
    svc.getTask.mockResolvedValue({ ...task, assignee: null });
    als('piet', 'rip-ontwerper');
    expect((await complete()).status).toBe(200);
    expect(mockInsert.mock.calls[0][1].details.van).toBeNull();
  });
});

describe('no change without a log line', () => {
  beforeEach(() => mockInsert.mockRejectedValue(new Error('db down')));

  it('does not claim', async () => {
    als('piet', 'rip-ontwerper');
    expect((await request(app).post('/v1/task/t1/claim')).status).toBe(500);
    expect(svc.claimTask).not.toHaveBeenCalled();
  });

  it('does not finish for someone else', async () => {
    als('jan', 'rip-projectleider');
    const res = await request(app).post('/v1/task/t1/complete').send({ variables: {} });
    expect(res.status).toBe(500);
    expect(svc.completeTask).not.toHaveBeenCalled();
  });

  it('does not keep an own deadline', async () => {
    als('els');
    const res = await request(app).put('/v1/task/t1/eigen-deadline').send({ datum: '2026-12-22' });
    expect(res.status).toBe(500);
  });
});

it('claims a RIP task with a log line', async () => {
  als('piet', 'rip-ontwerper');
  svc.getRipInstanceHead.mockResolvedValue({
    ...(await svc.getRipInstanceHead()),
    businessKey: null,
  });
  expect((await request(app).post('/v1/task/t1/claim')).status).toBe(200);
  expect(mockInsert.mock.calls[0][1]).toMatchObject({
    resourceId: 'pi-1',
    details: { naar: 'Naam piet', project: { nummer: '24102' } },
  });
});

describe('putting a task on another name', () => {
  const URL = '/v1/task/t1/assignee';
  const OP = '/task/{id}/assignee';
  const post = (deel: object = {}) =>
    request(app)
      .post(URL)
      .send({ assignee: 'piet', reden: 'Els is met verlof', ...deel });

  it.each([
    ['the action owner', 'els', 'rip-ontwerper', 403],
    ['the projectleider', 'jan', 'rip-projectleider', 200],
    ['the projectondersteuner', 'ria', 'rip-projectondersteuner', 200],
    ['the projectleider of another project', 'kim', 'rip-projectleider', 403],
    ['the manager projectbeheersing', 'x', 'rip-manager-pb', 200],
    ['the administrator', 'x', 'infra-beheerder', 200],
    ["the road's manager", 'x', 'rip-beheerder', 403],
  ])('by %s', async (_wie, id, rol, status) => {
    als(id, rol);
    const res = await post();
    expect(res.status).toBe(status);
    expectToMatchOperation(res, 'post', OP);
    const lijst = await request(app).get(URL);
    expect(lijst.status).toBe(status);
    expectToMatchOperation(lijst, 'get', OP);
    if (status === 200) expect(svc.setTaskAssignee).toHaveBeenCalledWith('t1', 'piet');
    else expect(svc.setTaskAssignee).not.toHaveBeenCalled();
  });

  it('offers the people whose role the task accepts', async () => {
    als('jan', 'rip-projectleider');
    expect((await request(app).get(URL)).body.data).toEqual({
      taskId: 't1',
      assignee: 'els',
      personen: [
        { id: 'els', naam: 'Els' },
        { id: 'piet', naam: 'Piet' },
      ],
    });
  });

  it('logs from whom, to whom and why', async () => {
    als('jan', 'rip-projectleider');
    await post();
    expect(mockInsert.mock.calls[0][1]).toMatchObject({
      action: 'rip.taak-overgezet',
      details: { van: 'Els', naar: 'Piet', reden: 'Els is met verlof', rol: 'projectleider' },
    });
    svc.getTask.mockResolvedValue({ ...task, assignee: 'onbekend' });
    await post();
    svc.getTask.mockResolvedValue({ ...task, assignee: undefined });
    await post();
    expect(mockInsert.mock.calls.slice(1).map((c) => c[1].details.van)).toEqual(['onbekend', null]);
  });

  it.each(['kim', 'niemand', 'els'])('refuses %s: no role, not known, or has it', async (wie) => {
    als('jan', 'rip-projectleider');
    const res = await post({ assignee: wie });
    expect(res.status).toBe(422);
    expectToMatchOperation(res, 'post', OP);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it.each([{ reden: ' ok ' }, { reden: 5 }, { reden: 'x'.repeat(501) }, { assignee: null }])(
    'needs a person and a reason, not %j',
    async (deel) => {
      als('jan', 'rip-projectleider');
      const res = await post(deel);
      expect(res.status).toBe(400);
      expectToMatchOperation(res, 'post', OP);
    }
  );

  it('changes nothing without a log line, and says when the engine refused', async () => {
    als('jan', 'rip-projectleider');
    mockInsert.mockRejectedValueOnce(new Error('db down'));
    expect((await post()).status).toBe(500);
    expect(svc.setTaskAssignee).not.toHaveBeenCalled();
    svc.setTaskAssignee.mockRejectedValueOnce(new Error('engine'));
    const res = await post();
    expect(res.status).toBe(500);
    expectToMatchOperation(res, 'post', OP);
    expect((db.none as jest.Mock).mock.calls[0][1]).toEqual([7, 'engine']);
  });

  it('refuses another organisation, any other process and a task that is gone', async () => {
    als('x', 'rip-manager-pb');
    svc.getAccessVariables.mockResolvedValueOnce({ municipality: 'utrecht' });
    expect((await post()).body.code).toBe('TENANT_MISMATCH');
    svc.getTask.mockResolvedValueOnce({ ...task, processDefinitionId: 'HrProcess:1:x' });
    expect((await post()).status).toBe(403);
    svc.getTask.mockRejectedValue(
      Object.assign(new Error('x'), { isAxiosError: true, response: { status: 404 } })
    );
    const weg = await post();
    expect(weg.status).toBe(404);
    expectToMatchOperation(weg, 'post', OP);
    svc.getTask.mockRejectedValue('stuk');
    expect((await request(app).get(URL)).status).toBe(500);
  });
});

describe('own deadline', () => {
  const URL = '/v1/task/t1/eigen-deadline';
  const OP = '/task/{id}/eigen-deadline';
  const put = (datum: unknown) => request(app).put(URL).send({ datum });
  // Plan step 2.2 is 12 weeks from Monday 14 December.
  const BEREKEND = '2027-03-05';

  it('is set by the action owner, up to the calculated one', async () => {
    als('els');
    const res = await put(BEREKEND);
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'put', OP);
    expect(res.body.data).toEqual({ taskId: 't1', eigenDeadline: BEREKEND, deadline: BEREKEND });
    expect(zet).toHaveBeenCalledWith(db, 'flevoland', 't1', BEREKEND);
    expect(mockInsert.mock.calls[0][1].details).toMatchObject({ van: null, naar: BEREKEND });
  });

  it.each(['2027-03-08', '2026-12-18'])('refuses %s, too late or past', async (datum) => {
    als('els');
    const res = await put(datum);
    expect(res.status).toBe(422);
    expectToMatchOperation(res, 'put', OP);
    expect(res.body.deadline).toBe(BEREKEND);
    expect(zet).not.toHaveBeenCalled();
  });

  it('refuses one on a task the plan has no deadline for', async () => {
    svc.getSwimlaneModelOfDefinition.mockResolvedValue({
      phaseCode: 'R2.2',
      lanes: [],
      edges: [],
      nodes: [],
    });
    als('els');
    const res = await put('2026-12-22');
    expect(res.status).toBe(422);
    expect(res.body.deadline).toBeNull();
    expect((await request(app).delete(URL)).body.data.deadline).toBeNull();
  });

  it.each([
    ['a colleague', 'piet', 'rip-ontwerper', 403],
    ['the projectleider', 'jan', 'rip-projectleider', 200],
    ['another projectleider', 'kim', 'rip-projectleider', 403],
    ['the manager projectbeheersing', 'x', 'rip-manager-pb', 200],
  ])('by %s', async (_wie, id, rol, status) => {
    als(id, rol);
    const res = await put('2026-12-22');
    expect(res.status).toBe(status);
    expectToMatchOperation(res, 'put', OP);
    inEigenProject(id);
    if (rol === 'rip-projectleider') expect((await put('2026-12-22')).status).toBe(200);
  });

  it('is removed with a log line, and without one when there was none', async () => {
    als('els');
    zet.mockResolvedValueOnce('2026-12-22').mockResolvedValueOnce(null);
    const res = await request(app).delete(URL);
    expect(res.status).toBe(200);
    expectToMatchOperation(res, 'delete', OP);
    expect(mockInsert.mock.calls[0][1].details).toMatchObject({ van: '2026-12-22', naar: null });
    await request(app).delete(URL);
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('refuses what is no day, another organisation and any other process', async () => {
    als('els');
    expect((await put('morgen')).status).toBe(400);
    expect((await request(app).put(URL)).status).toBe(400);
    svc.getAccessVariables.mockResolvedValueOnce({ municipality: 'utrecht' });
    expect((await put('2026-12-22')).body.code).toBe('TENANT_MISMATCH');
    svc.getTask.mockResolvedValue({ ...task, processDefinitionId: 'HrProcess:1:x' });
    expect((await put('2026-12-22')).status).toBe(403);
    svc.getTask.mockResolvedValue({ ...task, processDefinitionId: undefined });
    expect((await put('2026-12-22')).status).toBe(403);
  });

  it('says when the task is gone, or something else failed', async () => {
    als('els');
    svc.getTask.mockRejectedValueOnce(
      Object.assign(new Error('x'), { isAxiosError: true, response: { status: 404 } })
    );
    const weg = await put('2026-12-22');
    expect(weg.status).toBe(404);
    expectToMatchOperation(weg, 'put', OP);
    svc.getTask.mockRejectedValueOnce('stuk');
    expect((await put('2026-12-22')).status).toBe(500);
  });
});
