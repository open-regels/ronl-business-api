// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLAN_V1 } from '@ronl/shared';

vi.mock('../../services/keycloak', () => ({
  default: {
    tokenParsed: { sub: 'sub-me', realm_access: { roles: ['rip-projectleider'] } },
  },
}));
vi.mock('./TaskWorkPanel', () => ({
  default: ({
    task,
    onDone,
    onClaimed,
  }: {
    task: { name: string };
    onDone: (t: unknown) => void;
    onClaimed: () => void;
  }) => (
    <div>
      <button onClick={() => onDone(task)}>stub-voltooi</button>
      <button onClick={onClaimed}>stub-claim</button>
    </div>
  ),
}));
vi.mock('../../services/api', () => ({ businessApi: {} }));
const api = vi.hoisted(() => ({
  useOpenTasks: vi.fn(),
  useFinishedTasks: vi.fn(),
  usePhaseModels: vi.fn(),
  usePlanning: vi.fn(),
  useRipActiveAcrossPhases: vi.fn(),
  useRipCompletedAcrossPhases: vi.fn(),
}));
vi.mock('../../services/infra.api', () => api);

import MijnTaken from './MijnTaken';

const state = (data: unknown, over = {}) => ({
  data,
  loading: false,
  error: false,
  reload: vi.fn(),
  ...over,
});
const rij = (id: string, bk: string, phaseCode: string, over = {}) => ({
  id,
  businessKey: bk,
  startTime: '2026-01-01T09:00:00Z',
  projectNumber: bk.toUpperCase(),
  projectName: `Project ${bk}`,
  edocsWorkspaceId: '',
  leadRole: '',
  phaseCode,
  ...over,
});
const taak = (id: string, processInstanceId: string, assignee: string | null, over = {}) => ({
  id,
  name: `Taak\n${id}`,
  created: '2026-01-01T09:00:00Z',
  processInstanceId,
  taskDefinitionKey: 'A',
  assignee,
  ...over,
});
const klaar = (id: string, processInstanceId: string, over = {}) => ({
  ...taak(id, processInstanceId, 'sub-me'),
  startTime: '2026-01-01T09:00:00Z',
  endTime: '2026-01-02T09:00:00Z',
  deleteReason: 'completed',
  ...over,
});
const model = (phaseCode: string) => ({
  phaseCode,
  lanes: [{ key: 'pl', label: 'Projectleider', candidateGroups: [] }],
  nodes: [{ id: 'A', bpmnId: 'A', kind: 'task', col: 0, row: 0, label: 'A' }],
  edges: [],
});
const team = (sleutel: string, projectleider: string | null) => ({
  sleutel,
  projectleider: projectleider ? { id: projectleider, naam: projectleider } : null,
  projectondersteuner: null,
  plan: { version: 1, ...PLAN_V1 },
});

const onGa = vi.fn();
const toon = () =>
  render(<MijnTaken user={{ sub: 'sub-me', name: 'Test Persoon' } as never} onGa={onGa} />);
const rijen = () =>
  [...document.querySelectorAll('tr[data-task-id]')].map((r) => r.getAttribute('data-task-id'));
const teller = (naam: string) => screen.getByText(naam, { selector: 'dt' }).nextSibling;
const filter = (name: string) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-05T10:00:00Z'), toFake: ['Date'] });
  // Project a is mine, b is led by somebody else.
  api.useRipActiveAcrossPhases.mockReturnValue(
    state([rij('pi-a', 'a', 'R2.2'), rij('pi-b', 'b', 'R2.1')])
  );
  api.useRipCompletedAcrossPhases.mockReturnValue(
    state([rij('pi-a0', 'a', 'R2.1', { endTime: '2026-01-01T10:00:00Z' })])
  );
  api.usePlanning.mockReturnValue(
    state({
      projecten: [team('a', 'sub-me'), team('b', 'sub-x')],
      planZonderKopie: { version: 1, ...PLAN_V1 },
      eigenDeadlines: {},
    })
  );
  api.usePhaseModels.mockImplementation((codes: string[]) =>
    state(new Map(codes.map((c) => [c, model(c)])))
  );
  api.useOpenTasks.mockReturnValue(
    state([
      taak('a-open', 'pi-a', null),
      taak('a-collega', 'pi-a', 'sub-x'),
      taak('b-mijn', 'pi-b', 'sub-me'),
      taak('b-open', 'pi-b', null),
      taak('ander-proces', 'pi-z', 'sub-me'),
    ])
  );
  api.useFinishedTasks.mockReturnValue(
    state([
      klaar('a-klaar', 'pi-a0'),
      klaar('b-gestopt', 'pi-b', { deleteReason: 'deleted' }),
      klaar('b-collega', 'pi-b', { assignee: 'sub-x' }),
    ])
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Mijn taken', () => {
  it('lists the tasks on my name, and the unclaimed ones in my projects only', () => {
    toon();
    expect(rijen().sort()).toEqual(['a-open', 'b-mijn']);
    expect(teller('Openstaande taken')).toHaveTextContent('2');
    const mijn = within(document.querySelector<HTMLElement>('[data-task-id="b-mijn"]')!);
    expect(mijn.getAllByRole('cell')[0]).toHaveTextContent(
      'B Project b2.1 Projectplan planvoorbereiding'
    );
    expect(mijn.getByText('Geclaimd door jou')).toBeInTheDocument();
    expect(mijn.getByText('Test Persoon')).toBeInTheDocument();
    expect(api.usePhaseModels).toHaveBeenLastCalledWith(['R2.1', 'R2.2']);
  });

  it('lists what I finished, but not the tasks of a process that was stopped', async () => {
    toon();
    await filter('Afgerond');
    expect(rijen()).toEqual(['a-klaar']);
    // It belongs to an earlier sub-phase than the project is in now.
    await userEvent.click(screen.getByRole('button', { name: 'Bekijk project A' }));
    expect(onGa).toHaveBeenCalledWith({
      tab: 'project',
      project: { nr: 'A', instanceId: 'pi-a' },
      fase: 'R2.1',
    });
  });

  it('opens a project on the sub-phase it is in without naming that', async () => {
    toon();
    await userEvent.click(screen.getByRole('button', { name: 'Bekijk project B' }));
    expect(onGa).toHaveBeenCalledWith({
      tab: 'project',
      project: { nr: 'B', instanceId: 'pi-b' },
    });
  });

  it('sorts by project', async () => {
    toon();
    await userEvent.click(screen.getByRole('button', { name: /^Project/ }));
    expect(rijen()).toEqual(['a-open', 'b-mijn']);
    await userEvent.click(screen.getByRole('button', { name: /^Project/ }));
    expect(rijen()).toEqual(['b-mijn', 'a-open']);
  });

  it('counts and filters the late ones', async () => {
    toon();
    await filter('Te laat');
    expect(screen.getByText('Je hebt geen taken die te laat zijn.')).toBeInTheDocument();
    vi.setSystemTime(new Date('2026-06-01T10:00:00Z'));
    await filter('Openstaand');
    expect(teller('Te laat')).toHaveTextContent('2');
    await filter('Te laat');
    expect(rijen()).toHaveLength(2);
  });

  it('a completed task closes, is confirmed, and everything is read again', async () => {
    toon();
    await userEvent.click(screen.getByRole('button', { name: 'Taak b-mijn' }));
    await userEvent.click(screen.getByRole('button', { name: 'stub-claim' }));
    const open = api.useOpenTasks.mock.results.at(-1)!.value;
    expect(open.reload).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'stub-voltooi' }));
    await waitFor(() => expect(screen.queryByText('stub-voltooi')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Taak voltooid: Taak b-mijn');
    expect(open.reload).toHaveBeenCalledTimes(2);
    expect(api.useFinishedTasks.mock.results.at(-1)!.value.reload).toHaveBeenCalled();
    expect(api.useRipActiveAcrossPhases.mock.results.at(-1)!.value.reload).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Taak a-open' }));
    expect(screen.queryByText(/Taak voltooid/)).not.toBeInTheDocument();
  });

  it('says that there is nothing, in general or within the filter', async () => {
    const { unmount } = toon();
    await filter('Deadline < 2 dagen');
    if (!rijen().length)
      expect(screen.getByText('Geen taken binnen dit filter.')).toBeInTheDocument();
    unmount();
    api.useOpenTasks.mockReturnValue(state([]));
    api.useFinishedTasks.mockReturnValue(state([]));
    toon();
    expect(screen.getByText('Er staan geen taken op jouw naam.')).toBeInTheDocument();
  });

  it('claims nothing about the tasks while they load or when they could not be read', () => {
    api.useOpenTasks.mockReturnValue(state(null, { loading: true }));
    const { unmount } = toon();
    expect(screen.getByText('Taken laden…')).toBeInTheDocument();
    expect(screen.queryByText('Openstaande taken')).not.toBeInTheDocument();
    unmount();
    api.useOpenTasks.mockReturnValue(state(null, { error: true }));
    toon();
    expect(screen.getByText(/taken konden niet worden opgehaald/)).toBeInTheDocument();
    expect(screen.queryByText('Openstaande taken')).not.toBeInTheDocument();
  });

  it('still shows my own tasks without the planning, and says what is missing', async () => {
    api.usePlanning.mockReturnValue(state(null, { error: true }));
    api.useFinishedTasks.mockReturnValue(state(null, { error: true }));
    toon();
    expect(rijen()).toEqual(['b-mijn']);
    expect(screen.getByText('Niet bekend')).toBeInTheDocument();
    expect(screen.getByText(/planning kon niet worden opgehaald/)).toBeInTheDocument();
    await filter('Afgerond');
    expect(screen.getByText(/afgeronde taken konden niet/)).toBeInTheDocument();
  });
});
