// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import InfraSectionRouter from './InfraSectionRouter';
import { BEHEER_ONDERDELEN } from '../../pages/infra-board/board.config';
import type { BoardPlek } from '../../pages/infra-board/board-plek';
import { getMockUpdates } from '../../pages/infra-board/infra-board.data';
import { INFRA_PROCESS_KEYS } from '../../services/infra.api';

vi.mock('./MijnTaken', () => ({ default: () => <div>mijn-taken</div> }));
const mockBeheer = vi.hoisted(() => vi.fn());
vi.mock('./Beheer', () => ({
  default: (props: never) => {
    mockBeheer(props);
    return <div>beheer-start</div>;
  },
}));
vi.mock('./LogboekPagina', () => ({ default: () => <div>logboek</div> }));
vi.mock('./Projectteams', () => ({ default: () => <div>projectteams</div> }));
vi.mock('./Standaardplanning', () => ({ default: () => <div>standaardplanning</div> }));
vi.mock('./Projectenoverzicht', () => ({ default: () => <div>projectenoverzicht</div> }));

const mockMijnProjecten = vi.hoisted(() => vi.fn());
vi.mock('./MijnProjecten', () => ({
  default: (props: never) => {
    mockMijnProjecten(props);
    return <div>mijn-projecten</div>;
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

const toon = (plek: BoardPlek, onGa = vi.fn()) => {
  render(<InfraSectionRouter plek={plek} onGa={onGa} user={null} tenantConfig={null} />);
  return onGa;
};

describe('InfraSectionRouter', () => {
  it('shows one surface per tab', () => {
    toon({ tab: 'taken' });
    expect(screen.getByText('mijn-taken')).toBeInTheDocument();
    cleanup();
    toon({ tab: 'overzicht' });
    expect(screen.getByText('projectenoverzicht')).toBeInTheDocument();
  });

  it('Mijn projecten gets the chosen project and sub-phase, and can change them', () => {
    const onGa = toon({ tab: 'project', project: { nr: '123' }, fase: 'R2.3' });
    expect(screen.getByText('mijn-projecten')).toBeInTheDocument();
    const props = mockMijnProjecten.mock.lastCall![0];
    expect(props).toMatchObject({ project: { nr: '123' }, fase: 'R2.3' });
    const plek = { tab: 'project', project: { nr: '123' }, fase: 'R2.4' };
    props.onGa(plek);
    expect(onGa).toHaveBeenCalledWith(plek);
  });

  it('Beheer starts on its start page, with the task it was opened for', () => {
    const onGa = toon({ tab: 'beheer', taak: 't1' });
    expect(screen.getByText('beheer-start')).toBeInTheDocument();
    expect(mockBeheer).toHaveBeenCalledWith({ taak: 't1', onGa });
  });

  it('every section shows something of its own', () => {
    for (const o of BEHEER_ONDERDELEN) {
      toon({ tab: 'beheer', onderdeel: o.id });
      expect(document.body).not.toHaveTextContent(/^Terug naar Beheer$/);
      if (o.id !== 'profiel') expect(screen.queryByText('profiel')).not.toBeInTheDocument();
      cleanup();
    }
  });

  it.each([
    ['profiel', 'profiel'],
    ['rollen', 'rollen'],
    ['faseladder', 'faseladder'],
    ['logboek', 'logboek'],
    ['projectteams', 'projectteams'],
    ['standaardplanning', 'standaardplanning'],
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
