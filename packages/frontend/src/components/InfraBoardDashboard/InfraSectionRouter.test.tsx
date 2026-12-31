// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import InfraSectionRouter from './InfraSectionRouter';
import { BEHEER_ONDERDELEN } from '../../pages/infra-board/board.config';
import type { BoardPlek } from '../../pages/infra-board/board-plek';
import { getMockUpdates } from '../../pages/infra-board/infra-board.data';
import { INFRA_PROCESS_KEYS } from '../../services/infra.api';

vi.mock('./MijnDag', () => ({ default: () => <div>mijn-dag</div> }));
vi.mock('./Portfolio', () => ({ default: () => <div>portfolio</div> }));

const mockProjectDetail = vi.hoisted(() => vi.fn());
vi.mock('./ProjectDetail', () => ({
  default: (props: never) => {
    mockProjectDetail(props);
    return <div>project-detail</div>;
  },
}));

vi.mock('./ZaakmapSjabloonPagina', () => ({ default: () => <div>zaakmap-sjabloon</div> }));
vi.mock('./FaseladderOverview', () => ({ default: () => <div>faseladder</div> }));

const mockPhaseDetail = vi.hoisted(() => vi.fn());
vi.mock('./PhaseDetail', () => ({
  default: (props: never) => {
    mockPhaseDetail(props);
    return <div>phase-detail</div>;
  },
}));

const mockArchiefSection = vi.hoisted(() => vi.fn());
vi.mock('../CaseworkerDashboard/ArchiefSection', () => ({
  default: (props: never) => {
    mockArchiefSection(props);
    return <div>archief</div>;
  },
}));

vi.mock('../CaseworkerDashboard/ProfielSection', () => ({ default: () => <div>profiel</div> }));
vi.mock('../CaseworkerDashboard/RollenSection', () => ({ default: () => <div>rollen</div> }));
vi.mock('../CaseworkerDashboard/IouGebruiksscenarioSection', () => ({
  default: () => <div>iou-gebruiksscenario</div>,
}));
vi.mock('../CaseworkerDashboard/IouFeedbackSection', () => ({
  default: () => <div>iou-feedback</div>,
}));

const mockIouZakenSection = vi.hoisted(() => vi.fn());
vi.mock('../CaseworkerDashboard/IouZakenSection', () => ({
  default: (props: never) => {
    mockIouZakenSection(props);
    return <div>iou-zaken</div>;
  },
}));

vi.mock('../CaseworkerDashboard/GereedschapSection', () => ({
  default: () => <div>gereedschap</div>,
}));

vi.mock('./ProjectKiezer', () => ({ default: () => <div>project-kiezer</div> }));

const toon = (plek: BoardPlek, onGa = vi.fn()) => {
  render(<InfraSectionRouter plek={plek} onGa={onGa} user={null} tenantConfig={null} />);
  return onGa;
};

describe('InfraSectionRouter', () => {
  it('shows one surface per tab', () => {
    toon({ tab: 'taken' });
    expect(screen.getByText('mijn-dag')).toBeInTheDocument();
    cleanup();
    toon({ tab: 'overzicht' });
    expect(screen.getByText('portfolio')).toBeInTheDocument();
  });

  it('Mijn projecten asks for a project first, then shows it on the chosen sub-phase', () => {
    toon({ tab: 'project' });
    expect(screen.getByText('project-kiezer')).toBeInTheDocument();
    expect(screen.queryByText('project-detail')).not.toBeInTheDocument();
    cleanup();

    const onGa = toon({ tab: 'project', project: { nr: '123' }, fase: 'R2.3' });
    expect(screen.getByText('project-detail')).toBeInTheDocument();
    const props = mockProjectDetail.mock.lastCall![0];
    expect(props).toMatchObject({ projectRef: { nr: '123' }, phase: 'R2.3' });
    props.onPhase('R2.4');
    expect(onGa).toHaveBeenCalledWith({ tab: 'project', project: { nr: '123' }, fase: 'R2.4' });
  });

  it('Beheer starts on the list of its sections, and each of them opens', async () => {
    const onGa = toon({ tab: 'beheer' });
    for (const o of BEHEER_ONDERDELEN) {
      await userEvent.click(screen.getByRole('button', { name: o.label }));
      expect(onGa).toHaveBeenLastCalledWith({ tab: 'beheer', onderdeel: o.id });
    }
  });

  it.each([
    ['profiel', 'profiel'],
    ['rollen', 'rollen'],
    ['faseladder', 'faseladder'],
    ['zaakmap-sjabloon', 'zaakmap-sjabloon'],
    ['iou-gebruiksscenario', 'iou-gebruiksscenario'],
    ['iou-feedback', 'iou-feedback'],
    ['gereedschap-overzicht', 'gereedschap'],
  ])('section "%s" shows its component, with a way back', async (onderdeel, text) => {
    const onGa = toon({ tab: 'beheer', onderdeel });
    expect(screen.getByText(text)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Terug naar Beheer' }));
    expect(onGa).toHaveBeenCalledWith({ tab: 'beheer', onderdeel: undefined });
  });

  it('project-updates shows the updates', () => {
    toon({ tab: 'beheer', onderdeel: 'project-updates' });
    expect(screen.getByText('Project-updates')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(getMockUpdates()[0].tekst))).toBeInTheDocument();
  });

  it('a fase-* section renders PhaseDetail with the matching phase code', () => {
    toon({ tab: 'beheer', onderdeel: 'fase-r2-1' });
    expect(screen.getByText('phase-detail')).toBeInTheDocument();
    expect(mockPhaseDetail).toHaveBeenCalledWith(expect.objectContaining({ phaseCode: 'R2.1' }));
  });

  it('archief passes the infra-board board id and allowed process keys', () => {
    toon({ tab: 'beheer', onderdeel: 'archief' });
    expect(mockArchiefSection).toHaveBeenCalledWith(
      expect.objectContaining({ boardId: 'infra-board', allowProcessKeys: INFRA_PROCESS_KEYS })
    );
  });

  it.each([
    ['iou-actieve-zaken', 'opened'],
    ['iou-archief', 'closed'],
  ])('%s passes the state %s to IouZakenSection', (onderdeel, state) => {
    toon({ tab: 'beheer', onderdeel });
    expect(mockIouZakenSection).toHaveBeenLastCalledWith(expect.objectContaining({ state }));
  });
});
