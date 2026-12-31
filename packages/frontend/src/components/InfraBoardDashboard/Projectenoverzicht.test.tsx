// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLAN_V1 } from '@ronl/shared';
import type { Weergave } from '../../pages/infra-board/board-plek';
import { getMockPortfolio } from '../../pages/infra-board/infra-board.data';

vi.mock('../../services/keycloak', () => ({
  default: { tokenParsed: { sub: 'sub-me', realm_access: { roles: ['rip-projectleider'] } } },
}));
vi.mock('../../services/api', () => ({ businessApi: {} }));
const api = vi.hoisted(() => ({
  useRipOpenTasks: vi.fn(),
  usePhaseModels: vi.fn(),
  usePlanning: vi.fn(),
  useRipActiveAcrossPhases: vi.fn(),
  useRipCompletedAcrossPhases: vi.fn(),
}));
vi.mock('../../services/infra.api', () => api);

import Projectenoverzicht from './Projectenoverzicht';

const state = (data: unknown, over = {}) => ({
  data,
  loading: false,
  error: false,
  reload: vi.fn(),
  ...over,
});
const rij = (nr: string, phaseCode: string, startTime: string, over = {}) => ({
  id: `pi-${nr}`,
  businessKey: `bk-${nr}`,
  startTime,
  projectNumber: nr,
  projectName: `Project ${nr}`,
  edocsWorkspaceId: '',
  leadRole: '',
  phaseCode,
  ...over,
});
const taak = (id: string, nr: string) => ({
  id,
  name: id,
  assignee: null,
  created: '2026-06-12T09:00:00Z',
  processInstanceId: `pi-${nr}`,
  taskDefinitionKey: 'A',
});
const model = (phaseCode: string) => ({
  phaseCode,
  lanes: [{ key: 'pl', label: 'Projectleider', candidateGroups: [] }],
  nodes: [{ id: 'A', bpmnId: 'A', kind: 'task', col: 0, row: 0, label: 'A' }],
  edges: [],
});
const voorbeelden = getMockPortfolio();
const onOpen = vi.fn();

function Pagina({ begin = 'tabel' }: { begin?: Weergave }) {
  const [weergave, setWeergave] = useState<Weergave>(begin);
  return <Projectenoverzicht weergave={weergave} onWeergave={setWeergave} onOpen={onOpen} />;
}
const klik = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const zoek = (tekst: string) => userEvent.type(screen.getByLabelText('Zoeken'), tekst);
const tabelRij = (nr: string) =>
  within(screen.getByRole('button', { name: `${nr} Project ${nr}` }).closest('tr')!);
const nummers = () =>
  [...document.querySelectorAll('tbody tr .ib-link .ib-num, .ib-plan-row .ib-num')].map(
    (e) => e.textContent
  );

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-15T10:00:00Z'), toFake: ['Date'] });
  api.useRipActiveAcrossPhases.mockReturnValue(
    state([rij('L1', 'R2.2', '2026-06-12T09:00:00Z'), rij('L2', 'R2.1', '2026-01-05T09:00:00Z')])
  );
  api.useRipCompletedAcrossPhases.mockReturnValue(
    state([
      rij('L3', 'R6.1', '2026-03-02T09:00:00Z', { endTime: '2026-05-04T09:00:00Z' }),
      rij('L1', 'R2.1', '2026-05-01T09:00:00Z', { id: 'pi-oud', endTime: '2026-06-11T09:00:00Z' }),
    ])
  );
  api.usePlanning.mockReturnValue(
    state({
      projecten: [
        {
          sleutel: 'bk-L1',
          projectleider: { id: 'sub-me', naam: 'Test Persoon' },
          projectondersteuner: null,
          plan: { version: 1, ...PLAN_V1 },
        },
      ],
      planZonderKopie: { version: 1, ...PLAN_V1 },
      eigenDeadlines: {},
    })
  );
  api.usePhaseModels.mockImplementation((codes: string[]) =>
    state(new Map(codes.map((c) => [c, model(c)])))
  );
  api.useRipOpenTasks.mockReturnValue(
    state([taak('t1', 'L1'), taak('t2', 'L2'), taak('t3', 'L2')])
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Tabel', () => {
  it('shows live projects and examples, late first, each example marked', () => {
    render(<Pagina />);
    expect(nummers()).toHaveLength(3 + voorbeelden.length);
    expect(nummers()[0]).toBe('L2');
    expect(screen.getAllByText('voorbeeld')).toHaveLength(voorbeelden.length);
    expect(api.usePhaseModels).toHaveBeenLastCalledWith(['R2.1', 'R2.2']);

    const l1 = tabelRij('L1');
    expect(l1.getByText(/^2\.2 /)).toBeInTheDocument();
    expect(l1.getByRole('img', { name: '1 van 12 deelfasen afgerond' })).toBeInTheDocument();
    expect(l1.getByText('Test Persoon')).toBeInTheDocument();
    expect(l1.getByText(/^± /)).toBeInTheDocument();
    const l2 = tabelRij('L2');
    expect(l2.getByText('Niet ingevuld')).toBeInTheDocument();
    expect(l2.getByText('2 te laat')).toBeInTheDocument();
    expect(l2.getByText('Te laat')).toBeInTheDocument();
    const l3 = tabelRij('L3');
    expect(l3.getByText('RIP afgerond')).toBeInTheDocument();
    expect(l3.getByText('mei 2026')).toBeInTheDocument();
  });

  it('sorts by every column, both ways', async () => {
    render(<Pagina />);
    await zoek('Project L');
    const volgorde: Record<string, string[]> = {
      Project: ['L1', 'L2', 'L3'],
      'Huidige fase': ['L2', 'L1', 'L3'],
      Projectleider: ['L1', 'L2', 'L3'],
      'Open acties': ['L3', 'L1', 'L2'],
      'Eerste deadline': ['L2', 'L1', 'L3'],
      'Project gereed': ['L3', 'L1', 'L2'],
    };
    for (const [kop, nrs] of Object.entries(volgorde)) {
      await klik(kop);
      expect(nummers(), kop).toEqual(nrs);
    }
    await klik('Project gereed');
    expect(nummers()).toEqual(['L2', 'L1', 'L3']);
  });

  it('opens a project where it is', async () => {
    render(<Pagina />);
    await klik('L1 Project L1');
    expect(onOpen).toHaveBeenCalledWith({ nr: 'L1', instanceId: 'pi-L1' }, undefined);
  });
});

describe('filters', () => {
  it('keeps them when the view changes, and clears them on request', async () => {
    render(<Pagina />);
    await klik('Mijn projecten (1)');
    expect(nummers()).toEqual(['L1']);
    await klik('Planning');
    expect(nummers()).toEqual(['L1']);
    await userEvent.selectOptions(screen.getByLabelText('Fase'), 'R5');
    expect(screen.getByText(/Geen projecten binnen dit filter/)).toBeInTheDocument();
    await klik('Filters wissen');
    expect(nummers()).toHaveLength(3 + voorbeelden.length);
  });

  it('finds by phase, main phase, name and project leader', async () => {
    render(<Pagina />);
    const vanFase = (f: string) => voorbeelden.filter((v) => v.ripPhaseCode.startsWith(f)).length;
    await userEvent.selectOptions(screen.getByLabelText('Fase'), 'R2.2');
    expect(nummers()).toHaveLength(1 + vanFase('R2.2'));
    await userEvent.selectOptions(screen.getByLabelText('Fase'), 'R2');
    expect(nummers()).toHaveLength(2 + vanFase('R2'));
    await zoek('test pers');
    expect(nummers()).toEqual(['L1']);
  });

  it('counts the late ones, examples included', async () => {
    render(<Pagina />);
    const n = voorbeelden.filter((v) => v.health === 'rood' && v.ripPhaseState === 'wip').length;
    await klik(`Te laat (${n + 1})`);
    expect(nummers()).toHaveLength(n + 1);
  });
});

describe('Planning', () => {
  const segment = (nr: string, code: string) =>
    [
      ...screen
        .getByRole('button', { name: `${nr} Project ${nr}` })
        .closest('.ib-plan-row')!
        .querySelectorAll<HTMLElement>('.seg'),
    ].find((s) => s.title.startsWith(code))!;

  it('draws finished, current and expected sub-phases, and calls the last an expectation', () => {
    render(<Pagina begin="planning" />);
    expect(segment('L1', 'R2.1')).toHaveClass('done');
    expect(segment('L1', 'R2.1').title).not.toContain('Verwacht');
    expect(segment('L1', 'R2.2')).toHaveClass('current');
    expect(segment('L1', 'R2.3')).toHaveClass('planned');
    expect(segment('L1', 'R2.3').title).toContain('Verwacht: ');
    expect(segment('L2', 'R2.1')).toHaveClass('current', 'late');
    expect(segment('L2', 'R2.1').title).toContain('Had klaar moeten zijn op');
    expect(segment('L2', 'R2.1').querySelector('.over')).not.toBeNull();
    expect(segment('L1', 'R2.2').parentElement).toHaveTextContent(/Nu in R2\.2 .*verwacht gereed/);
    expect(screen.getAllByText('voorbeeld')).toHaveLength(voorbeelden.length);
  });

  it('opens the project at the sub-phase that is clicked', () => {
    render(<Pagina begin="planning" />);
    fireEvent.click(segment('L1', 'R2.1'));
    expect(onOpen).toHaveBeenLastCalledWith({ nr: 'L1', instanceId: 'pi-L1' }, 'R2.1');
    fireEvent.click(segment('L1', 'R2.2'));
    expect(onOpen).toHaveBeenLastCalledWith({ nr: 'L1', instanceId: 'pi-L1' }, undefined);
  });

  it('has the project name as its only tab stop; a segment is for the mouse', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Pagina begin="planning" />);
    const rijen = [...document.querySelectorAll('.ib-plan-row')];
    screen.getByRole('region', { name: /Planning per project/ }).focus();
    for (const r of rijen.slice(0, 3)) {
      await user.tab();
      expect(r.querySelector('.nm .ib-link')).toHaveFocus();
      // What the segments show is in the text next to it.
      expect(r.querySelector('.tr .ib-sr')).toHaveTextContent(/gestart .+(gereed|afgerond) /);
    }
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);
    for (const seg of document.querySelectorAll('.seg')) {
      expect(seg).toHaveAttribute('tabindex', '-1');
      expect(seg).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('opens at today, moves, zooms and returns', async () => {
    render(<Pagina begin="planning" />);
    const vak = screen.getByRole('region', { name: /^Planning per project/ });
    const begin = vak.scrollLeft;
    expect(begin).toBeGreaterThan(0);
    await klik('Later');
    expect(vak.scrollLeft).toBeGreaterThan(begin);
    await klik('Eerder');
    await klik('Eerder');
    expect(vak.scrollLeft).toBeLessThan(begin);
    await klik('Vandaag');
    expect(vak.scrollLeft).toBe(begin);
    const breed = () => parseFloat(document.querySelector<HTMLElement>('.ib-plan-in')!.style.width);
    const w24 = breed();
    await klik('12 maanden');
    expect(breed()).toBeGreaterThan(w24);
    expect(screen.getAllByText('jan').length).toBeGreaterThan(0);
    await klik('5 jaar');
    expect(breed()).toBeLessThan(w24);
    expect(screen.queryByText('jan')).not.toBeInTheDocument();
  });

  it('has no narrow name column on a wide screen, and one on a phone', () => {
    render(<Pagina begin="planning" />);
    const vak = screen.getByRole('region', { name: /^Planning per project/ });
    const naam = () =>
      document.querySelector<HTMLElement>('.ib-plan-in')!.style.getPropertyValue('--name');
    expect(naam()).toBe('268px');
    Object.defineProperty(vak, 'clientWidth', { value: 360 });
    fireEvent(window, new Event('resize'));
    expect(naam()).toBe('150px');
  });
});

describe('while loading, or when something could not be read', () => {
  it('shows no projects or counts yet', () => {
    api.useRipOpenTasks.mockReturnValue(state(null, { loading: true }));
    render(<Pagina />);
    expect(screen.getByText('Projecten laden…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alle' })).toBeInTheDocument();
  });

  it('says so when the projects are missing, and shows the examples', () => {
    api.useRipActiveAcrossPhases.mockReturnValue(state(null, { error: true }));
    render(<Pagina />);
    expect(screen.getByRole('alert')).toHaveTextContent('Je ziet alleen voorbeelden');
    expect(nummers()).toHaveLength(voorbeelden.length);
  });

  it('claims nothing about deadlines and status without the planning or the tasks', async () => {
    api.usePlanning.mockReturnValue(state(null, { error: true }));
    api.useRipOpenTasks.mockReturnValue(state(null, { error: true }));
    render(<Pagina />);
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(tabelRij('L1').getAllByText('–')).toHaveLength(4);
    await klik('Planning');
    expect(screen.getAllByText('Planning niet bekend')).toHaveLength(3);
  });
});
