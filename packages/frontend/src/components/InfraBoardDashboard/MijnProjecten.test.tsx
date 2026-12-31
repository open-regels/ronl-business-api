// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { PLAN_V1, type ActivityHistoryItem, type Task } from '@ronl/shared';
const kc = vi.hoisted(() => ({
  tokenParsed: { sub: 'sub-me', realm_access: { roles: ['rip-projectleider'] } } as Record<
    string,
    unknown
  >,
}));
vi.mock('../../services/keycloak', () => ({ default: kc }));

import MijnProjecten from './MijnProjecten';
import { getMockPortfolio } from '../../pages/infra-board/infra-board.data';
import { MAIN_PHASES } from '../../pages/infra-board/phases';
import { RIP_PHASES } from '../../pages/infra-board/rip-phases.catalog';
import type { BoardPlek, ProjectRef } from '../../pages/infra-board/board-plek';

const api = vi.hoisted(() => ({
  useActivityHistory: vi.fn(),
  useInstanceDocuments: vi.fn(),
  useDocumentsOfRuns: vi.fn(),
  useOpenTasks: vi.fn(),
  useRipActiveAcrossPhases: vi.fn(),
  useRipCompletedAcrossPhases: vi.fn(),
  usePhaseSwimlane: vi.fn(),
  usePlanning: vi.fn(),
  useLogboek: vi.fn(),
}));
vi.mock('../../services/infra.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/infra.api')>()),
  ...api,
}));

const mockTaskSpec = vi.hoisted(() => vi.fn());
const mockBusinessApi = vi.hoisted(() => ({
  task: {
    variables: vi.fn().mockResolvedValue({ success: true, data: {} }),
    claim: vi.fn(),
    eigenDeadline: vi.fn(),
  },
  validsign: { taskSpec: mockTaskSpec, createPackage: vi.fn(), status: vi.fn() },
  rip: { workspace: vi.fn(), linkDocument: vi.fn(), uploadDocument: vi.fn() },
}));
vi.mock('../../services/api', () => ({ businessApi: mockBusinessApi }));

vi.mock('../CaseworkerDashboard/TaskFormViewer', () => ({
  default: ({ onCompleted }: { onCompleted: () => void }) => (
    <div data-testid="task-form-viewer">
      task-form
      <button onClick={onCompleted}>stub-complete</button>
    </div>
  ),
}));
vi.mock('../CaseworkerDashboard/ProcessVarsSection', () => ({ default: () => null }));

const state = (data: unknown, over = {}) => ({
  data,
  loading: false,
  error: false,
  reload: vi.fn(),
  ...over,
});

/** The chosen sub-phase is in the address; here a state stands in for it. */
function Pagina({ project, fase }: { project?: ProjectRef; fase?: string }) {
  const [plek, setPlek] = useState<BoardPlek>({ tab: 'project', project, fase });
  return (
    <MijnProjecten
      project={plek.project}
      fase={plek.fase}
      user={{ sub: 'sub-me', name: 'Test Persoon' } as never}
      onGa={setPlek}
    />
  );
}
const toon = (project?: ProjectRef, fase?: string) =>
  render(<Pagina project={project} fase={fase} />);

const rij = (over = {}) => ({
  id: 'pi-1',
  businessKey: 'bk-1',
  startTime: '2026-01-01T09:00:00Z',
  projectNumber: '99999',
  projectName: 'Proefproject',
  edocsWorkspaceId: '',
  leadRole: 'projectleider',
  phaseCode: 'R2.1',
  ...over,
});
const LIVE: ProjectRef = { nr: '99999', instanceId: 'pi-1' };
const VOORBEELD: ProjectRef = { nr: getMockPortfolio()[0].nr };

const taak = (over: Partial<Task> = {}): Task => ({
  id: 'task-1',
  name: 'Aanleveren Projectplan',
  created: '2026-01-01T09:00:00Z',
  executionId: 'e1',
  processDefinitionId: 'RipR21Process:1:def',
  processDefinitionKey: 'RipR21Process',
  processInstanceId: 'pi-1',
  taskDefinitionKey: 'Task_AanlevrenProjectplan',
  suspended: false,
  ...over,
});
const stap = (over: Partial<ActivityHistoryItem> = {}): ActivityHistoryItem => ({
  id: 'h-1',
  activityId: 'Task_AanlevrenProjectplan',
  activityName: 'Aanleveren\nProjectplan',
  activityType: 'userTask',
  taskId: 'task-1',
  assignee: null,
  startTime: '2026-01-01T09:00:00Z',
  endTime: null,
  durationInMillis: null,
  canceled: false,
  processDefinitionKey: null,
  processDefinitionId: null,
  calledProcessInstanceId: null,
  ...over,
});
const model = (phaseCode: string, ids = ['Task_AanlevrenProjectplan'], over = {}) => ({
  phaseCode,
  lanes: [{ key: 'pl', label: 'Projectleider', candidateGroups: ['rip-projectleider'] }],
  nodes: ids.map((id, col) => ({
    id,
    bpmnId: id,
    kind: 'task',
    col,
    row: 0,
    label: id === 'Task_AanlevrenProjectplan' ? 'Aanleveren Projectplan' : id,
  })),
  edges: ids.slice(1).map((to, i) => ({ from: ids[i], to })),
  ...over,
});
/** Histories by instance: what the engine answers. */
const geschiedenis = (per: Record<string, unknown[]>, reload = vi.fn()) =>
  api.useActivityHistory.mockImplementation((id: string | null) =>
    state((id && per[id]) || [], { reload })
  );
const planning = (over = {}) =>
  api.usePlanning.mockReturnValue(
    state({
      projecten: [],
      planZonderKopie: { version: 1, ...PLAN_V1 },
      eigenDeadlines: {},
      ...over,
    })
  );

const balk = (naam: string) => within(screen.getByRole('group', { name: naam }));
const knop = (naam: string, tekst: string) =>
  balk(naam).getByRole('button', { name: (n) => n.includes(tekst) });
const deelfase = (code: string) => {
  const { name, stage } = RIP_PHASES.find((p) => p.code === code)!;
  return knop(`Deelfasen van ${MAIN_PHASES.find((m) => m.code === stage)!.name}`, name);
};
const nu = () => screen.getByText('Nu in').closest('div')!;
const taakKnop = (naam = 'Aanleveren Projectplan') =>
  within(screen.getByRole('region', { name: 'Taken' })).getByRole('button', { name: naam });
const swim = () => document.querySelector('.pb-swim') as HTMLElement;
const node = (id: string) => swim().querySelector(`[data-node-id="${id}"]`)!;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-05T10:00:00Z'), toFake: ['Date'] });
  geschiedenis({});
  api.useInstanceDocuments.mockReturnValue(state(null));
  api.useDocumentsOfRuns.mockReturnValue(state([]));
  api.useOpenTasks.mockReturnValue(state([]));
  api.useRipActiveAcrossPhases.mockReturnValue(state([rij()]));
  api.useRipCompletedAcrossPhases.mockReturnValue(state([]));
  api.usePhaseSwimlane.mockImplementation((code: string | null) =>
    state(code ? model(code) : null)
  );
  api.useLogboek.mockReturnValue(state([]));
  planning();
  mockBusinessApi.task.claim.mockResolvedValue({ success: true });
  mockTaskSpec.mockResolvedValue({ success: true, data: { required: false } });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Mijn projecten: choosing a project', () => {
  it('asks for a project when none is chosen, and opens the chosen one', async () => {
    const user = userEvent.setup({ delay: null });
    toon();
    const kiezer = screen.getByRole('combobox', { name: 'Project' });
    expect(kiezer).toHaveDisplayValue('Kies een project');
    expect(screen.queryByText('Nu in')).not.toBeInTheDocument();
    await user.selectOptions(kiezer, '99999 · Proefproject');
    expect(nu()).toHaveTextContent('R2.1 Projectplan planvoorbereiding');
  });

  it('follows a project that moved on since the link was made', () => {
    api.useRipActiveAcrossPhases.mockReturnValue(
      state([rij({ id: 'pi-2', phaseCode: 'R2.2', startTime: '2026-01-04T09:00:00Z' })])
    );
    api.useRipCompletedAcrossPhases.mockReturnValue(
      state([rij({ endTime: '2026-01-04T09:00:00Z' })])
    );
    toon(LIVE);
    expect(nu()).toHaveTextContent('R2.2');
  });

  it('says so while the lists load, when they failed, and when a project is not in them', () => {
    api.useRipActiveAcrossPhases.mockReturnValue(state(null, { loading: true }));
    toon(LIVE).unmount();
    api.useRipActiveAcrossPhases.mockReturnValue(state(null, { loading: true }));
    const laden = toon(LIVE);
    expect(screen.getByText('Bezig met laden…')).toBeInTheDocument();
    laden.unmount();
    api.useRipActiveAcrossPhases.mockReturnValue(state(null, { error: true }));
    const fout = toon(LIVE);
    expect(screen.getByText(/projecten konden niet worden opgehaald/)).toBeInTheDocument();
    fout.unmount();
    api.useRipActiveAcrossPhases.mockReturnValue(state([]));
    toon(LIVE);
    expect(screen.getByText(/Dit project is niet gevonden/)).toBeInTheDocument();
  });

  it('keeps the project on screen while the two lists are read again', () => {
    const { rerender } = toon(LIVE);
    api.useRipActiveAcrossPhases.mockReturnValue(state([]));
    api.useRipCompletedAcrossPhases.mockReturnValue(state([], { loading: true }));
    rerender(<Pagina />);
    expect(nu()).toHaveTextContent('R2.1');
  });
});

describe('Mijn projecten: an example project', () => {
  it('shows its name and that it is an example', () => {
    toon(VOORBEELD);
    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveDisplayValue(
      `${VOORBEELD.nr} · ${getMockPortfolio()[0].naam}`
    );
    expect(screen.getByText('Voorbeeldproject')).toBeInTheDocument();
    expect(screen.queryByText('Zaakmap eDOCS')).not.toBeInTheDocument();
    expect(screen.queryByText('Wijzigingen in dit project')).not.toBeInTheDocument();
  });

  it('a finished sub-phase is green, one that has not started is not, and the current one is halfway', async () => {
    const user = userEvent.setup({ delay: null });
    // This one is in R5.3.
    api.usePhaseSwimlane.mockImplementation((code: string | null) =>
      state(code ? model(code, ['a', 'b', 'c']) : null)
    );
    toon(VOORBEELD);
    const klassen = () =>
      ['a', 'b', 'c'].map((id) => /\b(done|active|todo)\b/.exec(node(id).className)![1]);
    expect(klassen()).toEqual(['done', 'active', 'todo']);
    await user.click(knop('Hoofdfasen', 'Planvoorbereiding'));
    expect(klassen()).toEqual(['done', 'done', 'done']);
    await user.click(knop('Hoofdfasen', 'Decharge'));
    expect(klassen()).toEqual(['todo', 'todo', 'todo']);
    expect(swim().querySelector('.pb-swim-inprogress')).toBeNull();
    expect(document.querySelector('[data-legend="mine"]')).toBeNull();
  });
});

describe('Mijn projecten: phases', () => {
  const R22 = rij({ id: 'pi-22', phaseCode: 'R2.2', startTime: '2026-01-03T09:00:00Z' });
  const R21_KLAAR = rij({ id: 'pi-21', endTime: '2026-01-02T09:00:00Z' });
  const ref = { nr: '99999', instanceId: 'pi-22' };
  beforeEach(() => {
    api.useRipActiveAcrossPhases.mockReturnValue(state([R22]));
    api.useRipCompletedAcrossPhases.mockReturnValue(state([R21_KLAAR]));
    api.usePhaseSwimlane.mockImplementation((code: string | null) =>
      state(code && model(code, code === 'R2.1' ? ['Task_AanlevrenProjectplan'] : ['Task_VO']))
    );
  });

  it('reaches all twelve sub-phases through the six main phases', async () => {
    const user = userEvent.setup({ delay: null });
    toon(ref);
    for (const p of RIP_PHASES) {
      await user.click(knop('Hoofdfasen', MAIN_PHASES.find((m) => m.code === p.stage)!.name));
      await user.click(deelfase(p.code));
      expect(deelfase(p.code)).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getAllByText(`${p.code} ${p.name}`).length).toBeGreaterThan(0);
    }
  });

  it('reports the phase the instance is in, and marks the passed one done', () => {
    toon(ref);
    expect(nu()).toHaveTextContent('R2.2');
    expect(nu()).not.toHaveTextContent('R2.1');
    expect(deelfase('R2.1')).toHaveClass('done');
    expect(deelfase('R2.2')).toHaveClass('current');
    expect(deelfase('R2.3')).toHaveClass('todo');
  });

  it('choosing a phase changes no green border', async () => {
    const user = userEvent.setup({ delay: null });
    toon(ref);
    const groen = () =>
      balk('Hoofdfasen')
        .getAllByRole('button')
        .map((b) => b.classList.contains('done'));
    const eerst = groen();
    expect(eerst).toEqual([true, false, false, false, false, false]);
    for (const m of MAIN_PHASES) {
      await user.click(knop('Hoofdfasen', m.name));
      expect(knop('Hoofdfasen', m.name)).toHaveAttribute('aria-pressed', 'true');
      expect(groen()).toEqual(eerst);
    }
  });

  it('Verkenning has no tasks or process, and says why', async () => {
    const user = userEvent.setup({ delay: null });
    toon(ref);
    await user.click(knop('Hoofdfasen', 'Verkenning'));
    expect(screen.getByText(/De IOU volgt een project vanaf 2.1/)).toBeInTheDocument();
    expect(swim()).toBeNull();
    await user.click(knop('Hoofdfasen', 'Planvoorbereiding'));
    expect(deelfase('R2.2')).toHaveAttribute('aria-pressed', 'true');
  });

  it("a finished sub-phase shows its OWN run, not the current instance's", async () => {
    const user = userEvent.setup({ delay: null });
    geschiedenis({
      'pi-22': [stap({ activityId: 'Task_VO', activityName: 'VO', taskId: 't-vo' })],
      'pi-21': [stap({ endTime: '2026-01-02T09:00:00Z' })],
    });
    toon(ref);
    expect(node('Task_VO')).toHaveClass('active');
    await user.click(deelfase('R2.1'));
    expect(node('Task_AanlevrenProjectplan')).toHaveClass('done');
    expect(screen.getByText(/Deze deelfase is afgerond op 2 jan 2026/)).toBeInTheDocument();
    await user.click(taakKnop());
    expect(screen.getByText('Afgerond op 2 jan 2026.')).toBeInTheDocument();
  });

  it('shows no steps as done when no finished run belongs to this project', async () => {
    const user = userEvent.setup({ delay: null });
    api.useRipCompletedAcrossPhases.mockReturnValue(
      state([{ ...R21_KLAAR, businessKey: 'an-other-project' }])
    );
    toon(ref);
    await user.click(deelfase('R2.1'));
    expect(node('Task_AanlevrenProjectplan')).toHaveClass('todo');
    expect(screen.getByText(/stappen ervan zijn niet bekend/)).toBeInTheDocument();
  });

  it('a sub-phase that has not started shows the expected start, route and documents', async () => {
    const user = userEvent.setup({ delay: null });
    const m = model('R2.3', ['Task_X']);
    Object.assign(m.nodes[0], { docs: ['Memo'], linkedDocs: ['Raming'] });
    api.usePhaseSwimlane.mockImplementation((code: string | null) =>
      state(code === 'R2.3' ? m : code && model(code))
    );
    toon(ref);
    await user.click(deelfase('R2.3'));
    expect(screen.getByText('Verwachte start')).toBeInTheDocument();
    expect(screen.getByText('Verwacht gereed')).toBeInTheDocument();
    expect(screen.getByText(/nog niet gestart; verwachte start/)).toBeInTheDocument();
    expect(screen.getByText(/Er zijn nog geen taken/)).toBeInTheDocument();
    expect(screen.getAllByText('Nog niet gemaakt')).toHaveLength(2);
  });

  it('says that the process is loading, and only after that that it is not there', () => {
    api.usePhaseSwimlane.mockReturnValue(state(null, { loading: true }));
    const { unmount } = toon(ref);
    expect(screen.getByText('Bezig met laden…')).toBeInTheDocument();
    expect(screen.queryByText(/kon niet worden opgehaald/)).not.toBeInTheDocument();
    unmount();
    api.usePhaseSwimlane.mockReturnValue(state(null, { error: true }));
    toon(ref);
    expect(screen.getByText(/processchema van deze deelfase kon niet/)).toBeInTheDocument();
  });

  it('a project between two phases has finished the one it is in, and says what it waits for', () => {
    api.useRipActiveAcrossPhases.mockReturnValue(state([]));
    api.useRipCompletedAcrossPhases.mockReturnValue(
      state([R21_KLAAR, { ...R22, endTime: '2026-01-04T09:00:00Z' }])
    );
    toon(ref);
    expect(nu()).toHaveTextContent('R2.2 afgerond, wacht op start van R2.3');
    expect(screen.getByText('Wacht op start')).toBeInTheDocument();
    expect(deelfase('R2.2')).toHaveClass('done');
    expect(deelfase('R2.2')).toHaveTextContent('Afgerond, volgende nog niet gestart');
    expect(deelfase('R2.2')).not.toHaveClass('current');
    expect(deelfase('R2.3')).toHaveClass('todo');
  });

  it('a project past the last phase is finished', () => {
    api.useRipActiveAcrossPhases.mockReturnValue(state([]));
    api.useRipCompletedAcrossPhases.mockReturnValue(
      state([{ ...R22, phaseCode: 'R6.1', endTime: '2026-01-04T09:00:00Z' }])
    );
    toon(ref);
    expect(nu()).toHaveTextContent('RIP afgerond');
  });
});

describe('Mijn projecten: tasks', () => {
  const open = (...taken: Task[]) => {
    const s = state(taken);
    api.useOpenTasks.mockReturnValue(s);
    return s;
  };

  it('claiming a task shows its form, and reads the tasks again', async () => {
    const user = userEvent.setup({ delay: null });
    const { reload } = open(taak());
    toon(LIVE);
    await user.click(taakKnop());
    await user.click(await screen.findByRole('button', { name: 'Taak claimen' }));
    await waitFor(() => expect(mockBusinessApi.task.claim).toHaveBeenCalledWith('task-1'));
    expect(await screen.findByText('task-form')).toBeInTheDocument();
    expect(document.querySelector('.pb-sign-frame')).toBeNull();
    expect(reload).toHaveBeenCalled();
  });

  it('shows neither form nor panel while the signing spec is still loading', async () => {
    // The form would let a signature task be approved without signing.
    const user = userEvent.setup({ delay: null });
    mockTaskSpec.mockReturnValue(new Promise(() => {}));
    open(taak({ assignee: 'sub-me' }));
    toon(LIVE);
    await user.click(taakKnop());
    expect(await screen.findByText('Ondertekening controleren…')).toBeInTheDocument();
    expect(screen.queryByTestId('task-form-viewer')).toBeNull();
  });

  it('keeps the confirmation after the panel closes, until another task is opened', async () => {
    const user = userEvent.setup({ delay: null });
    open(taak({ assignee: 'sub-me' }));
    toon(LIVE);
    await user.click(taakKnop());
    await user.click(await screen.findByRole('button', { name: 'stub-complete' }));
    await waitFor(() => expect(screen.queryByText('task-form')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Taak voltooid: Aanleveren Projectplan');
    await user.click(taakKnop());
    expect(screen.queryByText(/Taak voltooid/)).not.toBeInTheDocument();
  });

  it('shows Procesgegevens folded in the task panel', async () => {
    const user = userEvent.setup({ delay: null });
    open(taak({ assignee: 'sub-me' }));
    toon(LIVE);
    await user.click(taakKnop());
    expect(await screen.findByRole('button', { name: /Procesgegevens/ })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });

  it('lists tasks of others too, by name where it is known, without their form', async () => {
    const user = userEvent.setup({ delay: null });
    geschiedenis({ 'pi-1': [stap({ assignee: 'sub-jan' })] });
    planning({
      projecten: [
        {
          sleutel: 'bk-1',
          projectleider: { id: 'sub-jan', naam: 'Persoon A' },
          projectondersteuner: null,
          plan: { version: 1, ...PLAN_V1 },
        },
      ],
    });
    toon(LIVE);
    expect(screen.getByText('Projectondersteuner').closest('div')).toHaveTextContent(
      'Niet ingevuld'
    );
    await user.click(taakKnop());
    expect(screen.getByText('Persoon A heeft deze taak geclaimd.')).toBeInTheDocument();
    expect(document.querySelector('.pb-task-panel')).toBeNull();
    expect(screen.queryByLabelText('Eigen deadline')).not.toBeInTheDocument();
  });

  it('a task past the calculated deadline makes the project late, in the list, the facts and the diagram', () => {
    vi.setSystemTime(new Date('2026-06-01T10:00:00Z'));
    geschiedenis({ 'pi-1': [stap()] });
    toon(LIVE);
    expect(screen.getByText('Status', { selector: 'dt' }).closest('div')).toHaveTextContent(
      'Te laat'
    );
    expect(node('Task_AanlevrenProjectplan')).toHaveClass('overdue');
    expect(screen.getByText(/verstreken/)).toBeInTheDocument();
  });

  it('filters the tasks', async () => {
    const user = userEvent.setup({ delay: null });
    geschiedenis({
      'pi-1': [
        stap(),
        stap({
          id: 'h-0',
          taskId: 'task-0',
          activityName: 'Eerste',
          endTime: '2026-01-02T09:00:00Z',
        }),
      ],
    });
    toon(LIVE);
    expect(taakKnop()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Afgerond' }));
    expect(taakKnop('Eerste')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Te laat' }));
    expect(screen.getByText('Geen taken binnen dit filter.')).toBeInTheDocument();
  });

  it('says what is missing when the plan or the history cannot be read', () => {
    api.usePlanning.mockReturnValue(state(null, { error: true }));
    api.useActivityHistory.mockReturnValue(state(null, { error: true }));
    open(taak());
    toon(LIVE);
    expect(screen.getByText(/planning kon niet worden opgehaald/)).toBeInTheDocument();
    expect(screen.getByText(/voortgang van deze deelfase kon niet/)).toBeInTheDocument();
    expect(taakKnop()).toBeInTheDocument();
    expect(screen.getByText('Niet bekend')).toBeInTheDocument();
  });
});

describe('Mijn projecten: the process', () => {
  beforeEach(() => {
    api.usePhaseSwimlane.mockImplementation((code: string | null) =>
      state(code && model(code, ['T_A', 'T_B', 'T_C']))
    );
    api.useOpenTasks.mockReturnValue(
      state([
        taak({ id: 't1', name: 'Taak A', taskDefinitionKey: 'T_A', assignee: 'sub-me' }),
        taak({ id: 't2', name: 'Taak B', taskDefinitionKey: 'T_B', assignee: 'sub-colleague' }),
      ])
    );
  });

  it('marks the viewer\'s task "jouw taak" and a colleague\'s "geclaimd"', () => {
    toon(LIVE);
    const tabs = [...swim().querySelectorAll('.pb-swim-inprogress')].map((t) => t.textContent);
    expect(tabs.sort()).toEqual(['geclaimd', 'jouw taak']);
    const legenda = [...document.querySelectorAll('[data-legend]')].map((e) =>
      e.getAttribute('data-legend')
    );
    expect(legenda).toEqual(expect.arrayContaining(['mine', 'claimed', 'role']));
    expect(document.querySelector('[data-legend="active"]')).toHaveTextContent('Huidige stap');
  });

  it('opens a step, and from there its task', async () => {
    const user = userEvent.setup({ delay: null });
    toon(LIVE);
    await user.click(node('T_C'));
    const stapDetail = () => within(screen.getByRole('region', { name: 'Gekozen stap' }));
    expect(stapDetail().getByText(/nog niet aan de beurt/)).toBeInTheDocument();
    expect(node('T_C')).toHaveAttribute('aria-expanded', 'true');
    await user.click(stapDetail().getByRole('button', { name: 'Sluiten' }));
    expect(screen.queryByRole('region', { name: 'Gekozen stap' })).not.toBeInTheDocument();

    await user.click(node('T_A'));
    await user.click(stapDetail().getByRole('button', { name: 'Taak openen' }));
    expect(taakKnop('Taak A')).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows the whole process at once, and back', async () => {
    const user = userEvent.setup({ delay: null });
    toon(LIVE);
    await user.click(screen.getByRole('button', { name: 'Naar huidige stap' }));
    await user.click(screen.getByRole('button', { name: 'Hele proces in beeld' }));
    expect(document.querySelector('.ib-swimbox.overview')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Naar huidige stap' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Leesbaar formaat' }));
    expect(document.querySelector('.ib-swimbox.overview')).toBeNull();
  });
});

it('works with the keyboard: project, phases, steps and tasks, in that order', async () => {
  geschiedenis({ 'pi-1': [stap()] });
  api.useOpenTasks.mockReturnValue(state([taak()]));
  const user = userEvent.setup({ delay: null });
  toon(LIVE);
  // Each is an ordinary stop on the way through the page.
  const stops: Element[] = [];
  for (let i = 0; i < 80; i++) {
    await user.tab();
    if (document.activeElement === document.body) break;
    stops.push(document.activeElement!);
  }
  const plaats = (e: Element) => stops.indexOf(e);
  const volgorde = [
    screen.getByRole('combobox', { name: 'Project' }),
    ...balk('Hoofdfasen').getAllByRole('button'),
    ...balk(`Deelfasen van ${MAIN_PHASES[1].name}`).getAllByRole('button'),
  ].map(plaats);
  expect(volgorde).not.toContain(-1);
  expect(volgorde).toEqual([...volgorde].sort((a, b) => a - b));
  expect(plaats(taakKnop())).toBeGreaterThan(-1);
  expect(plaats(node('Task_AanlevrenProjectplan'))).toBeGreaterThan(-1);

  (node('Task_AanlevrenProjectplan') as HTMLElement).focus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('region', { name: 'Gekozen stap' })).toBeInTheDocument();
  taakKnop().focus();
  await user.keyboard(' ');
  expect(taakKnop()).toHaveAttribute('aria-expanded', 'true');
  deelfase('R2.3').focus();
  await user.keyboard('{Enter}');
  expect(deelfase('R2.3')).toHaveAttribute('aria-pressed', 'true');
});

describe('Mijn projecten: documents', () => {
  const documenten = (over = {}) =>
    state({ variables: {}, intakeReport: null, psuReport: null, pdp: null, ...over });
  const presentatie = {
    slug: 'rip-psu-presentatie',
    label: 'PSU-presentatie',
    kind: 'B',
    format: '3325975',
    taskKey: 'Task_UitvoerenPSU',
    taskName: 'Uitvoeren PSU',
    candidateGroups: ['rip-projectleider'],
    optional: false,
    map: false,
    status: 'missing',
    edocs: null,
    figures: null,
    checklist: null,
  };
  beforeEach(() => {
    api.useOpenTasks.mockReturnValue(
      state([
        taak({ name: 'Uitvoeren PSU', taskDefinitionKey: 'Task_UitvoerenPSU', assignee: 'sub-me' }),
      ])
    );
    api.useInstanceDocuments.mockReturnValue(
      documenten({ documents: [presentatie], kredietChecks: [], uploadTarget: 'edocs' })
    );
    mockBusinessApi.rip.workspace.mockResolvedValue({
      success: true,
      data: { workspaceId: '77', folderId: null, items: [] },
    });
  });
  const taakOpenen = () =>
    within(screen.getByRole('region', { name: 'Projectdocumenten' })).getByRole('button', {
      name: 'Taak openen',
    });

  it('opens the task that waits on a missing document', async () => {
    const user = userEvent.setup({ delay: null });
    toon(LIVE);
    expect(screen.getByText('Ontbreekt — taak wacht')).toBeInTheDocument();
    await user.click(taakOpenen());
    expect(
      await screen.findByRole('heading', { name: 'Documenten bij deze taak' })
    ).toBeInTheDocument();
    expect(screen.getByText('Nog nodig: PSU-presentatie koppelen')).toBeInTheDocument();
    expect(screen.getByText('task-form')).toBeInTheDocument();
  });

  it('reads the documents again after a task is completed here', async () => {
    const user = userEvent.setup({ delay: null });
    toon(LIVE);
    expect(api.useInstanceDocuments).toHaveBeenCalledWith('pi-1', 0);
    await user.click(taakOpenen());
    await user.click(await screen.findByRole('button', { name: 'stub-complete' }));
    await waitFor(() => expect(api.useInstanceDocuments).toHaveBeenCalledWith('pi-1', 1));
  });

  const zaakmap = () => screen.getByText('Zaakmap eDOCS').closest('div')!;
  it.each([
    [
      'its number and name',
      { edocsWorkspaceId: '3350607', variables: { edocsWorkspaceName: 'Map A' } },
      '3350607Map A',
    ],
    ['its number alone', { edocsWorkspaceId: '28103' }, '28103'],
    ['that there is none yet', { edocsWorkspaceId: null }, 'Nog niet aangemaakt'],
    ['that it was simulated', { edocsWorkspaceId: 'stub-ws-1' }, 'Gesimuleerd (eDOCS stub)'],
  ])('the case folder: %s', (_wat, data, tekst) => {
    api.useInstanceDocuments.mockReturnValue(documenten(data));
    toon(LIVE);
    expect(zaakmap()).toHaveTextContent(`Zaakmap eDOCS${tekst}`);
  });

  it('the case folder: a dash while the documents load', () => {
    api.useInstanceDocuments.mockReturnValue(state(null, { loading: true }));
    toon(LIVE);
    expect(zaakmap()).toHaveTextContent(/^Zaakmap eDOCS–$/);
  });
});

describe('Mijn projecten: automatic steps', () => {
  const lopend = stap({
    activityId: 'Task_AanmakenProjectmapEdocs',
    activityName: 'Aanmaken\nprojectmap eDOCS',
    activityType: 'serviceTask',
    taskId: null,
  });
  const klaar = { ...lopend, endTime: '2026-01-05T10:02:00Z' };
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('says which automatic step runs, and reads history and tasks again until it is done', async () => {
    const reloadHistory = vi.fn();
    const taken = state([]);
    api.useOpenTasks.mockReturnValue(taken);
    geschiedenis({ 'pi-1': [lopend] }, reloadHistory);
    const { rerender } = toon(LIVE);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Automatische stap bezig: Aanmaken projectmap eDOCS. De pagina werkt zichzelf bij.'
    );
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    expect(reloadHistory).toHaveBeenCalledTimes(1);
    expect(taken.reload).toHaveBeenCalledTimes(1);

    // Done: the documents (R2.1 makes the case folder here) are read again.
    geschiedenis({ 'pi-1': [klaar] });
    rerender(<Pagina />);
    expect(screen.queryByText(/Automatische stap/)).not.toBeInTheDocument();
    expect(api.useInstanceDocuments).toHaveBeenCalledWith('pi-1', 1);
  });

  it('says so when the step takes longer than the page waits', async () => {
    geschiedenis({ 'pi-1': [lopend] });
    toon(LIVE);
    await act(async () => {
      vi.advanceTimersByTime(4 * 60_000);
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Aanmaken projectmap eDOCS duurt langer dan verwacht. Vernieuw de pagina later om de voortgang te zien.'
    );
  });
});

describe('Mijn projecten: a task the task list missed', () => {
  it('reads the task list once more, and then offers the claim', async () => {
    const user = userEvent.setup({ delay: null });
    const reload = vi.fn();
    api.useOpenTasks.mockReturnValue(state([], { reload }));
    geschiedenis({ 'pi-1': [stap()] });
    const { rerender } = toon(LIVE);
    expect(reload).toHaveBeenCalledTimes(1);

    // Still not in it, so it is for another role: not asked again.
    rerender(<Pagina project={LIVE} />);
    expect(reload).toHaveBeenCalledTimes(1);

    api.useOpenTasks.mockReturnValue(state([taak()], { reload }));
    rerender(<Pagina project={LIVE} />);
    await user.click(taakKnop());
    expect(screen.getByRole('button', { name: 'Taak claimen' })).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits until both were read, and leaves a complete list alone', () => {
    const reload = vi.fn();
    geschiedenis({ 'pi-1': [stap()] });
    api.useOpenTasks.mockReturnValue(state([], { reload, loading: true }));
    const { rerender } = toon(LIVE);
    api.useOpenTasks.mockReturnValue(state([taak()], { reload }));
    rerender(<Pagina project={LIVE} />);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('Mijn projecten: the documents of the current sub-phase', () => {
  it('are read once for the header and the documents panel together', () => {
    toon(LIVE);
    const gevraagd = api.useInstanceDocuments.mock.calls.filter(([id]) => id === 'pi-1');
    expect(gevraagd.length).toBeGreaterThan(0);
    // The page asks for the run; the panel, given the answer, asks for nothing.
    expect(api.useInstanceDocuments.mock.calls.some(([id]) => id === null)).toBe(true);
    expect(gevraagd).toHaveLength(api.useInstanceDocuments.mock.calls.length / 2);
  });
});
