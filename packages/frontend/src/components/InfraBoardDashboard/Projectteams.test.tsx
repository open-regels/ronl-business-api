// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLAN_V1 } from '@ronl/shared';

const token = vi.hoisted(() => ({ sub: 'ik', realm_access: { roles: [] as string[] } }));
vi.mock('../../services/keycloak', () => ({ default: { tokenParsed: token } }));
const bewaarTeam = vi.hoisted(() => vi.fn());
vi.mock('../../services/api', () => ({ businessApi: { rip: { bewaarTeam } } }));
const api = vi.hoisted(() => ({
  usePlanning: vi.fn(),
  useRipActiveAcrossPhases: vi.fn(),
  useRipCompletedAcrossPhases: vi.fn(),
}));
vi.mock('../../services/infra.api', () => api);

import Projectteams from './Projectteams';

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
const opslaan = (nr: string) => screen.getByRole('button', { name: `Opslaan voor ${nr}` });

beforeEach(() => {
  vi.clearAllMocks();
  als('rip-manager-pb');
  api.usePlanning.mockReturnValue(state(planning()));
  api.useRipActiveAcrossPhases.mockReturnValue(state([rij('pi-b', 'b'), rij('pi-a', 'a')]));
  api.useRipCompletedAcrossPhases.mockReturnValue(state([]));
  bewaarTeam.mockResolvedValue({ success: true });
});

it('saves a changed team', async () => {
  render(<Projectteams />);
  expect(opslaan('A')).toBeDisabled();
  await userEvent.selectOptions(screen.getByLabelText('Projectondersteuner van A'), 'Ria');
  await userEvent.click(opslaan('A'));
  expect(bewaarTeam).toHaveBeenCalledWith('a', {
    projectleider: { id: 'ik', naam: 'Ikzelf' },
    projectondersteuner: ria,
  });
  expect(await screen.findByText('Opgeslagen.')).toBeInTheDocument();
  expect(api.usePlanning.mock.results.at(-1)!.value.reload).toHaveBeenCalled();
});

it('keeps offering who has the place now, also when the board no longer knows them', () => {
  api.usePlanning.mockReturnValue(state(planning({ personen: [] })));
  render(<Projectteams />);
  expect(screen.getByLabelText('Projectleider van B')).toHaveValue('jan');
});

it.each([
  [
    { success: false, error: { code: 'PROJECTTEAM_ONGELDIG', message: 'Kies iemand' } },
    'Kies iemand',
  ],
  [{ success: false, error: { code: 'PLANNING_FAILED', message: 'English' } }, /niet gelukt/],
  [null, /niet gelukt/],
])('says why it was not saved: %j', async (antwoord, tekst) => {
  if (antwoord) bewaarTeam.mockResolvedValue(antwoord);
  else bewaarTeam.mockRejectedValue(new Error('net'));
  render(<Projectteams />);
  await userEvent.selectOptions(screen.getByLabelText('Projectleider van B'), 'Nog niet ingevuld');
  await userEvent.click(opslaan('B'));
  expect(await screen.findByText(tekst)).toBeInTheDocument();
});

it('only shows the teams to everyone else', () => {
  als('rip-projectleider');
  render(<Projectteams />);
  expect(screen.getByText('Ria')).toBeInTheDocument();
  expect(screen.getByText('Niet ingevuld')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});

it('says when it loads, fails, or has nothing', async () => {
  api.usePlanning.mockReturnValue(state(null, { loading: true }));
  const { unmount } = render(<Projectteams />);
  expect(screen.getByText('Projecten laden…')).toBeInTheDocument();
  unmount();
  api.usePlanning.mockReturnValue(state(null, { error: true }));
  const tweede = render(<Projectteams />);
  await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
  tweede.unmount();
  api.usePlanning.mockReturnValue(state(planning()));
  api.useRipActiveAcrossPhases.mockReturnValue(state([]));
  render(<Projectteams />);
  expect(screen.getByText('Er zijn geen lopende projecten.')).toBeInTheDocument();
});
