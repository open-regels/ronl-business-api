import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { leesPlek, plekNaarSearch, type BoardPlek } from './board-plek';

const VRAAG =
  'Je hebt wijzigingen in het zaakmap-sjabloon die nog niet zijn opgeslagen. Toch weggaan? Dan vervallen ze.';

/**
 * The place on the board, from the address, and the way to another one. While
 * a section has unsaved changes, every way out asks first, the browser's back
 * button included.
 */
export function useBoardPlek() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const plek = useMemo(() => leesPlek(search), [search]);

  const unsaved = useRef(false);
  const onUnsavedChange = useCallback((value: boolean) => {
    unsaved.current = value;
  }, []);
  const mayLeave = useCallback(() => !unsaved.current || window.confirm(VRAAG), []);

  const ga = useCallback(
    (naar: BoardPlek) => {
      const doel = plekNaarSearch(naar);
      if (doel === plekNaarSearch(plek) || !mayLeave()) return;
      navigate({ search: doel });
      const zelfde = naar.tab === plek.tab && naar.project?.nr === plek.project?.nr;
      if (!zelfde || naar.onderdeel !== plek.onderdeel) window.scrollTo(0, 0);
    },
    [mayLeave, navigate, plek]
  );

  // Back and forward change the address before anyone can refuse. The router
  // listens to the same event, so catch it first (capture) and, when the
  // person stays, put the address back before the router has seen it.
  const hier = useRef({ state: null as unknown, url: '' });
  useEffect(() => {
    hier.current = { state: window.history.state, url: window.location.href };
  }, [search]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (mayLeave()) return;
      e.stopImmediatePropagation();
      window.history.pushState(hier.current.state, '', hier.current.url);
    };
    window.addEventListener('popstate', onPop, true);
    return () => window.removeEventListener('popstate', onPop, true);
  }, [mayLeave]);

  return { plek, ga, mayLeave, onUnsavedChange };
}
