import { useRef } from 'react';
import type { KeycloakUser } from '@ronl/shared';
import { liveProjecten } from '../../pages/infra-board/bord-project';
import {
  usePlanning,
  useRipActiveAcrossPhases,
  useRipCompletedAcrossPhases,
  type RipPhaseCompletedRow,
  type RipPhaseInstanceRow,
} from '../../services/infra.api';

/** The live projects, joined from their runs and their stored team and plan. */
export function useBordProjecten() {
  const planning = usePlanning();
  const active = useRipActiveAcrossPhases();
  const completed = useRipCompletedAcrossPhases();
  // The two lists are read again together. Between the two answers a project
  // that just moved on is in neither, or in the wrong place, so the page keeps
  // the last pair that belongs together.
  const lijsten = useRef<{ active: RipPhaseInstanceRow[]; completed: RipPhaseCompletedRow[] }>();
  if (active.data && completed.data && !active.loading && !completed.loading)
    lijsten.current = { active: active.data, completed: completed.data };
  const paar = lijsten.current;
  return {
    planning,
    live: liveProjecten(paar?.active ?? null, paar?.completed ?? null, planning.data),
    /** Every run, running ones first; null until both lists were read. */
    rijen: paar ? [...paar.active, ...paar.completed] : null,
    error: !paar && (active.error || completed.error),
    /** Reads the running and the finished ones again. */
    reload: active.reload,
  };
}

/** Names by user id, as far as the board knows them: who opened it, the teams, and the user. */
export function namenVan(
  planning: ReturnType<typeof usePlanning>['data'],
  user: KeycloakUser | null
): Map<string, string> {
  const namen = new Map((planning?.personen ?? []).map((p) => [p.id, p.naam]));
  for (const p of planning?.projecten ?? []) {
    for (const lid of [p.projectleider, p.projectondersteuner])
      if (lid) namen.set(lid.id, lid.naam);
  }
  if (user?.name) namen.set(user.sub, user.name);
  return namen;
}
