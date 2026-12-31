/**
 * Infra-board: the four tabs, and what Beheer opens.
 *
 * The whole board is gated on the `infra-projectteam` realm role. What someone
 * may change in it is decided per action, by the server.
 */
import { RIP_PHASES } from './rip-phases.catalog';

export const INFRA_GATE_ROLE = 'infra-projectteam';

export type BoardTab = 'taken' | 'project' | 'overzicht' | 'beheer';
export const BOARD_TABS: { id: BoardTab; label: string }[] = [
  { id: 'taken', label: 'Mijn taken' },
  { id: 'project', label: 'Mijn projecten' },
  { id: 'overzicht', label: 'Projectenoverzicht' },
  { id: 'beheer', label: 'Beheer' },
];

export const ZAAKMAP_SECTION_ID = 'zaakmap-sjabloon';
export const PLANNING_SECTION_ID = 'standaardplanning';
/** These have a panel of their own on Beheer's start page; the others are in its list. */
export const EIGEN_PANEEL: readonly string[] = [ZAAKMAP_SECTION_ID, PLANNING_SECTION_ID];

export interface BeheerOnderdeel {
  id: string;
  label: string;
  uitleg: string;
}
/** Every section of Beheer except the twelve phase pages, which open from Faseladder. */
export const BEHEER_ONDERDELEN: BeheerOnderdeel[] = [
  { id: 'logboek', label: 'Logboek', uitleg: 'Wie heeft wat gewijzigd, en waarom' },
  {
    id: 'faseladder',
    label: 'Faseladder',
    uitleg: 'Alle deelfasen met aantallen, en per deelfase starten, lopend en gereed',
  },
  {
    id: ZAAKMAP_SECTION_ID,
    label: 'Zaakmap-sjabloon',
    uitleg: 'De mapstructuur die elk nieuw project in eDOCS krijgt',
  },
  {
    id: PLANNING_SECTION_ID,
    label: 'Standaardplanning',
    uitleg: 'De stappen en doorlooptijden waarmee elk nieuw project begint',
  },
  {
    id: 'projectteams',
    label: 'Projectteams',
    uitleg: 'De projectleider en projectondersteuner van elk lopend project',
  },
  { id: 'archief', label: 'Archief', uitleg: 'Afgeronde taken en zaken' },
  { id: 'project-updates', label: 'Project-updates', uitleg: 'Meldingen per project' },
  { id: 'profiel', label: 'Profiel', uitleg: 'Je gegevens' },
  { id: 'rollen', label: 'Rollen & rechten', uitleg: 'Wat je mag zien en doen' },
  {
    id: 'iou-gebruiksscenario',
    label: 'Gebruiksscenario indienen',
    uitleg: 'Een wens voor de IOU beschrijven',
  },
  {
    id: 'iou-feedback',
    label: 'Feedback geven',
    uitleg: 'Een fout of verbetering voor de IOU melden',
  },
  {
    id: 'iou-actieve-zaken',
    label: 'Actieve zaken',
    uitleg: 'Ingediende wensen en feedback die nog lopen',
  },
  {
    id: 'iou-archief',
    label: 'Afgesloten zaken',
    uitleg: 'Wensen en feedback die zijn afgehandeld',
  },
  {
    id: 'gereedschap-overzicht',
    label: 'Gereedschap',
    uitleg: 'Links naar de onderliggende systemen',
  },
];

export function phaseSectionId(code: string): string {
  return `fase-${code.toLowerCase().replace('.', '-')}`;
}

export function phaseCodeFromSectionId(id: string): string | undefined {
  return RIP_PHASES.find((p) => phaseSectionId(p.code) === id)?.code;
}

/** What to call a section of Beheer, or undefined when there is no such section. */
export function onderdeelLabel(id: string): string | undefined {
  return BEHEER_ONDERDELEN.find((o) => o.id === id)?.label ?? phaseCodeFromSectionId(id);
}

/** The person's role in RIP projects, for under their name; one line, however many they have. */
export function rolTekst(roles: readonly string[]): string {
  const rip = roles.filter((r) => r.startsWith('rip-') || r === 'infra-beheerder');
  if (rip.length !== 1) return rip.length ? `${rip.length} rollen` : 'Infra-projectteam';
  if (rip[0] === 'infra-beheerder') return 'Beheerder';
  if (rip[0] === 'rip-manager-pb') return 'Manager projectbeheersing';
  const naam = rip[0].slice('rip-'.length).replace(/-/g, ' ');
  return naam.charAt(0).toUpperCase() + naam.slice(1);
}
