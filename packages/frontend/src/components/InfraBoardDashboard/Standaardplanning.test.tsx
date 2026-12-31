// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLAN_V1, type PlanContent } from '@ronl/shared';

const token = vi.hoisted(() => ({ sub: 'ik', realm_access: { roles: [] as string[] } }));
vi.mock('../../services/keycloak', () => ({ default: { tokenParsed: token } }));
const publiceerPlan = vi.hoisted(() => vi.fn());
vi.mock('../../services/api', () => ({ businessApi: { rip: { publiceerPlan } } }));
const api = vi.hoisted(() => ({
  usePlanVersies: vi.fn(),
  usePhaseModels: vi.fn(),
  usePlanning: vi.fn(),
  useRipActiveAcrossPhases: vi.fn(),
  useRipCompletedAcrossPhases: vi.fn(),
}));
vi.mock('../../services/infra.api', () => api);

import Standaardplanning from './Standaardplanning';

const state = (data: unknown, over = {}) => ({
  data,
  loading: false,
  error: false,
  reload: vi.fn(),
  ...over,
});
const als = (...roles: string[]) => (token.realm_access.roles = roles);
const versie = (n: number, inhoud: PlanContent = PLAN_V1) => ({
  versie: n,
  inhoud,
  door: `Persoon ${n}`,
  aanleiding: 'Correctie',
  toelichting: `Toelichting ${n}`,
  toepassenOp: 'nieuw',
  createdAt: '2026-01-05T10:00:00Z',
});
const metDuur = (amount: number): PlanContent => ({
  ...PLAN_V1,
  lines: PLAN_V1.lines.map((l, i) => (i ? l : { ...l, amount })),
});
const node = (id: string, label: string, col: number) => ({
  id,
  bpmnId: id,
  kind: 'task',
  col,
  row: 0,
  label,
});
// Two tasks of 5 days in 20: fits. In R6.1 a chain that does not.
const model = (phaseCode: string, taken: ReturnType<typeof node>[]) => ({
  phaseCode,
  lanes: [],
  nodes: taken,
  edges: taken.slice(1).map((t, i) => ({ from: taken[i].id, to: t.id })),
});
const lang = Array.from({ length: 13 }, (_, i) => node(`L${i}`, 'Accorderen', i));
const modellen = new Map([
  ['R2.1', model('R2.1', [node('A', 'Opstellen\nplan', 0), node('B', 'Accorderen plan', 1)])],
  ['R6.1', model('R6.1', lang)],
]);
const onUnsaved = vi.fn();
const toon = () => render(<Standaardplanning onUnsavedChange={onUnsaved} />);
const bewerk = () => userEvent.click(screen.getByRole('button', { name: 'Planning bewerken' }));
const zet = async (label: string, waarde: string) => {
  const veld = screen.getByLabelText(label);
  await userEvent.clear(veld);
  await userEvent.type(veld, waarde);
};
const publiceer = () => screen.getByRole('button', { name: 'Publiceren' });

beforeEach(() => {
  vi.clearAllMocks();
  window.scrollTo = vi.fn();
  als('infra-planning-beheer');
  api.usePlanVersies.mockReturnValue(state([versie(2), versie(1, metDuur(5))]));
  api.usePhaseModels.mockReturnValue(state(modellen));
  api.usePlanning.mockReturnValue(state(null));
  api.useRipActiveAcrossPhases.mockReturnValue(
    state([
      {
        id: 'pi',
        businessKey: 'a',
        startTime: '2026-01-01T09:00:00Z',
        projectNumber: '1',
        projectName: 'x',
        phaseCode: 'R2.2',
        leadRole: '',
      },
      {
        id: 'pj',
        businessKey: 'b',
        startTime: '2026-01-01T09:00:00Z',
        projectNumber: '2',
        projectName: 'y',
        phaseCode: 'R6.1',
        leadRole: '',
      },
    ])
  );
  api.useRipCompletedAcrossPhases.mockReturnValue(state([]));
  publiceerPlan.mockResolvedValue({ success: true, data: { versie: 3, bijgewerkteProjecten: 1 } });
});

describe('reading', () => {
  it('shows the plan to everyone, and only its managers can change it', () => {
    als('rip-projectleider');
    toon();
    expect(screen.getByText('5 jan 2026 door Persoon 2')).toBeInTheDocument();
    expect(screen.getByText(/Alleen wie de standaardplanning beheert/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /bewerken|Terugzetten/ })).not.toBeInTheDocument();
    expect(screen.getByText(/In 1 stap passen de taken niet/)).toBeInTheDocument();
    expect(screen.getByText('39 dagen nodig, 35 beschikbaar')).toBeInTheDocument();
    expect(screen.getByText('Past: 8 van 20 dagen')).toBeInTheDocument();
    expect(screen.getAllByText(/procesmodel ontbreekt/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Geen stap in deze planning: 5.3/)).toBeInTheDocument();
  });

  it('shows the tasks of a chosen sub-phase', async () => {
    toon();
    const taken = screen.getByRole('region', { name: 'Doorlooptijd per taak' });
    expect(
      within(taken).getByRole('row', { name: /Opstellen plan Document 5 werkdagen Einde 2.1/ })
    ).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Taken per deelfase'), 'R3.1');
    expect(screen.getByText(/procesmodel van deze deelfase kon niet/)).toBeInTheDocument();
  });

  it('says when it loads or fails', () => {
    api.usePlanVersies.mockReturnValue(state(null, { loading: true }));
    const { unmount } = toon();
    expect(screen.getByText('Standaardplanning laden…')).toBeInTheDocument();
    unmount();
    api.usePlanVersies.mockReturnValue(state(null, { error: true }));
    const tweede = toon();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    tweede.unmount();
    api.usePlanVersies.mockReturnValue(state([]));
    toon();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

describe('editing', () => {
  it('says what changed, and publishes it with a reason', async () => {
    toon();
    await bewerk();
    expect(screen.getByText('Je hebt nog niets gewijzigd.')).toBeInTheDocument();
    expect(publiceer()).toBeDisabled();
    await zet('Duur stap 2.1', '6');
    expect(onUnsaved).toHaveBeenLastCalledWith(true);
    expect(
      screen.getByText('2.1 Projectplan planvoorbereiding: 4 weken → 6 weken')
    ).toBeInTheDocument();
    expect(screen.getByText('135,6 weken, was 133,6 weken')).toBeInTheDocument();
    expect(publiceer()).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('Aanleiding'), 'Afspraak binnen Infra');
    await userEvent.type(screen.getByLabelText('Toelichting'), 'Meer tijd');
    // The project in its last sub-phase has nothing left to change.
    await userEvent.click(screen.getByLabelText(/Ook 1 lopend project,/));
    await userEvent.click(publiceer());
    expect(publiceerPlan).toHaveBeenCalledWith({
      inhoud: metDuur(6),
      basisVersie: 2,
      aanleiding: 'Afspraak binnen Infra',
      toelichting: 'Meer tijd',
      toepassenOp: 'lopend',
    });
    expect(
      await screen.findByText('Versie 3 is gepubliceerd en toegepast op 1 lopend project.')
    ).toBeInTheDocument();
    expect(onUnsaved).toHaveBeenLastCalledWith(false);
    expect(api.usePlanVersies.mock.results.at(-1)!.value.reload).toHaveBeenCalled();
  });

  it('keeps the draft when somebody published in between, and compares it with theirs', async () => {
    const { rerender } = toon();
    await bewerk();
    await zet('Duur stap 2.1', '6');
    await userEvent.type(screen.getByLabelText('Toelichting'), 'Meer tijd');
    publiceerPlan.mockResolvedValueOnce({
      success: false,
      error: {
        code: 'STANDAARDPLANNING_VEROUDERD',
        message: 'Els heeft intussen versie 3 gepubliceerd.',
      },
    });
    await userEvent.click(publiceer());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Els heeft intussen versie 3 gepubliceerd.'
    );
    const reload = api.usePlanVersies.mock.results.at(-1)!.value.reload;
    expect(reload).toHaveBeenCalled();
    api.usePlanVersies.mockReturnValue(state([versie(3, metDuur(8)), versie(2)]));
    rerender(<Standaardplanning onUnsavedChange={onUnsaved} />);
    expect(screen.getByLabelText('Duur stap 2.1')).toHaveValue(6);
    expect(screen.getByLabelText('Toelichting')).toHaveValue('Meer tijd');
    expect(
      screen.getByText('2.1 Projectplan planvoorbereiding: 8 weken → 6 weken')
    ).toBeInTheDocument();
    await userEvent.click(publiceer());
    expect(publiceerPlan.mock.lastCall![0]).toMatchObject({ basisVersie: 3 });
  });

  it.each([
    [
      {
        success: false,
        error: { code: 'STANDAARDPLANNING_ONGELDIG', message: 'Stap 2.1 klopt niet.' },
      },
      'Stap 2.1 klopt niet.',
    ],
    [
      { success: false, error: { code: 'PLANNING_FAILED', message: 'English' } },
      /concept staat er nog/,
    ],
    [null, /concept staat er nog/],
  ])('keeps the draft on any other refusal: %j', async (antwoord, tekst) => {
    if (antwoord) publiceerPlan.mockResolvedValue(antwoord);
    else publiceerPlan.mockRejectedValue(new Error('net'));
    toon();
    await bewerk();
    await zet('Duur stap 2.1', '6');
    await userEvent.type(screen.getByLabelText('Toelichting'), 'Meer tijd');
    await userEvent.click(publiceer());
    expect(await screen.findByText(tekst)).toBeInTheDocument();
    expect(screen.getByLabelText('Duur stap 2.1')).toHaveValue(6);
  });

  it('edits, adds and removes steps, and refuses a plan that cannot be right', async () => {
    toon();
    await bewerk();
    await zet('Omschrijving stap 2.2', 'VO');
    await zet('Opmerking bij stap 2.2', 'Let op');
    await userEvent.selectOptions(screen.getByLabelText('Eenheid stap 2.2'), 'werkdagen');
    await userEvent.clear(screen.getByLabelText('Opmerking bij stap 2.1'));
    const vrij = screen.getAllByLabelText(/Vrij ervoor/)[0];
    await userEvent.clear(vrij);
    await userEvent.type(vrij, '3');
    await userEvent.click(screen.getByRole('button', { name: 'Stap 2.3 verwijderen' }));
    expect(screen.getByRole('button', { name: 'Stap 6.1 verwijderen' })).toBeDisabled();
    const lijst = screen.getByText('2.3 Toetsen voorlopig ontwerp: verwijderd').closest('ul')!;
    expect(lijst).toHaveTextContent('2.2 VO: 12 weken → 12 werkdagen');
    expect(lijst).toHaveTextContent('2.2 VO: opmerking gewijzigd');
    expect(lijst).toHaveTextContent('5.1 Voorbereiden uitvoering: 1 → 3 werkdagen vrij ervoor');
    await userEvent.click(screen.getByRole('button', { name: /Stap toevoegen aan 6/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('Stap 6.2 heeft geen omschrijving.');
    await zet('Omschrijving stap 6.2', 'Napraten');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Deelfase stap 6.2'), 'R2.1');
    expect(screen.getByRole('alert')).toHaveTextContent('eerdere deelfase');
    await userEvent.click(screen.getByRole('button', { name: 'Annuleren' }));
    expect(screen.getByText('Versies')).toBeInTheDocument();
  });

  it('edits lead times, in general and for one task', async () => {
    toon();
    await bewerk();
    const document = screen.getByLabelText(/Document opstellen of bijwerken/);
    await userEvent.type(document, '0');
    expect(
      screen.getByText('Document opstellen of bijwerken: 5 → 50 werkdagen')
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Doorlooptijd: Accorderen plan'), '0');
    expect(screen.getByText('Taak Accorderen plan (2.1): 3 → 30 werkdagen')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Standaard voor Accorderen plan' }));
    expect(screen.queryByText(/Taak Accorderen plan/)).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Soort: Accorderen plan'), 'Document');
    expect(screen.getByText('Taak Accorderen plan (2.1): 3 → 50 werkdagen')).toBeInTheDocument();
  });

  it('starts from an older version to go back to it', async () => {
    toon();
    await userEvent.click(screen.getByRole('button', { name: 'Terugzetten naar versie 1' }));
    expect(screen.getByLabelText('Toelichting')).toHaveValue('Terug naar versie 1');
    await userEvent.click(publiceer());
    await waitFor(() =>
      expect(publiceerPlan).toHaveBeenCalledWith(
        expect.objectContaining({ inhoud: metDuur(5), basisVersie: 2, toepassenOp: 'nieuw' })
      )
    );
    expect(await screen.findByText('Versie 3 is gepubliceerd.')).toBeInTheDocument();
  });
});
