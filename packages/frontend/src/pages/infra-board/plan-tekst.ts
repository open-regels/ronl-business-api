/** The standard plan in words: durations, and what differs between two versions. */
import {
  taskDays,
  type PhaseSwimlaneModel,
  type PlanContent,
  type PlanLine,
  type TaskKind,
} from '@ronl/shared';
import { shortCode } from './phases';
import { opEenRegel } from './taken';

export type Modellen = ReadonlyMap<string, PhaseSwimlaneModel>;

export const TAAKSOORTEN: { soort: TaskKind; label: string; kort: string }[] = [
  { soort: 'overleg', label: 'Overleg plannen of houden', kort: 'Overleg' },
  { soort: 'document', label: 'Document opstellen of bijwerken', kort: 'Document' },
  { soort: 'overig', label: 'Overige taken', kort: 'Overig' },
];

export const werkdagen = (n: number): string => `${n} ${n === 1 ? 'werkdag' : 'werkdagen'}`;
export const duur = (l: PlanLine): string =>
  l.unit === 'd' ? werkdagen(l.amount) : `${l.amount} ${l.amount === 1 ? 'week' : 'weken'}`;
/** Working days as weeks: '133,6 weken'. */
export const weken = (dagen: number): string =>
  `${(dagen / 5).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} weken`;

/** Whether a step differs from the version it came from; a new step does. */
export const stapGewijzigd = (oud: PlanLine | undefined, l: PlanLine): boolean =>
  !oud ||
  duur(oud) !== duur(l) ||
  oud.lag !== l.lag ||
  (oud.note ?? '') !== (l.note ?? '') ||
  oud.name !== l.name ||
  oud.phase !== l.phase;

/** What differs, one line each, for the check before publishing. */
export function planWijzigingen(
  oud: PlanContent,
  nieuw: PlanContent,
  modellen: Modellen
): string[] {
  const uit: string[] = [];
  for (const l of nieuw.lines) {
    const o = oud.lines.find((x) => x.id === l.id);
    const stap = `${l.nr} ${l.name}`;
    if (!o) {
      uit.push(`${stap}: toegevoegd (${duur(l)})`);
      continue;
    }
    if (duur(o) !== duur(l)) uit.push(`${stap}: ${duur(o)} → ${duur(l)}`);
    if (o.name !== l.name) uit.push(`${l.nr}: “${o.name}” heet nu “${l.name}”`);
    if ((o.note ?? '') !== (l.note ?? '')) uit.push(`${stap}: opmerking gewijzigd`);
    if (o.lag !== l.lag) uit.push(`${stap}: ${o.lag} → ${werkdagen(l.lag)} vrij ervoor`);
    if (o.phase !== l.phase)
      uit.push(`${stap}: hoort bij ${shortCode(l.phase)} in plaats van ${shortCode(o.phase)}`);
  }
  for (const o of oud.lines)
    if (!nieuw.lines.some((l) => l.id === o.id)) uit.push(`${o.nr} ${o.name}: verwijderd`);
  for (const { soort, label } of TAAKSOORTEN)
    if (oud.leadTimes[soort] !== nieuw.leadTimes[soort])
      uit.push(`${label}: ${oud.leadTimes[soort]} → ${werkdagen(nieuw.leadTimes[soort])}`);
  for (const key of new Set([...Object.keys(oud.rules), ...Object.keys(nieuw.rules)])) {
    const [a, b] = [oud.rules[key], nieuw.rules[key]];
    if (a?.kind === b?.kind && a?.days === b?.days) continue;
    const [fase, id] = key.split('/');
    const node = modellen.get(fase)?.nodes.find((n) => n.id === id);
    uit.push(
      node
        ? `Taak ${opEenRegel(node.label)} (${shortCode(fase)}): ${taskDays(oud, fase, node)} → ${werkdagen(taskDays(nieuw, fase, node))}`
        : `Taak ${id} (${shortCode(fase)}): uitzondering gewijzigd`
    );
  }
  return uit;
}

/** A new step at the end of a main phase, numbered on. */
export function metNieuweStap(
  lines: PlanLine[],
  main: string,
  eerste: string,
  id: string
): PlanLine[] {
  const eigen = lines.filter((l) => l.nr[0] === main);
  const nr = `${main}.${Math.max(0, ...eigen.map((l) => Number(l.nr.split('.')[1]) || 0)) + 1}`;
  const stap: PlanLine = {
    id: `${nr}-${id}`,
    nr,
    name: '',
    amount: 1,
    unit: 'w',
    phase: eigen.at(-1)?.phase ?? eerste,
    lag: 0,
  };
  const na = lines.filter((l) => l.nr[0] <= main).length;
  return [...lines.slice(0, na), stap, ...lines.slice(na)];
}
