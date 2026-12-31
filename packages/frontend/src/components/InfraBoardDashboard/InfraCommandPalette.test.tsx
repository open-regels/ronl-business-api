// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import InfraCommandPalette from './InfraCommandPalette';
import { BEHEER_ONDERDELEN, BOARD_TABS } from '../../pages/infra-board/board.config';
import { getMockPortfolio } from '../../pages/infra-board/infra-board.data';

const mockUseOpenTasks = vi.hoisted(() => vi.fn());
const mockUseRipActiveAcrossPhases = vi.hoisted(() => vi.fn());
const mockUseRipCompletedAcrossPhases = vi.hoisted(() => vi.fn());
vi.mock('../../services/infra.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/infra.api')>();
  return {
    ...actual,
    useOpenTasks: mockUseOpenTasks,
    useRipActiveAcrossPhases: mockUseRipActiveAcrossPhases,
    // The real hook throws outside RipActiveAcrossPhasesProvider.
    useRipCompletedAcrossPhases: mockUseRipCompletedAcrossPhases,
  };
});

const idle = (data: unknown = null) => ({ data, loading: false, error: false, reload: vi.fn() });

beforeEach(() => {
  mockUseOpenTasks.mockReturnValue(idle());
  mockUseRipActiveAcrossPhases.mockReturnValue(idle());
  mockUseRipCompletedAcrossPhases.mockReturnValue(idle());
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('InfraCommandPalette', () => {
  it('lists the tabs, the sections of Beheer and every example project', () => {
    render(<InfraCommandPalette onClose={vi.fn()} onGa={vi.fn()} />);

    for (const t of BOARD_TABS) expect(screen.getByText(t.label)).toBeInTheDocument();
    for (const o of BEHEER_ONDERDELEN)
      expect(screen.getByText(`Beheer · ${o.label}`)).toBeInTheDocument();
    const first = getMockPortfolio()[0];
    expect(screen.getByText(`${first.nr} · ${first.naam}`)).toBeInTheDocument();
  });

  it('includes live RIP Fase 1 instances tagged "live"', () => {
    mockUseRipActiveAcrossPhases.mockReturnValue({
      data: [
        {
          id: 'i1',
          startTime: '2026-01-01T00:00:00Z',
          projectNumber: '99999',
          projectName: 'Live project',
          phaseCode: 'R2.1',
          edocsWorkspaceId: 'w1',
          leadRole: 'projectleider',
        },
      ],
      loading: false,
      error: false,
      reload: vi.fn(),
    });

    const { container } = render(<InfraCommandPalette onClose={vi.fn()} onGa={vi.fn()} />);

    const liveItem = screen.getByText('99999 · Live project').closest('li')!;
    expect(container.contains(liveItem)).toBe(true);
    expect(liveItem).toHaveTextContent('live');
  });

  it('finds a live project waiting between phases and opens it on its instance (#382)', async () => {
    mockUseRipCompletedAcrossPhases.mockReturnValue(
      idle([
        {
          id: 'done-1',
          businessKey: 'bk-1',
          startTime: '2026-03-01T00:00:00Z',
          endTime: '2026-06-01T00:00:00Z',
          projectNumber: '88888',
          projectName: 'Wachtend project',
          leadRole: 'projectleider',
          phaseCode: 'R2.1',
        },
      ])
    );
    const onGa = vi.fn();
    const user = userEvent.setup();
    render(<InfraCommandPalette onClose={vi.fn()} onGa={onGa} />);

    await user.type(screen.getByPlaceholderText('Zoek project of taak'), 'wachtend');
    const item = screen.getByText('88888 · Wachtend project').closest('li')!;
    expect(item).toHaveTextContent('live');
    await user.click(item);

    expect(onGa).toHaveBeenCalledWith({
      tab: 'project',
      project: { nr: '88888', instanceId: 'done-1' },
    });
  });

  it('labels a nameless R2.1 instance by its state instead of blanks', () => {
    mockUseRipActiveAcrossPhases.mockReturnValue({
      data: [
        {
          id: 'abcdefgh-1234',
          startTime: '2026-09-14T11:30:00Z',
          projectNumber: '',
          projectName: '',
          edocsWorkspaceId: '',
          leadRole: '',
          phaseCode: 'R2.1',
        },
      ],
      loading: false,
      error: false,
      reload: vi.fn(),
    });

    render(<InfraCommandPalette onClose={vi.fn()} onGa={vi.fn()} />);

    expect(screen.getByText('abcdefgh · Nieuw R2.1-project · intake open')).toBeInTheDocument();
  });

  it('typing filters the list, showing "Niets gevonden" when nothing matches', async () => {
    const user = userEvent.setup();
    render(<InfraCommandPalette onClose={vi.fn()} onGa={vi.fn()} />);

    await user.type(screen.getByPlaceholderText('Zoek project of taak'), 'zzz-nonexistent');

    expect(screen.getByText(/Niets gevonden voor/)).toBeInTheDocument();
  });

  it('selecting a view calls onSelectView and closes the palette', async () => {
    const onGa = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<InfraCommandPalette onClose={onClose} onGa={onGa} />);

    await user.click(screen.getByText('Projectenoverzicht'));

    expect(onGa).toHaveBeenCalledWith({ tab: 'overzicht' });
    expect(onClose).toHaveBeenCalled();
  });

  it('selecting a mock project calls onSelectProject with its ref and closes the palette', async () => {
    const onGa = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<InfraCommandPalette onClose={onClose} onGa={onGa} />);

    const first = getMockPortfolio()[0];
    await user.click(screen.getByText(`${first.nr} · ${first.naam}`));

    expect(onGa).toHaveBeenCalledWith({ tab: 'project', project: { nr: first.nr } });
    expect(onClose).toHaveBeenCalled();
  });

  it('Escape closes the palette', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<InfraCommandPalette onClose={onClose} onGa={vi.fn()} />);

    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalled();
  });

  it('ArrowDown and Enter select an item (the third, Projectenoverzicht)', async () => {
    const onGa = vi.fn();
    const user = userEvent.setup();
    render(<InfraCommandPalette onClose={vi.fn()} onGa={onGa} />);

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(onGa).toHaveBeenCalledWith({ tab: 'overzicht' });
  });
});

it('opens the case folder template as a section of its own', async () => {
  const onGa = vi.fn();
  const onClose = vi.fn();
  render(<InfraCommandPalette onClose={onClose} onGa={onGa} />);
  await userEvent.click(screen.getByText('Beheer · Zaakmap-sjabloon'));
  expect(onGa).toHaveBeenCalledWith({ tab: 'beheer', onderdeel: 'zaakmap-sjabloon' });
  expect(onClose).toHaveBeenCalled();
});

it('finds an open task and opens its project', async () => {
  mockUseRipActiveAcrossPhases.mockReturnValue(
    idle([
      {
        id: 'i1',
        businessKey: 'bk-1',
        startTime: '2026-01-01T00:00:00Z',
        projectNumber: '99999',
        projectName: 'Live project',
        leadRole: 'projectleider',
        phaseCode: 'R2.1',
      },
    ])
  );
  mockUseOpenTasks.mockReturnValue(
    idle([
      { id: 't1', name: 'Toetsen bestek', processInstanceId: 'i1' },
      { id: 't2', name: 'Toetsen van iets anders', processInstanceId: 'geen-rip' },
    ])
  );
  const onGa = vi.fn();
  render(<InfraCommandPalette onClose={vi.fn()} onGa={onGa} />);
  await userEvent.type(screen.getByRole('textbox', { name: 'Zoek project of taak' }), 'toetsen');
  expect(screen.queryByText('Toetsen van iets anders')).not.toBeInTheDocument();
  await userEvent.click(screen.getByText('Toetsen bestek'));
  expect(onGa).toHaveBeenCalledWith({
    tab: 'project',
    project: { nr: '99999', instanceId: 'i1' },
  });
});
