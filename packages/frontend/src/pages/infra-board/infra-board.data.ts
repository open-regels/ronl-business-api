/**
 * Infra-board — portfolio-level domain types + MOCK fixtures.
 *
 * These cover the *aggregate* views (example projects, updates feed)
 * that aren't backed by an endpoint yet. The live work surface (open tasks,
 * Fase-1 instances, activity-history, documents) does NOT come from here —
 * see services/infra.api.ts.
 *
 * Swap each accessor for an async service one view at a time (same shape).
 */

import type { HealthKey } from './rip-model';
import { previousModelledPhase, RIP_PHASES, type RipPhase } from './rip-phases.catalog';
import type { PhaseCounts } from './rip-phase-counts';

export interface PortfolioProject {
  id: string;
  nr: string;
  naam: string;
  role: string;
  health: HealthKey;
  ripPhaseCode: string;
  /** 'wachtend': the phase is finished and the next one not started. */
  ripPhaseState: 'wip' | 'wachtend';
}

export interface UpdateItem {
  datum: string;
  proj: string;
  tekst: string;
}

const RAW: [nr: string, naam: string, role: string, health: HealthKey][] = [
  ['23102', 'Kuinderweg — reconstructie N712', 'projectleider', 'groen'],
  ['23045', 'Nijkerkerbrug — renovatie val', 'manager-pb', 'geel'],
  ['24011', 'Larserweg — ongelijkvloerse aansluiting', 'projectleider', 'groen'],
  ['22087', 'Ramspolbrug — vervanging bewegingswerk', 'manager-pb', 'groen'],
  ['24102', 'Gooiseweg — verbreding N305', 'projectleider', 'geel'],
  ['25008', 'Hanzeweg — fietsbrug Dronten', 'projectleider', 'groen'],
  ['23201', 'Vogelweg — rotonde Lelystad-Oost', 'manager-pb', 'rood'],
  ['24056', 'Knardijk — dijkversterking traverse', 'projectleider', 'groen'],
  ['25031', 'Espelerweg — groot onderhoud', 'projectleider', 'groen'],
  ['22119', 'Ketelbrug — conservering staal', 'manager-pb', 'groen'],
  ['24077', 'Domineesweg — verkeersveiligheid', 'projectleider', 'groen'],
  ['25014', 'Urkerweg — aansluiting A6', 'manager-pb', 'geel'],
  ['23166', 'Swifterringweg — reconstructie', 'projectleider', 'groen'],
  ['24130', 'Dronterweg — ecoduct', 'projectleider', 'geel'],
  ['25022', 'Hoge Vaart — bruggen renovatie (3x)', 'manager-pb', 'groen'],
  ['23078', 'Marknesserweg — passeerstroken', 'projectleider', 'groen'],
  ['22203', 'Lage Vaart — sluis Kampen', 'manager-pb', 'geel'],
  ['24090', 'Tollebekerweg — fietspad', 'projectleider', 'groen'],
  ['25040', 'Baanweg — kruispunt N709', 'projectleider', 'groen'],
  ['23133', 'Ramsweg — geluidsmaatregelen', 'manager-pb', 'rood'],
  ['24044', 'Vlierweg — verbreding', 'projectleider', 'groen'],
  ['25055', 'Pijlerweg — nieuwe ontsluiting', 'projectleider', 'geel'],
  ['23190', 'Bremerbergweg — recreatieverkeer', 'manager-pb', 'groen'],
  ['24118', 'Wisentweg — duurzaam asfalt pilot', 'projectleider', 'groen'],
  ['22150', 'Hertenweg — onderhoud kunstwerken', 'manager-pb', 'groen'],
  ['25067', 'Ossenkampweg — verkeersplein', 'projectleider', 'groen'],
  ['24063', 'Visvijverweg — natuurvriendelijke oever', 'projectleider', 'geel'],
  ['23215', 'Elandweg — reconstructie N306', 'manager-pb', 'rood'],
  ['25073', 'Reigerweg — fietsstraat', 'projectleider', 'groen'],
  ['24025', 'Buizerdweg — komgrens herinrichting', 'projectleider', 'groen'],
  ['22168', 'Meeuwenweg — brugbediening centraliseren', 'manager-pb', 'groen'],
  ['25081', 'Karekietweg — aansluiting bedrijventerrein', 'projectleider', 'groen'],
  ['24142', 'Plevierweg — verkeerslichten', 'manager-pb', 'groen'],
  ['23240', 'Futenweg — groot onderhoud', 'projectleider', 'geel'],
  ['25090', 'Aalscholverweg — nieuwe rotonde', 'projectleider', 'groen'],
  ['24158', 'Zwaanweg — onderdoorgang spoor', 'manager-pb', 'geel'],
  ['23260', 'Roerdompweg — bermverharding', 'projectleider', 'groen'],
  ['25104', 'Kievitweg — schoolzone', 'projectleider', 'groen'],
  ['24170', 'Lepelaarweg — verbreding N701', 'projectleider', 'groen'],
  ['22185', 'Sterappelweg — kunstwerk renovatie', 'manager-pb', 'groen'],
  ['25118', 'Goudplevierweg — fietstunnel', 'projectleider', 'geel'],
  ['24188', 'Kwartelweg — herinrichting centrum', 'manager-pb', 'groen'],
];

/**
 * The backend used to send an em dash for a missing projectNumber or
 * projectName. The frontend and backend deploy separately, so that value is
 * still read as "missing" here.
 */
const isMissing = (v: string | undefined): boolean => !v || v === '—';

/**
 * Display name for a live RIP instance. An R2.1 instance has no name until its
 * intake form is submitted — "R2.1 starten" asks for it up front, but an
 * instance started any other way waits for the intake — so a nameless R2.1
 * instance is named by that state. A later phase inherits its name from R2.1.
 */
export function liveProjectName(projectName: string | undefined, phaseCode: string): string {
  if (!isMissing(projectName)) return projectName as string;
  return phaseCode === 'R2.1' ? 'Nieuw R2.1-project · intake open' : `RIP ${phaseCode} project`;
}

/** Display number for a live RIP instance: its project number, or the instance id prefix. */
export function liveProjectNumber(projectNumber: string | undefined, instanceId: string): string {
  return isMissing(projectNumber) ? instanceId.slice(0, 8) : (projectNumber as string);
}

/**
 * The name of a project whose phase is finished. Not liveProjectName: its R2.1
 * fallback says the intake is still open, which is untrue by then.
 */
export const finishedProjectName = (projectName: string | undefined, phaseCode: string): string =>
  isMissing(projectName) ? `RIP ${phaseCode} afgerond` : (projectName as string);

/** A fixed number for a text, so an example project looks the same every time. */
export function pbHash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * Where an example project is on the ladder: spread over all twelve phases by
 * its number, the same every time.
 */
function pbLadderFor(nr: string): number {
  return 1 + (pbHash(nr + '|ladder') % RIP_PHASES.length);
}

/** Deterministic per-project coin flip: sits this project BETWEEN two phases? */
function pbAwaits(nr: string): boolean {
  return pbHash(nr + '|await') % 100 < 30;
}

let _projects: PortfolioProject[] | null = null;
export function getMockPortfolio(): PortfolioProject[] {
  if (_projects) return _projects;
  _projects = RAW.map(([nr, naam, role, health], i) => {
    const ladderPos = pbLadderFor(nr);
    const awaiting = ladderPos > 1 && ladderPos < RIP_PHASES.length && pbAwaits(nr);
    return {
      id: 'p' + i,
      nr,
      naam,
      role,
      health,
      ripPhaseCode: RIP_PHASES[ladderPos - 1].code,
      ripPhaseState: awaiting ? 'wachtend' : 'wip',
    };
  });
  return _projects;
}

/**
 * WIP / Gereed counts per RIP phase, derived from the mock
 * projects' ripPhaseCode/ripPhaseState. Mirrors
 * reference/pb-instances.reference.jsx's status derivation.
 */
export function getMockPhaseCounts(): Record<string, PhaseCounts> {
  const projects = getMockPortfolio();
  const out: Record<string, PhaseCounts> = {};
  RIP_PHASES.forEach((phase: RipPhase, i) => {
    let wip = 0;
    let gereed = 0;
    for (const p of projects) {
      const curIdx = RIP_PHASES.findIndex((rp) => rp.code === p.ripPhaseCode);
      // gereed = the project's current ladder position is PAST this phase
      // (it has already completed it) — not before it.
      if (curIdx > i) {
        gereed++;
        continue;
      }
      if (curIdx === i && p.ripPhaseState === 'wip') wip++;
    }
    out[phase.code] = { wip, gereed };
  });
  return out;
}

/**
 * Mock projects currently WIP at this phase — same classification
 * getMockPhaseCounts uses for its `wip` count (curIdx === i, state ===
 * 'wip'). Exposed as
 * rows for the WIP tab.
 */
export function getMockWipRows(phase: RipPhase): PortfolioProject[] {
  const idx = RIP_PHASES.findIndex((p) => p.code === phase.code);
  return getMockPortfolio().filter((p) => {
    const curIdx = RIP_PHASES.findIndex((rp) => rp.code === p.ripPhaseCode);
    return curIdx === idx && p.ripPhaseState === 'wip';
  });
}

/**
 * Mock projects already past this phase — same classification
 * getMockPhaseCounts uses for its `gereed` count. Exposed as rows for
 * the Gereed tab.
 */
export function getMockGereedRows(phase: RipPhase): PortfolioProject[] {
  const idx = RIP_PHASES.findIndex((p) => p.code === phase.code);
  return getMockPortfolio().filter((p) => {
    const curIdx = RIP_PHASES.findIndex((rp) => rp.code === p.ripPhaseCode);
    return curIdx > idx;
  });
}

/**
 * Projects whose current ladder position is exactly this phase's
 * predecessor, sitting in 'wachtend' (previous phase accorded, this one
 * not yet started). Always empty for the first phase in ladder order —
 * there is no predecessor to be ready from.
 */
export function getReadyProjects(phaseCode: string): PortfolioProject[] {
  const prev = previousModelledPhase(phaseCode);
  if (!prev) return [];
  return getMockPortfolio().filter(
    (p) => p.ripPhaseCode === prev.code && p.ripPhaseState === 'wachtend'
  );
}

/**
 * Projects not yet in sequence for this phase — still working an earlier
 * phase, or still 'wip' on the immediate predecessor (not yet accorded).
 * These are the "Toon N projecten die nog niet aan beurt zijn" set.
 */
export function getOutOfSequenceProjects(phaseCode: string): PortfolioProject[] {
  const idx = RIP_PHASES.findIndex((p) => p.code === phaseCode);
  if (idx <= 0) return [];
  const ready = new Set(getReadyProjects(phaseCode).map((p) => p.id));
  return getMockPortfolio().filter((p) => {
    if (ready.has(p.id)) return false;
    const curIdx = RIP_PHASES.findIndex((rp) => rp.code === p.ripPhaseCode);
    return curIdx < idx;
  });
}

export interface MockPhaseInstanceDetail {
  step: string | null;
  stepRole: string | null;
  daysInStep: number;
  blocked: string | null;
  docsDone: number;
  docsTotal: number;
  loops: number;
  plannedWeeks: number;
  actualWeeks: number | null;
  doneBy: string | null;
  doneDate: string | null;
}

/** A handful of plausible completion-date strings, picked
 *  deterministically — not tied to any real timeline consistency. */
const MOCK_DONE_MONTHS = [
  'jan',
  'feb',
  'mrt',
  'apr',
  'mei',
  'jun',
  'jul',
  'aug',
  'sep',
  'okt',
  'nov',
  'dec',
];
function formatDeterministicDate(seed: number): string {
  const day = 1 + (seed % 28);
  const month = MOCK_DONE_MONTHS[Math.floor(seed / 28) % 12];
  const year = 2022 + (Math.floor(seed / 336) % 6);
  return `${day} ${month} ${year}`;
}

/**
 * Deterministic per-project-per-phase illustrative detail, ported from
 * reference/pb-instances.reference.jsx. Meaningful fields are only
 * populated for the project's OWN current wip phase; every other
 * phase gets docsDone === docsTotal (implying "done") and null/zero
 * wip-only fields, since the simplified ripPhaseCode/ripPhaseState
 * model doesn't retain historical per-phase detail for phases already
 * passed.
 */
export function getMockPhaseInstanceDetail(
  project: PortfolioProject,
  phase: RipPhase
): MockPhaseInstanceDetail {
  const seed = pbHash(`${project.nr}|${phase.code}|detail`);
  const rnd = (salt: number) => ((seed * (salt + 1)) % 10000) / 10000;
  const isWip = project.ripPhaseCode === phase.code && project.ripPhaseState === 'wip';
  return {
    step: isWip ? (phase.docs[Math.floor(rnd(1) * phase.docs.length)] ?? phase.exit) : null,
    stepRole: isWip ? phase.roles[Math.floor(rnd(2) * phase.roles.length)] : null,
    daysInStep: isWip ? 1 + Math.floor(rnd(3) * 34) : 0,
    blocked:
      isWip && phase.gates.length && rnd(4) > 0.72
        ? phase.gates[Math.floor(rnd(5) * phase.gates.length)]
        : null,
    docsDone: isWip ? Math.floor(rnd(6) * (phase.docs.length + 1)) : phase.docs.length,
    docsTotal: phase.docs.length,
    loops: Math.floor(rnd(7) * 3),
    plannedWeeks: phase.weeks,
    actualWeeks: Math.max(2, Math.round(phase.weeks * (0.75 + rnd(8) * 0.8))),
    doneBy: ['AO', 'Aandrager', 'Projectleider', 'Concerndirecteur'][Math.floor(rnd(9) * 4)],
    doneDate: formatDeterministicDate(seed),
  };
}

export function getMockUpdates(): UpdateItem[] {
  return [
    {
      datum: '18 jun',
      proj: '24011',
      tekst: 'Aanbesteding Larserweg gesloten — 3 inschrijvingen ontvangen.',
    },
    {
      datum: '17 jun',
      proj: '23102',
      tekst: 'Deelvak 1 Kuinderweg opgeleverd en vrijgegeven voor verkeer.',
    },
    {
      datum: '16 jun',
      proj: '23201',
      tekst: 'Melding onveilige situatie Vogelweg-rotonde door aannemer.',
    },
    {
      datum: '13 jun',
      proj: '24102',
      tekst: 'Voorlopig Ontwerp Gooiseweg gereed voor stuurgroep.',
    },
  ];
}
