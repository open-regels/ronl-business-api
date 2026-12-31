// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProjectKiezer from './ProjectKiezer';
import { getMockPortfolio } from '../../pages/infra-board/infra-board.data';

const mockActive = vi.hoisted(() => vi.fn());
vi.mock('../../services/infra.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/infra.api')>()),
  useRipActiveAcrossPhases: mockActive,
  useRipCompletedAcrossPhases: () => ({ data: null }),
}));

const live = {
  id: 'pi-1',
  businessKey: 'bk-1',
  startTime: '2026-01-01T00:00:00Z',
  projectNumber: '99999',
  projectName: 'Live project',
  leadRole: 'projectleider',
  phaseCode: 'R2.1',
};
beforeEach(() => mockActive.mockReturnValue({ data: [live] }));

it('offers the live projects and, apart from them, the examples', async () => {
  const onKies = vi.fn();
  render(<ProjectKiezer onKies={onKies} />);
  const kiezer = screen.getByRole('combobox', { name: 'Project' });
  expect(kiezer).toHaveDisplayValue('Kies een project');

  await userEvent.selectOptions(kiezer, '99999 Live project');
  expect(onKies).toHaveBeenLastCalledWith({ nr: '99999', instanceId: 'pi-1' });
  const voorbeeld = getMockPortfolio()[0];
  await userEvent.selectOptions(kiezer, `${voorbeeld.nr} ${voorbeeld.naam}`);
  expect(onKies).toHaveBeenLastCalledWith({ nr: voorbeeld.nr });
});

it('shows the number of a linked project the lists do not have', () => {
  mockActive.mockReturnValue({ data: null });
  render(<ProjectKiezer project={{ nr: '99999', instanceId: 'pi-1' }} onKies={vi.fn()} />);
  expect(screen.getByRole('combobox', { name: 'Project' })).toHaveDisplayValue('99999');
});
