// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { LogRegel, ProjectTeam, Task } from '@ronl/shared';
import type { BordProject } from '../../pages/infra-board/bord-project';
import type { BordTaak } from '../../pages/infra-board/taken';

const eigenDeadline = vi.hoisted(() => vi.fn());
vi.mock('../../services/api', () => ({ businessApi: { task: { eigenDeadline } } }));
vi.mock('./TaskWorkPanel', () => ({ default: () => <div>werkpaneel</div> }));

import Logboek from './Logboek';
import TaskTable from './TaskTable';

const dag = (d: number) => new Date(2026, 0, d);
const taak = (over: Partial<BordTaak> = {}): BordTaak => ({
  id: 't1',
  fase: 'R2.1',
  nodeId: 'A',
  naam: 'Taak A',
  rol: 'Projectleider',
  assignee: 'ik',
  deadline: dag(20),
  eigen: null,
  klaarOp: null,
  task: { id: 't1' } as Task,
  ...over,
});
const onDeadline = vi.fn();
const onBeheer = vi.fn();
const teamVan = (t: ProjectTeam) => {
  const lid = (id: string | null) => (id ? { id, naam: id } : null);
  return {
    projectleider: lid(t.projectleider),
    projectondersteuner: lid(t.projectondersteuner),
  };
};
function Tabel({
  taken,
  team = { projectleider: null, projectondersteuner: null },
  open = null,
}: {
  taken: BordTaak[];
  team?: ProjectTeam;
  open?: string | null;
}) {
  const [openId, setOpenId] = useState(open);
  const project = { ref: { nr: '1' }, team: teamVan(team) } as BordProject;
  return (
    <TaskTable
      taken={taken}
      ik={{ id: 'ik', roles: ['rip-projectleider'] }}
      projectVan={() => project}
      namen={new Map([['jan', 'Persoon A']])}
      vandaag={dag(5)}
      openId={openId}
      onOpen={setOpenId}
      acties={{ onVoltooid: vi.fn(), onGeclaimd: vi.fn(), onDeadline, onBeheer }}
      leeg="Niets."
    />
  );
}
const veld = () => screen.getByLabelText('Eigen deadline');
const vul = async (waarde: string) => {
  const user = userEvent.setup();
  await user.clear(veld());
  if (waarde) await user.type(veld(), waarde);
  await user.click(screen.getByRole('button', { name: 'Opslaan' }));
};

beforeEach(() => {
  vi.clearAllMocks();
  eigenDeadline.mockResolvedValue({ success: true });
});

it('sorts on the deadline that counts; without one a task comes last', async () => {
  const user = userEvent.setup();
  render(
    <Tabel
      taken={[
        taak({ id: '1', naam: 'Zonder', deadline: null, assignee: null, rol: '' }),
        taak({ id: '2', naam: 'Later' }),
        taak({ id: '3', naam: 'Eigen', eigen: dag(6), assignee: 'jan' }),
        taak({ id: '4', naam: 'Klaar', klaarOp: dag(2), deadline: dag(3) }),
      ]}
    />
  );
  const namen = () =>
    [...document.querySelectorAll('tr[data-task-id] button')].map((b) => b.textContent);
  expect(namen()).toEqual(['Klaar', 'Eigen', 'Later', 'Zonder']);
  expect(screen.getByText('Eigen deadline; planning 20 jan 2026')).toBeInTheDocument();
  expect(screen.getByText('Persoon A')).toBeInTheDocument();
  expect(screen.getByText('Niet bekend')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /^Status/ }));
  expect(namen()).toEqual(['Klaar', 'Eigen', 'Later', 'Zonder']);
  await user.click(screen.getByRole('button', { name: /^Status/ }));
  expect(namen()).toEqual(['Zonder', 'Later', 'Eigen', 'Klaar']);
});

it('says when an own deadline no longer counts, and when there is nothing', () => {
  const { rerender } = render(<Tabel taken={[taak({ eigen: dag(25) })]} />);
  expect(screen.getByText('Planning; eigen deadline vervalt')).toBeInTheDocument();
  rerender(<Tabel taken={[]} />);
  expect(screen.getByText('Niets.')).toBeInTheDocument();
});

it("opens the form of a colleague's task only for who may manage the project's tasks", async () => {
  const user = userEvent.setup();
  const { unmount } = render(<Tabel taken={[taak({ assignee: 'x' })]} open="t1" />);
  expect(screen.getByText('Een collega heeft deze taak geclaimd.')).toBeInTheDocument();
  expect(screen.queryByText('werkpaneel')).not.toBeInTheDocument();
  expect(screen.getByText('Niet ingesteld')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Sluiten' }));
  expect(screen.queryByText('Niet ingesteld')).not.toBeInTheDocument();
  unmount();
  render(
    <Tabel
      taken={[taak({ assignee: 'x' })]}
      open="t1"
      team={{ projectleider: 'ik', projectondersteuner: null }}
    />
  );
  expect(screen.getByText('werkpaneel')).toBeInTheDocument();
  expect(veld()).toBeInTheDocument();
});

it('names the role an open task is for when this user cannot take it', () => {
  render(<Tabel taken={[taak({ assignee: null, task: undefined })]} open="t1" />);
  expect(screen.getByText('Deze taak is voor Projectleider.')).toBeInTheDocument();
});

it('stores an own deadline, and clears it', async () => {
  render(<Tabel taken={[taak({ eigen: dag(10) })]} open="t1" />);
  await vul('2026-01-12');
  expect(eigenDeadline).toHaveBeenCalledWith('t1', '2026-01-12');
  expect(await screen.findByText('Eigen deadline opgeslagen.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Wissen' }));
  expect(eigenDeadline).toHaveBeenLastCalledWith('t1', null);
  expect(await screen.findByText('Eigen deadline gewist.')).toBeInTheDocument();
  expect(onDeadline).toHaveBeenCalledTimes(2);
});

it('refuses a date after the calculated deadline, or none, before asking the server', async () => {
  render(<Tabel taken={[taak()]} open="t1" />);
  await vul('');
  expect(screen.getByRole('status')).toHaveTextContent('Kies een datum.');
  await vul('2026-01-21');
  expect(veld()).toHaveAttribute('aria-invalid', 'true');
  expect(eigenDeadline).not.toHaveBeenCalled();
});

it.each([
  [{ success: false, error: { code: 'NOT_CANDIDATE', message: 'Mag niet.' } }, 'Mag niet.'],
  [{ success: false, error: { code: 'X', message: 'English' } }, /niet gelukt/],
  [new Error('net'), /niet gelukt/],
])('shows why the server refused: %o', async (antwoord, tekst) => {
  if (antwoord instanceof Error) eigenDeadline.mockRejectedValue(antwoord);
  else eigenDeadline.mockResolvedValue(antwoord);
  render(<Tabel taken={[taak()]} open="t1" />);
  await vul('2026-01-12');
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(tekst));
  expect(onDeadline).not.toHaveBeenCalled();
});

it('says that the calculated deadline has passed, or is not known', () => {
  const { unmount } = render(<Tabel taken={[taak({ deadline: dag(4) })]} open="t1" />);
  expect(screen.getByText('De deadline uit de planning is voorbij.')).toBeInTheDocument();
  unmount();
  render(<Tabel taken={[taak({ deadline: null })]} open="t1" />);
  expect(screen.getByText(/geen deadline uit de planning bekend/)).toBeInTheDocument();
});

it('the log says who changed what, with names and dates people can read', () => {
  const regel = (over: Partial<LogRegel>): LogRegel =>
    ({
      id: 1,
      wanneer: '2026-06-03T14:12:00Z',
      door: { id: 'jan', naam: 'Persoon A' },
      rol: null,
      actie: 'eigen-deadline',
      onderwerp: 'Taak\nA',
      van: null,
      naar: '2026-01-12',
      reden: null,
      mislukt: false,
      ...over,
    }) as LogRegel;
  const { rerender } = render(
    <Logboek
      namen={new Map([['jan', 'Persoon A']])}
      regels={[
        regel({}),
        regel({
          id: 2,
          actie: 'taak-afgehandeld',
          rol: 'projectleider',
          van: 'jan',
          naar: 'zz',
          reden: 'Ziek',
          mislukt: true,
        }),
        regel({ id: 3, actie: 'taak-geclaimd', naar: null }),
      ]}
    />
  );
  const rijen = screen.getAllByRole('row').slice(1);
  expect(rijen[0]).toHaveTextContent(
    /3 jun 2026 16:12.*Actiehouder.*Eigen deadline: Taak A.*geen → 12 jan 2026/
  );
  expect(rijen[1]).toHaveTextContent(/Projectleider.*Niet gelukt.*Persoon A → zz.*Ziek/);
  expect(rijen[2]).toHaveTextContent('Taak geclaimd: Taak A––');
  rerender(<Logboek namen={new Map()} regels={[]} />);
  expect(screen.getByText('Er is nog niets gewijzigd.')).toBeInTheDocument();
});

it('offers to manage an open task to whoever may, whichever role it is for', async () => {
  const user = userEvent.setup();
  const ikLeid = { projectleider: 'ik', projectondersteuner: null };
  const ander = taak({ assignee: 'jan', task: undefined });
  const { rerender } = render(<Tabel taken={[ander]} team={ikLeid} open="t1" />);
  await user.click(screen.getByRole('button', { name: 'Taak beheren' }));
  expect(onBeheer).toHaveBeenCalledWith('t1');
  rerender(<Tabel taken={[{ ...ander, klaarOp: dag(2) }]} team={ikLeid} open="t1" />);
  expect(screen.queryByRole('button', { name: 'Taak beheren' })).not.toBeInTheDocument();
  rerender(<Tabel taken={[ander]} open="t1" />);
  expect(screen.queryByRole('button', { name: 'Taak beheren' })).not.toBeInTheDocument();
});
