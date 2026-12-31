// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router';
import InfraBoardDashboard from './InfraBoardDashboard';
import type { BoardPlek } from './infra-board/board-plek';

const mockKeycloak = vi.hoisted(() => ({ authenticated: false, logout: vi.fn() }));
const mockGetUser = vi.hoisted(() => vi.fn());
vi.mock('../services/keycloak', () => ({ default: mockKeycloak, getUser: mockGetUser }));

const mockTenant = vi.hoisted(() => ({
  initializeTenantTheme: vi.fn().mockResolvedValue(true),
  loadTenantConfigs: vi.fn().mockResolvedValue({}),
  getTenantConfig: vi.fn().mockReturnValue(null),
  getDefaultTenantConfig: vi.fn().mockReturnValue(null),
}));
vi.mock('../services/tenant', () => mockTenant);

/** Shows the place it is given; a click on it makes unsaved changes. */
vi.mock('../components/InfraBoardDashboard/InfraSectionRouter', () => ({
  default: (props: { plek: BoardPlek; onUnsavedChange: (unsaved: boolean) => void }) => (
    <div data-testid="section-router" onClick={() => props.onUnsavedChange(true)}>
      {JSON.stringify(props.plek)}
    </div>
  ),
}));
vi.mock('../components/InfraBoardDashboard/InfraCommandPalette', () => ({
  default: (props: { onGa: (plek: BoardPlek) => void }) => (
    <div data-testid="palette">
      <button onClick={() => props.onGa({ tab: 'beheer', onderdeel: 'zaakmap-sjabloon' })}>
        naar zaakmap
      </button>
      <button onClick={() => props.onGa({ tab: 'project', project: { nr: '1' } })}>
        naar project
      </button>
    </div>
  ),
}));
vi.mock('../components/InfraBoardDashboard/InfraDock', () => ({
  default: () => <div data-testid="dock">dock</div>,
}));
vi.mock('../components/SessionExpiryWarning', () => ({ default: () => null }));
vi.mock('./ChangelogPanel', () => ({
  default: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div>changelog-open</div> : null),
}));

const mockReload = vi.hoisted(() => vi.fn());
vi.mock('../services/infra.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/infra.api')>();
  const idle = { data: null, loading: false, error: false, reload: mockReload };
  return { ...actual, useRipActiveAcrossPhases: () => idle };
});

const BOARD = '/dashboard/infra-board';
const start = (search = '', roles: string[] | null = ['infra-projectteam'], extra = {}) => {
  mockKeycloak.authenticated = roles !== null;
  mockGetUser.mockReturnValue(roles && { sub: '1', name: 'Test User', roles, ...extra });
  window.history.replaceState(null, '', BOARD + search);
  render(
    <BrowserRouter>
      <InfraBoardDashboard />
    </BrowserRouter>
  );
  return userEvent.setup();
};
const plek = () => JSON.parse(screen.getByTestId('section-router').textContent!) as BoardPlek;
const tab = (name: string) => screen.getByRole('button', { name: new RegExp(`^\\d\\. ${name}$`) });
const terug = async () => {
  await act(async () => {
    window.history.back();
    // Not the popstate event: a refused step back stops it.
    await new Promise((r) => setTimeout(r, 50));
  });
};

beforeEach(() => {
  window.sessionStorage.clear();
  window.scrollTo = vi.fn();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('who gets in', () => {
  it('asks to sign in, and comes back to the linked screen', async () => {
    const user = start('?tab=beheer&onderdeel=faseladder', null);
    expect(screen.queryByRole('navigation', { name: 'Onderdelen' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Inloggen als medewerker' }));

    expect(window.sessionStorage.getItem('selected_idp')).toBe('medewerker');
    expect(window.sessionStorage.getItem('post_login_redirect')).toBe(
      `${BOARD}?tab=beheer&onderdeel=faseladder`
    );
    expect(window.location.pathname).toBe('/auth');
  });

  it('shows the no-access panel, without tabs or search, without the gate role', async () => {
    const user = start('', ['other-role']);
    expect(screen.getByRole('heading', { name: 'Geen toegang' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Onderdelen' })).not.toBeInTheDocument();
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.queryByTestId('palette')).not.toBeInTheDocument();
    // They can still sign out.
    expect(screen.getByRole('button', { name: /Test User/ })).toBeInTheDocument();
  });
});

describe('the tabs and the address', () => {
  it('has four tabs, opens on Mijn taken, and marks the open one', async () => {
    const user = start();
    const nav = screen.getByRole('navigation', { name: 'Onderdelen' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['1. Mijn taken', '2. Mijn projecten', '3. Projectenoverzicht', '4. Beheer']);
    expect(plek()).toEqual({ tab: 'taken' });
    expect(tab('Mijn taken')).toHaveAttribute('aria-current', 'page');

    await user.click(tab('Beheer'));
    expect(plek()).toEqual({ tab: 'beheer' });
    expect(tab('Beheer')).toHaveAttribute('aria-current', 'page');
    expect(tab('Mijn taken')).not.toHaveAttribute('aria-current');
  });

  it('opens a linked screen, and the back button returns to it', async () => {
    const user = start('?tab=project&p=24102&instantie=pi-1&fase=R2.3');
    const linked = plek();
    expect(linked).toEqual({
      tab: 'project',
      project: { nr: '24102', instanceId: 'pi-1' },
      fase: 'R2.3',
    });
    await user.click(tab('Projectenoverzicht'));
    expect(window.location.search).toBe('?tab=overzicht');
    await terug();
    expect(plek()).toEqual(linked);
  });

  it('reads the live projects again on a change of tab, not on the first render', async () => {
    const user = start();
    expect(mockReload).not.toHaveBeenCalled();
    await user.click(tab('Projectenoverzicht'));
    expect(mockReload).toHaveBeenCalledTimes(1);
    await user.click(tab('Projectenoverzicht'));
    expect(mockReload).toHaveBeenCalledTimes(1);
    await user.click(tab('Beheer'));
    expect(mockReload).toHaveBeenCalledTimes(2);
  });
});

describe('the header', () => {
  it('keeps the changelog and log out under the name', async () => {
    const user = start('', ['infra-projectteam', 'rip-projectleider'], { loa: 'substantieel' });
    const naam = screen.getByRole('button', { name: 'Test User Projectleider' });
    expect(naam).toHaveAttribute('aria-expanded', 'false');

    await user.click(naam);
    expect(screen.getByText('LOA substantieel')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Changelog' })).not.toBeInTheDocument();
    expect(naam).toHaveFocus();

    await user.click(naam);
    await user.click(document.body);
    expect(screen.queryByRole('button', { name: 'Changelog' })).not.toBeInTheDocument();

    await user.click(naam);
    await user.click(screen.getByRole('button', { name: 'Changelog' }));
    expect(screen.getByText('changelog-open')).toBeInTheDocument();

    await user.click(naam);
    await user.click(screen.getByRole('button', { name: 'Uitloggen' }));
    expect(mockKeycloak.logout).toHaveBeenCalledWith({ redirectUri: `${window.location.origin}/` });
  });

  it('searches from the button and with Ctrl+K or Cmd+K, not with a plain K', async () => {
    const user = start();
    await user.keyboard('k');
    expect(screen.queryByTestId('palette')).not.toBeInTheDocument();
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByTestId('palette')).toBeInTheDocument();
    await user.keyboard('{Meta>}K{/Meta}');
    expect(screen.queryByTestId('palette')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Zoek project of taak/ }));
    await user.click(screen.getByText('naar zaakmap'));
    expect(plek()).toEqual({ tab: 'beheer', onderdeel: 'zaakmap-sjabloon' });
  });

  it('opens and closes the assistant, and remembers it', async () => {
    const user = start();
    const knop = screen.getByRole('button', { name: 'Vraag de assistent' });
    await user.click(knop);
    expect(screen.getByTestId('dock')).toBeInTheDocument();
    expect(knop).toHaveAttribute('aria-expanded', 'true');
    expect(window.sessionStorage.getItem('infraBoard.dock.open')).toBe('1');
    await user.click(knop);
    expect(screen.queryByTestId('dock')).not.toBeInTheDocument();
  });

  it("loads the theme and settings of the user's municipality", async () => {
    start('', ['infra-projectteam'], { municipality: 'flevoland' });
    expect(mockTenant.initializeTenantTheme).toHaveBeenCalledWith('flevoland');
    await waitFor(() => expect(mockTenant.getTenantConfig).toHaveBeenCalledWith('flevoland'));
  });
});

describe('unsaved changes', () => {
  it('asks before leaving, whichever way, the back button included', async () => {
    const user = start('?tab=beheer');
    await user.click(screen.getByRole('button', { name: /Zoek project/ }));
    await user.click(screen.getByText('naar zaakmap'));
    const hier = plek();
    await user.click(screen.getByTestId('section-router'));

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.click(tab('Projectenoverzicht'));
    await user.click(screen.getByText('naar project'));
    await user.click(screen.getByRole('button', { name: /naar de startpagina/ }));
    await user.click(screen.getByRole('button', { name: /Test User/ }));
    await user.click(screen.getByRole('button', { name: 'Uitloggen' }));
    await terug();
    expect(confirm).toHaveBeenCalledTimes(5);
    expect(plek()).toEqual(hier);
    expect(window.location.search).toBe('?tab=beheer&onderdeel=zaakmap-sjabloon');
    expect(mockKeycloak.logout).not.toHaveBeenCalled();
    // Staying where you are asks nothing.
    await user.click(screen.getByText('naar zaakmap'));
    expect(confirm).toHaveBeenCalledTimes(5);

    confirm.mockReturnValue(true);
    await terug();
    expect(plek()).toEqual({ tab: 'beheer' });
  });
});
