/**
 * Where someone is on the Infra-board, kept in the address, so a screen can be
 * linked and the browser's back button works:
 *
 *   ?tab=project&p=24102&instantie=…&fase=R2.3
 *   ?tab=overzicht&weergave=planning
 *   ?tab=beheer&onderdeel=zaakmap-sjabloon
 *   ?tab=beheer&taak=…
 *
 * What the address does not know, or no longer exists, is left out.
 */
import { BOARD_TABS, onderdeelLabel, type BoardTab } from './board.config';
import { subPhasesOf, MAIN_PHASES } from './phases';
import { ripPhaseByCode } from './rip-phases.catalog';

/** A sub-phase, or a main phase that has none (Verkenning). */
const isFase = (code: string) =>
  !!ripPhaseByCode(code) ||
  MAIN_PHASES.some((m) => m.code === code && subPhasesOf(m.code).length === 0);

/** A project: a live one by its instance, an example one by its number. */
export interface ProjectRef {
  nr: string;
  instanceId?: string;
}

export const WEERGAVEN = ['tabel', 'planning'] as const;
export type Weergave = (typeof WEERGAVEN)[number];

export interface BoardPlek {
  tab: BoardTab;
  /** Tab "Mijn projecten": the open project, and the sub-phase chosen in it. */
  project?: ProjectRef;
  fase?: string;
  /** Tab "Projectenoverzicht". */
  weergave?: Weergave;
  /** Tab "Beheer"; none is its start page. */
  onderdeel?: string;
  /** On that start page: the task to manage. */
  taak?: string;
}

export function leesPlek(search: string): BoardPlek {
  const q = new URLSearchParams(search);
  const tab = BOARD_TABS.find((t) => t.id === q.get('tab'))?.id ?? 'taken';
  const plek: BoardPlek = { tab };
  if (tab === 'project') {
    const nr = q.get('p');
    const instanceId = q.get('instantie');
    const fase = q.get('fase');
    if (nr) {
      plek.project = { nr, ...(instanceId ? { instanceId } : {}) };
      if (fase && isFase(fase)) plek.fase = fase;
    }
  }
  if (tab === 'overzicht') plek.weergave = WEERGAVEN.find((w) => w === q.get('weergave'));
  if (tab === 'beheer') {
    const onderdeel = q.get('onderdeel');
    if (onderdeel && onderdeelLabel(onderdeel)) plek.onderdeel = onderdeel;
    const taak = q.get('taak');
    if (taak && !plek.onderdeel) plek.taak = taak;
  }
  return plek;
}

export function plekNaarSearch({
  tab,
  project,
  fase,
  weergave,
  onderdeel,
  taak,
}: BoardPlek): string {
  const q = new URLSearchParams({ tab });
  if (tab === 'project' && project) {
    q.set('p', project.nr);
    if (project.instanceId) q.set('instantie', project.instanceId);
    if (fase) q.set('fase', fase);
  }
  if (tab === 'overzicht' && weergave) q.set('weergave', weergave);
  if (tab === 'beheer' && onderdeel) q.set('onderdeel', onderdeel);
  else if (tab === 'beheer' && taak) q.set('taak', taak);
  return `?${q}`;
}
