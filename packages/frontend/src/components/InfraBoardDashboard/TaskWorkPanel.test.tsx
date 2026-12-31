// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Task } from '@ronl/shared';

const task = vi.hoisted(() => ({ variables: vi.fn(), claim: vi.fn() }));
vi.mock('../../services/api', () => ({ businessApi: { task } }));
const signature = vi.hoisted(() => vi.fn());
vi.mock('../signing/useTaskSignature', () => ({ useTaskSignature: signature }));
vi.mock('../process/ProcessVarsDisclosure', () => ({
  default: ({ variables, loading }: { variables: unknown; loading: boolean }) => (
    <div>{loading ? 'gegevens laden' : `gegevens: ${JSON.stringify(variables)}`}</div>
  ),
}));
vi.mock('../rip-documents/TaskCompletion', () => ({
  default: (p: { onCompleted: () => void; onError: () => void }) => (
    <>
      <button onClick={p.onCompleted}>formulier-klaar</button>
      <button onClick={p.onError}>formulier-fout</button>
    </>
  ),
}));
vi.mock('../signing/SigningPanel', () => ({
  default: (p: { onCompleted: () => void; onDeclined: () => void }) => (
    <>
      <button onClick={p.onCompleted}>ondertekend</button>
      <button onClick={p.onDeclined}>geweigerd</button>
    </>
  ),
}));

import TaskWorkPanel from './TaskWorkPanel';

const onDone = vi.fn();
const onClaimed = vi.fn();
const toon = (over: Partial<Task> = {}) => {
  const t = { id: 't1', name: 'Taak A', created: '2026-01-01T09:00:00Z', ...over } as Task;
  render(<TaskWorkPanel task={t} onDone={onDone} onClaimed={onClaimed} />);
  return t;
};
const klik = (name: string) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  task.variables.mockResolvedValue({ success: true, data: { a: 1 } });
  signature.mockReturnValue({ loading: false, spec: { required: false } });
});

it('shows the process data before the task is claimed', async () => {
  toon();
  expect(screen.getByText('gegevens laden')).toBeInTheDocument();
  expect(await screen.findByText('gegevens: {"a":1}')).toBeInTheDocument();
  expect(screen.queryByText('formulier-klaar')).not.toBeInTheDocument();
});

it.each([
  ['refused', () => Promise.resolve({ success: false })],
  ['failed', () => Promise.reject(new Error('net'))],
])('stops loading when the process data is %s', async (_hoe, antwoord) => {
  task.variables.mockImplementation(antwoord);
  toon();
  expect(await screen.findByText('gegevens: null')).toBeInTheDocument();
});

it('a refused claim says so, keeps the form away and can be tried again', async () => {
  // The API client throws on a refusal; it does not answer with success: false.
  task.claim.mockRejectedValue(new Error('403'));
  toon();
  await klik('Taak claimen');
  expect(await screen.findByText('Claimen mislukt.')).toBeInTheDocument();
  expect(onClaimed).not.toHaveBeenCalled();
  expect(screen.queryByText('formulier-klaar')).not.toBeInTheDocument();

  task.claim.mockResolvedValue({ success: true });
  await klik('Taak claimen');
  await waitFor(() => expect(onClaimed).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('Claimen mislukt.')).not.toBeInTheDocument();
  expect(screen.getByText('formulier-klaar')).toBeInTheDocument();
});

it('a form that could not be saved says so and stays; a saved one ends the task', async () => {
  const t = toon({ assignee: 'ik' });
  await klik('formulier-fout');
  expect(screen.getByText('Opslaan mislukt.')).toBeInTheDocument();
  expect(onDone).not.toHaveBeenCalled();
  await klik('formulier-klaar');
  expect(onDone).toHaveBeenCalledWith(t);
});

it('a signature task shows the signing panel instead of the form; declining ends it too', async () => {
  signature.mockReturnValue({ loading: false, spec: { required: true } });
  const t = toon({ assignee: 'ik' });
  expect(screen.queryByText('formulier-klaar')).not.toBeInTheDocument();
  await klik('ondertekend');
  await klik('geweigerd');
  expect(onDone.mock.calls).toEqual([[t], [t]]);
});

it('marks a deadline the engine holds only when it has passed', () => {
  toon({ due: '2020-01-01T09:00:00Z' });
  toon({ due: '2999-01-01T09:00:00Z' });
  const [voorbij, straks] = screen.getAllByText('Deadline').map((dt) => dt.nextSibling);
  expect(voorbij).toHaveClass('v2-taken-overdue');
  expect(straks).not.toHaveClass('v2-taken-overdue');
});

it('whoever manages the task gets its form without claiming it', async () => {
  const t = { id: 't1', name: 'Taak A', created: '2026-01-01T09:00:00Z' } as Task;
  render(<TaskWorkPanel task={t} onDone={onDone} onClaimed={onClaimed} zonderClaim />);
  expect(screen.queryByRole('button', { name: 'Taak claimen' })).not.toBeInTheDocument();
  await klik('formulier-klaar');
  expect(onDone).toHaveBeenCalledWith(t);
  expect(task.claim).not.toHaveBeenCalled();
});
