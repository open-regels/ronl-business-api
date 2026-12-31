// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLAN_V1 } from '@ronl/shared';

const token = vi.hoisted(() => ({ sub: 'ik', realm_access: { roles: [] as string[] } }));
vi.mock('../../services/keycloak', () => ({ default: { tokenParsed: token } }));
const businessApi = vi.hoisted(() => ({
  task: { zetOver: vi.fn(), get: vi.fn() },
  process: { start: vi.fn() },
  rip: { zaakmapSjabloon: vi.fn(), kiesZaakmap: vi.fn() },
}));
vi.mock('../../services/api', () => ({ businessApi }));
const api = vi.hoisted(() => ({
  usePlanVersies: vi.fn(),
  useRipOpenTasks: vi.fn(),
  useOverzettenNaar: vi.fn(),
  usePlanning: vi.fn(),
  useRipActiveAcrossPhases: vi.fn(),
  useRipCompletedAcrossPhases: vi.fn(),
}));
vi.mock('../../services/infra.api', () => api);
const mockPaneel = vi.hoisted(() => vi.fn());
vi.mock('./TaskWorkPanel', () => ({
  default: (props: { onDone: () => void }) => {
    mockPaneel(props);
    return <button onClick={props.onDone}>stub-voltooi</button>;
  },
}));

import { BEHEER_ONDERDELEN } from '../../pages/infra-board/board.config';
import Beheer from './Beheer';

const state = (data: unknown, over = {}) => ({
  data,
  loading: false,
  error: false,
  reload: vi.fn(),
  ...over,
});
const als = (...roles: string[]) => (token.realm_access.roles = roles);
const rij = (id: string, sleutel: string, over = {}) => ({
  id,
  businessKey: sleutel,
  startTime: '2026-01-01T09:00:00Z',
  projectNumber: sleutel.toUpperCase(),
  projectName: `Project ${sleutel}`,
  edocsWorkspaceId: '',
  leadRole: '',
  phaseCode: 'R2.2',
  ...over,
});
const jan = { id: 'jan', naam: 'Jan' };
const ria = { id: 'ria', naam: 'Ria' };
const personen = [
  { id: 'ik', naam: 'Ikzelf', rollen: ['rip-projectleider'] },
  { ...jan, rollen: ['rip-projectleider'] },
  { ...ria, rollen: ['rip-projectondersteuner'] },
];
const planning = (over = {}) => ({
  projecten: [
    {
      sleutel: 'a',
      projectleider: { id: 'ik', naam: 'Ikzelf' },
      projectondersteuner: null,
      plan: { version: 1, ...PLAN_V1 },
    },
    {
      sleutel: 'b',
      projectleider: jan,
      projectondersteuner: ria,
      plan: { version: 1, ...PLAN_V1 },
    },
  ],
  planZonderKopie: { version: 1, ...PLAN_V1 },
  eigenDeadlines: {},
  personen,
  ...over,
});
const taak = (id: string, processInstanceId: string, assignee: string | null) => ({
  id,
  name: `Taak\n${id}`,
  created: '2026-01-01T09:00:00Z',
  processInstanceId,
  taskDefinitionKey: 'A',
  assignee,
});
const onGa = vi.fn();
const toon = (gekozen?: string) => render(<Beheer taak={gekozen} onGa={onGa} />);
const opties = (label: string) =>
  within(screen.getByLabelText(label))
    .getAllByRole('option')
    .map((o) => o.textContent);
const kies = (label: string, optie: string) =>
  userEvent.selectOptions(screen.getByLabelText(label), optie);

beforeEach(() => {
  vi.clearAllMocks();
  als('rip-projectleider');
  api.usePlanVersies.mockReturnValue(state([{ versie: 3, inhoud: PLAN_V1 }]));
  api.usePlanning.mockReturnValue(state(planning()));
  api.useRipActiveAcrossPhases.mockReturnValue(state([rij('pi-a', 'a'), rij('pi-b', 'b')]));
  api.useRipCompletedAcrossPhases.mockReturnValue(state([]));
  api.useRipOpenTasks.mockReturnValue(
    state([
      taak('een', 'pi-a', 'jan'),
      taak('twee', 'pi-b', 'ik'),
      taak('drie', 'pi-b', 'jan'),
      taak('weg', 'pi-z', 'ik'),
    ])
  );
  api.useOverzettenNaar.mockImplementation((id: string | null) =>
    state(id ? [jan, ria, { id: 'nieuw', naam: 'Nieuw' }] : null)
  );
  businessApi.task.zetOver.mockResolvedValue({ success: true });
  businessApi.task.get.mockImplementation(async (id: string) => ({ success: true, data: { id } }));
  businessApi.process.start.mockResolvedValue({
    success: true,
    data: { processInstanceId: 'pi-n' },
  });
  businessApi.rip.zaakmapSjabloon.mockResolvedValue({ success: false });
});

it('opens every other section', async () => {
  toon();
  expect(screen.getByText(/Nu versie 3, 133,6 weken in totaal/)).toBeInTheDocument();
  for (const o of BEHEER_ONDERDELEN) {
    const knop = screen.getByRole('button', { name: new RegExp(`^${o.label}( openen)?$`) });
    await userEvent.click(knop);
    expect(onGa).toHaveBeenLastCalledWith({ tab: 'beheer', onderdeel: o.id });
  }
});

describe('starting a project', () => {
  const vul = async (nr: string, naam = 'Weg') => {
    await waitFor(() =>
      expect(screen.getByText('Project starten', { selector: 'button' })).toBeEnabled()
    );
    await userEvent.type(screen.getByLabelText('Projectnummer'), nr);
    await userEvent.type(screen.getByLabelText('Projectnaam'), naam);
  };
  const start = () => userEvent.click(screen.getByRole('button', { name: 'Project starten' }));

  it('starts R2.1 with the team, me as projectleider, and confirms', async () => {
    toon();
    await vul('26014');
    expect(opties('Projectleider')).toEqual(['Nog niet ingevuld', 'Ikzelf', 'Jan']);
    await kies('Projectondersteuner', 'Ria');
    await start();
    expect(businessApi.process.start).toHaveBeenCalledWith(
      'RipR21Process',
      { projectNumber: '26014', projectName: 'Weg' },
      undefined,
      { projectleider: { id: 'ik', naam: 'Ikzelf' }, projectondersteuner: ria }
    );
    expect(
      await screen.findByText(/Project 26014 is gestart in 2.1, met standaardplanning versie 3/)
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Projectnummer')).toHaveValue('');
    expect(api.useRipActiveAcrossPhases.mock.results.at(-1)!.value.reload).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Bekijk project' }));
    expect(onGa).toHaveBeenCalledWith({
      tab: 'project',
      project: { nr: '26014', instanceId: 'pi-n' },
    });
  });

  it('can start without a projectleider', async () => {
    toon();
    await vul('26014');
    await kies('Projectleider', 'Nog niet ingevuld');
    await start();
    expect(businessApi.process.start.mock.calls[0][3]).toEqual({
      projectleider: null,
      projectondersteuner: null,
    });
  });

  it('refuses a number that exists before anything is recorded', async () => {
    toon();
    await vul('a');
    await start();
    expect(screen.getByText('Project a bestaat al: Project a.')).toBeInTheDocument();
    expect(screen.getByLabelText('Projectnummer')).toHaveAttribute('aria-invalid', 'true');
    expect(businessApi.process.start).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Projectnummer'), '9');
    expect(screen.queryByText(/bestaat al/)).not.toBeInTheDocument();
  });

  it.each([
    [{ code: 'PROJECT_BESTAAT_AL', message: 'Project 1 bestaat al.' }, 'Project 1 bestaat al.'],
    [{ code: 'PROCESS_START_FAILED', message: 'x', details: 'engine zegt nee' }, 'engine zegt nee'],
    [{ code: 'PROCESS_START_FAILED', message: 'English' }, /kon niet worden gestart/],
    [undefined, /kon niet worden gestart/],
  ])('says why the server refused: %j', async (error, tekst) => {
    businessApi.process.start.mockResolvedValue({ success: false, error });
    toon();
    await vul('1');
    await start();
    expect(await screen.findByText(tekst)).toBeInTheDocument();
    expect(screen.getByLabelText('Projectnummer')).toHaveValue('1');
  });

  it('says so when the server does not answer', async () => {
    businessApi.process.start.mockRejectedValue(new Error('net'));
    api.useRipActiveAcrossPhases.mockReturnValue(state(null, { loading: true }));
    toon();
    await vul('1');
    await start();
    expect(await screen.findByText(/kon niet worden gestart/)).toBeInTheDocument();
  });
});

describe('managing tasks', () => {
  const TAAK = 'Openstaande taak';
  const zetOver = () =>
    userEvent.click(screen.getByRole('button', { name: 'Overzetten op andere naam' }));

  it('lists the tasks of my own projects; my own elsewhere only to finish', async () => {
    toon();
    expect(screen.getByText('Je beheert de taken in je eigen projecten.')).toBeInTheDocument();
    expect(opties(TAAK)).toEqual(['Kies een taak', 'A · 2.2 · Taak een']);
    await kies('Bewerking', 'Afhandelen');
    expect(opties(TAAK)).toEqual(['Kies een taak', 'A · 2.2 · Taak een', 'B · 2.2 · Taak twee']);
  });

  it.each([
    [['rip-manager-pb'], 'Je beheert de taken in alle projecten.', 4],
    [['infra-beheerder'], 'Je beheert de taken in alle projecten.', 4],
    // In the team, but without the role that goes with it.
    [['rip-ontwerper'], /je account heeft de rol die daarbij hoort niet/, 1],
  ])('for %j', (rollen, tekst, aantal) => {
    als(...rollen);
    toon();
    expect(screen.getByText(tekst)).toBeInTheDocument();
    expect(opties(TAAK)).toHaveLength(aantal);
  });

  it('says that someone outside every team only has their own tasks', () => {
    als('rip-ontwerper');
    api.usePlanning.mockReturnValue(state(planning({ projecten: [] })));
    toon();
    expect(screen.getByText(/Je kunt je eigen taken afhandelen/)).toBeInTheDocument();
    expect(opties(TAAK)).toEqual(['Geen taken die je hiervoor mag kiezen']);
  });

  it('puts the task it was opened for on another name, with a reason', async () => {
    toon('een');
    expect(screen.getByLabelText(TAAK)).toHaveValue('een');
    // Not to whoever has it already.
    expect(opties('Nieuwe actiehouder')).toEqual([
      'Kies een persoon',
      'Ria, projectondersteuner',
      'Nieuw',
    ]);
    await kies('Nieuwe actiehouder', 'nieuw');
    const knop = screen.getByRole('button', { name: 'Overzetten op andere naam' });
    expect(knop).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Reden'), 'Jan is met verlof');
    await userEvent.click(knop);
    expect(businessApi.task.zetOver).toHaveBeenCalledWith('een', 'nieuw', 'Jan is met verlof');
    expect(await screen.findByRole('status')).toHaveTextContent(
      '“Taak een” staat nu op naam van Nieuw.'
    );
    expect(screen.getByLabelText('Reden')).toHaveValue('');
    expect(api.useRipOpenTasks.mock.results.at(-1)!.value.reload).toHaveBeenCalled();
  });

  it.each([
    [
      { success: false, error: { code: 'ACTIEHOUDER_ONGELDIG', message: 'Kies iemand' } },
      'Kies iemand',
    ],
    [
      { success: false, error: { code: 'TASK_ASSIGNEE_FAILED', message: 'English' } },
      /niet overgezet/,
    ],
    [null, /niet overgezet/],
  ])('keeps what was typed when it is refused: %j', async (antwoord, tekst) => {
    if (antwoord) businessApi.task.zetOver.mockResolvedValue(antwoord);
    else businessApi.task.zetOver.mockRejectedValue(new Error('net'));
    toon('een');
    await kies('Nieuwe actiehouder', 'nieuw');
    await userEvent.type(screen.getByLabelText('Reden'), 'verlof');
    await zetOver();
    expect(await screen.findByText(tekst)).toBeInTheDocument();
    expect(screen.getByLabelText('Reden')).toHaveValue('verlof');
  });

  it('says when there is nobody to choose, or the names are missing', () => {
    api.useOverzettenNaar.mockReturnValue(state([jan]));
    const { unmount } = toon('een');
    expect(screen.getByText(/nog niemand anders met een rol/)).toBeInTheDocument();
    unmount();
    api.useOverzettenNaar.mockReturnValue(state(null, { error: true }));
    toon('een');
    expect(screen.getByText(/namen konden niet worden opgehaald/)).toBeInTheDocument();
  });

  it('finishes a task only through its own form', async () => {
    toon('een');
    await kies('Bewerking', 'afhandelen');
    await userEvent.click(screen.getByRole('button', { name: 'Afhandelen' }));
    const kop = await screen.findByRole('heading', { name: /Taak afhandelen: A · 2.2 · Taak een/ });
    expect(kop).toHaveFocus();
    // Somebody else's: without claiming it first.
    expect(mockPaneel.mock.lastCall![0]).toMatchObject({ task: { id: 'een' }, zonderClaim: true });
    await userEvent.click(screen.getByRole('button', { name: 'Sluiten' }));
    expect(screen.queryByText('stub-voltooi')).not.toBeInTheDocument();
    await kies(TAAK, 'twee');
    await userEvent.click(screen.getByRole('button', { name: 'Afhandelen' }));
    await userEvent.click(await screen.findByText('stub-voltooi'));
    expect(mockPaneel.mock.lastCall![0]).toMatchObject({ zonderClaim: false });
    expect(screen.getByRole('status')).toHaveTextContent('“Taak twee” is afgehandeld.');
    expect(screen.queryByText('stub-voltooi')).not.toBeInTheDocument();
  });

  it.each([
    () => businessApi.task.get.mockResolvedValue({ success: false }),
    () => businessApi.task.get.mockRejectedValue(new Error('404')),
  ])('says when the task is gone', async (gaat) => {
    gaat();
    toon('een');
    await kies('Bewerking', 'afhandelen');
    await userEvent.click(screen.getByRole('button', { name: 'Afhandelen' }));
    expect(await screen.findByText(/kon niet worden geopend/)).toBeInTheDocument();
  });

  it('never chooses another task than the one it was opened for', () => {
    toon('drie');
    expect(screen.getByLabelText(TAAK)).toHaveValue('');
    expect(screen.getByText(/al afgerond of mag je hiervoor niet kiezen/)).toBeInTheDocument();
  });

  it('claims nothing while the tasks load or when they could not be read', () => {
    api.useRipOpenTasks.mockReturnValue(state(null, { loading: true }));
    const { unmount } = toon('een');
    expect(opties(TAAK)).toEqual(['Taken laden…']);
    unmount();
    api.useRipOpenTasks.mockReturnValue(state(null, { error: true }));
    toon();
    expect(opties(TAAK)).toEqual(['De taken konden niet worden opgehaald']);
  });
});
