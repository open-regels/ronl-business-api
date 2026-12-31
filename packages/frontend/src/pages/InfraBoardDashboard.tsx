/**
 * InfraBoardDashboard — the Infra-board, for Provincie Flevoland's regular
 * infra projects: header, four tabs, search and the assistant. What a tab
 * shows is InfraSectionRouter's; where someone is lives in the address
 * (useBoardPlek).
 *
 * Styled by `.ib` (werkoverzicht.css). The root keeps `.cwd-v2` and `.pbd` for
 * the sections that existed before and still use those classes.
 *
 * Login target: test-infra-flevoland → /dashboard/infra-board
 * Gate: infra-projectteam realm role.
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import keycloak, { getUser } from '../services/keycloak';
import {
  initializeTenantTheme,
  loadTenantConfigs,
  getTenantConfig,
  getDefaultTenantConfig,
} from '../services/tenant';
import type { TenantConfig } from '../services/tenant';
import type { KeycloakUser } from '@ronl/shared';

import { BOARD_TABS, INFRA_GATE_ROLE } from './infra-board/board.config';
import { useBoardPlek } from './infra-board/useBoardPlek';
import InfraSectionRouter from '../components/InfraBoardDashboard/InfraSectionRouter';
import InfraCommandPalette from '../components/InfraBoardDashboard/InfraCommandPalette';
import InfraDock from '../components/InfraBoardDashboard/InfraDock';
import InfraNoAccessPanel from '../components/InfraBoardDashboard/InfraNoAccessPanel';
import GebruikerMenu from '../components/InfraBoardDashboard/GebruikerMenu';
import { RipActiveAcrossPhasesProvider } from '../components/InfraBoardDashboard/RipActiveAcrossPhasesProvider';
import SessionExpiryWarning from '../components/SessionExpiryWarning';
import ChangelogPanel from './ChangelogPanel';
import { useRipActiveAcrossPhases } from '../services/infra.api';
import logo from '../assets/logo-provincie-flevoland.png';

import '../styles/fira-sans.css';
import './infra-board/dashboard-infra.css';
import './infra-board/werkoverzicht.css';

const STORAGE_KEY_DOCK = 'infraBoard.dock.open';

/**
 * Wraps the actual dashboard in `RipActiveAcrossPhasesProvider` so its one
 * fetch of active RIP instances is shared by the page itself and everything
 * it renders. The provider has to sit above `InfraBoardDashboardContent`,
 * since that component calls the hook too.
 */
export default function InfraBoardDashboard() {
  return (
    <RipActiveAcrossPhasesProvider>
      <InfraBoardDashboardContent />
    </RipActiveAcrossPhasesProvider>
  );
}

function InfraBoardDashboardContent() {
  const navigate = useNavigate();
  const { plek, ga, mayLeave, onUnsavedChange } = useBoardPlek();
  const [isAuthenticated] = useState<boolean>(() => !!keycloak.authenticated);
  const [user, setUser] = useState<KeycloakUser | null>(null);
  const [tenantConfig, setTenantConfig] = useState<TenantConfig | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(STORAGE_KEY_DOCK) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (isAuthenticated) {
      const u = getUser();
      setUser(u);
      if (u?.municipality) {
        initializeTenantTheme(u.municipality).then(() =>
          loadTenantConfigs().then(() => setTenantConfig(getTenantConfig(u.municipality!)))
        );
        return;
      }
    }
    loadTenantConfigs().then(() => setTenantConfig(getDefaultTenantConfig()));
  }, [isAuthenticated]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY_DOCK, dockOpen ? '1' : '0');
    } catch {
      /* */
    }
  }, [dockOpen]);

  const hasAccess = (user?.roles ?? []).includes(INFRA_GATE_ROLE);

  useEffect(() => {
    if (!hasAccess) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasAccess]);

  // Refresh the shared live instances on every change of tab, so a project
  // started from Beheer or outside the board shows up without a page reload.
  // Skipped on first render, where the provider's own fetch has just run.
  const { reload: reloadLiveInstances } = useRipActiveAcrossPhases();
  const tabSeen = useRef(plek.tab);
  useEffect(() => {
    if (tabSeen.current === plek.tab) return;
    tabSeen.current = plek.tab;
    reloadLiveInstances();
  }, [plek.tab, reloadLiveInstances]);

  const handleLogin = () => {
    sessionStorage.setItem('selected_idp', 'medewerker');
    // With the query, so that a linked screen opens after signing in.
    sessionStorage.setItem(
      'post_login_redirect',
      `/dashboard/infra-board${window.location.search}`
    );
    navigate('/auth');
  };

  const handleLogout = () => {
    if (mayLeave()) keycloak.logout({ redirectUri: window.location.origin + '/' });
  };

  return (
    <div className="cwd-v2 pbd ib">
      <SessionExpiryWarning />
      <ChangelogPanel isOpen={changelogOpen} onClose={() => setChangelogOpen(false)} />

      <div className="ib-page">
        <header className="ib-head">
          <button
            type="button"
            className="ib-home"
            onClick={() => mayLeave() && navigate('/')}
            aria-label="Provincie Flevoland, naar de startpagina"
          >
            <img src={logo} alt="" width={172} />
          </button>
          <div className="ib-title">
            <h1>Reguliere infraprojecten</h1>
            <p>Mijn taken, projecten en procesvoortgang</p>
          </div>
          {hasAccess && (
            <>
              <button type="button" className="ib-search" onClick={() => setPaletteOpen(true)}>
                <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="6.5" cy="6.5" r="4.5" />
                  <path d="M10 10l4.5 4.5" />
                </svg>
                <span>Zoek project of taak</span>
                <kbd>Ctrl K</kbd>
              </button>
              <button
                type="button"
                className="ib-btn quiet"
                aria-expanded={dockOpen}
                onClick={() => setDockOpen((o) => !o)}
              >
                Vraag de assistent
              </button>
            </>
          )}
          {user ? (
            <GebruikerMenu
              user={user}
              onChangelog={() => setChangelogOpen(true)}
              onLogout={handleLogout}
            />
          ) : (
            <button type="button" className="ib-btn quiet" onClick={() => setChangelogOpen(true)}>
              Changelog
            </button>
          )}
        </header>

        {hasAccess && (
          <nav className="ib-tabs" aria-label="Onderdelen">
            {BOARD_TABS.map((t, i) => (
              <button
                key={t.id}
                type="button"
                aria-current={t.id === plek.tab ? 'page' : undefined}
                onClick={() => ga({ tab: t.id })}
              >
                {i + 1}. {t.label}
              </button>
            ))}
          </nav>
        )}

        <main>
          {!user ? (
            <section className="ib-panel">
              <h2>Inloggen vereist</h2>
              <p>
                Log in als medewerker van het infra-projectteam om je taken en projecten te
                bekijken.
              </p>
              <button type="button" className="ib-btn" onClick={handleLogin}>
                Inloggen als medewerker
              </button>
            </section>
          ) : !hasAccess ? (
            <InfraNoAccessPanel />
          ) : (
            <InfraSectionRouter
              plek={plek}
              onGa={ga}
              user={user}
              tenantConfig={tenantConfig}
              onUnsavedChange={onUnsavedChange}
            />
          )}
        </main>
      </div>

      {hasAccess && dockOpen && <InfraDock user={user} onClose={() => setDockOpen(false)} />}
      {hasAccess && paletteOpen && (
        <InfraCommandPalette onClose={() => setPaletteOpen(false)} onGa={ga} />
      )}
    </div>
  );
}
