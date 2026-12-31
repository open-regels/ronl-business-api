// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const logboek = vi.hoisted(() => vi.fn());
vi.mock('../../services/api', () => ({ businessApi: { rip: { logboek } } }));
vi.mock('../../services/infra.api', () => ({
  usePlanning: () => ({ data: { projecten: [], personen: [{ id: 'els', naam: 'Els' }] } }),
}));

import LogboekPagina from './LogboekPagina';

const regel = (id: number, over = {}) => ({
  id,
  wanneer: '2026-01-05T10:00:00Z',
  project: { sleutel: 'a', nummer: '24102', naam: 'Weg' },
  door: { id: 'jan', naam: 'Jan' },
  rol: 'projectleider',
  actie: 'taak-overgezet',
  onderwerp: `Taak ${id}`,
  van: 'els',
  naar: 'Piet',
  reden: 'verlof',
  mislukt: false,
  ...over,
});
const toon = () => render(<LogboekPagina user={null} />);
const meer = () => screen.findByRole('button', { name: 'Oudere wijzigingen laden' });

beforeEach(() => vi.clearAllMocks());

it('shows every line with its project and the names the board knows', async () => {
  logboek.mockResolvedValue({
    success: true,
    data: [
      regel(2),
      regel(1, { project: null, actie: 'planning-gepubliceerd', van: null, naar: null }),
    ],
  });
  toon();
  expect(await screen.findByText(/Taak overgezet: Taak 2/)).toBeInTheDocument();
  expect(screen.getByText('Els → Piet')).toBeInTheDocument();
  expect(screen.getByRole('row', { name: /24102 Weg/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Oudere/ })).not.toBeInTheDocument();
  expect(logboek).toHaveBeenCalledWith(undefined, undefined);
});

it('loads older lines after the last one, and keeps what it has when that fails', async () => {
  const eerste = Array.from({ length: 100 }, (_, i) => regel(500 - i));
  logboek.mockResolvedValueOnce({ success: true, data: eerste });
  toon();
  logboek.mockRejectedValueOnce(new Error('net'));
  await userEvent.click(await meer());
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getAllByRole('row')).toHaveLength(101);
  expect(logboek).toHaveBeenLastCalledWith(undefined, 401);
});

it('adds them below', async () => {
  const eerste = Array.from({ length: 100 }, (_, i) => regel(500 - i));
  logboek.mockResolvedValueOnce({ success: true, data: eerste });
  logboek.mockResolvedValueOnce({ success: true, data: [regel(7)] });
  toon();
  await userEvent.click(await meer());
  expect(await screen.findByText(/: Taak 7$/)).toBeInTheDocument();
  expect(screen.getAllByRole('row')).toHaveLength(102);
});

it('says when there is nothing, or no answer', async () => {
  logboek.mockResolvedValueOnce({ success: true, data: [] });
  const { unmount } = toon();
  expect(await screen.findByText('Er is nog niets gewijzigd.')).toBeInTheDocument();
  unmount();
  logboek.mockResolvedValueOnce({ success: false });
  toon();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});
