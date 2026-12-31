/** Checks what a caller sends: a plan's content and a project team. */
import {
  checkPlan,
  RIP_PHASE_KEYS,
  type Persoon,
  type PlanContent,
  type PlanLine,
  type Projectteam,
  type TaskKind,
  type TaskRule,
} from '@ronl/shared';

const LADDER = RIP_PHASE_KEYS.map((p) => p.code);
const KINDS: TaskKind[] = ['overleg', 'document', 'overig'];
const MAX_DAGEN = 520;

type Rij = Record<string, unknown>;
export type Gelezen<T> = { ok: true; waarde: T } | { ok: false; melding: string };
const fout = (melding: string) => ({ ok: false as const, melding });

const isRij = (x: unknown): x is Rij => typeof x === 'object' && x !== null && !Array.isArray(x);
const isTekst = (x: unknown, max: number): x is string =>
  typeof x === 'string' && x.trim() !== '' && x.length <= max && !/\p{Cc}/u.test(x);
const isAantal = (x: unknown, min: number): x is number =>
  Number.isInteger(x) && (x as number) >= min && (x as number) <= MAX_DAGEN;

function leesStap(x: unknown): PlanLine | null {
  if (!isRij(x)) return null;
  const { id, nr, name, amount, unit, phase, lag, note } = x;
  if (!isTekst(id, 40) || !isTekst(nr, 10)) return null;
  // checkPlan says which step has no name or duration; here only the type and size.
  if (typeof name !== 'string' || name.length > 120 || typeof amount !== 'number') return null;
  if (amount > MAX_DAGEN || (unit !== 'd' && unit !== 'w') || !isAantal(lag, 0)) return null;
  if (typeof phase !== 'string' || !LADDER.includes(phase)) return null;
  if (note !== undefined && (typeof note !== 'string' || note.length > 300)) return null;
  return { id, nr, name, amount, unit, phase, lag, ...(note ? { note } : {}) };
}

function leesUitzondering(sleutel: string, x: unknown): TaskRule | null {
  const [phase, node, ...rest] = sleutel.split('/');
  if (!LADDER.includes(phase) || !/^[\w.-]{1,120}$/.test(node ?? '') || rest.length) return null;
  if (!isRij(x)) return null;
  const { kind, days } = x;
  if (kind !== undefined && !KINDS.includes(kind as TaskKind)) return null;
  if (days !== undefined && !isAantal(days, 1)) return null;
  return {
    ...(kind !== undefined ? { kind: kind as TaskKind } : {}),
    ...(days !== undefined ? { days } : {}),
  };
}

/** Keeps known fields only, so nothing else reaches a project's copy. */
export function leesPlanInhoud(x: unknown): Gelezen<PlanContent> {
  if (!isRij(x) || !Array.isArray(x.lines) || !isRij(x.leadTimes) || !isRij(x.rules))
    return fout('De planning heeft stappen (lines), leadTimes en rules nodig.');
  if (x.lines.length === 0 || x.lines.length > 100)
    return fout('De planning heeft 1 tot 100 stappen.');

  const lines: PlanLine[] = [];
  for (const [i, ruw] of x.lines.entries()) {
    const stap = leesStap(ruw);
    if (!stap) return fout(`Stap ${i + 1} van de planning klopt niet.`);
    if (lines.some((l) => l.id === stap.id)) return fout(`Stap ${stap.nr} komt twee keer voor.`);
    lines.push(stap);
  }
  const inPlan = checkPlan(lines, LADDER);
  if (inPlan) return fout(inPlan);

  const leadTimes = {} as PlanContent['leadTimes'];
  for (const kind of KINDS) {
    const dagen = x.leadTimes[kind];
    if (!isAantal(dagen, 1)) return fout(`De doorlooptijd voor ${kind} klopt niet.`);
    leadTimes[kind] = dagen;
  }

  const uitzonderingen = Object.entries(x.rules);
  if (uitzonderingen.length > 500) return fout('Er zijn te veel uitzonderingen.');
  const rules: PlanContent['rules'] = {};
  for (const [sleutel, ruw] of uitzonderingen) {
    const regel = leesUitzondering(sleutel, ruw);
    if (!regel) return fout(`De uitzondering voor ${sleutel.slice(0, 80)} klopt niet.`);
    rules[sleutel] = regel;
  }
  return { ok: true, waarde: { lines, leadTimes, rules } };
}

function leesPersoon(x: unknown): Persoon | null | undefined {
  if (x === null || x === undefined) return null;
  if (!isRij(x) || !isTekst(x.id, 64) || !isTekst(x.naam, 120)) return undefined;
  return { id: x.id, naam: x.naam.trim() };
}

/** Nobody sent is an empty place, which only the managers can work around. */
export function leesTeam(x: unknown): Gelezen<Projectteam> {
  const rij = isRij(x) ? x : {};
  const projectleider = leesPersoon(rij.projectleider);
  const projectondersteuner = leesPersoon(rij.projectondersteuner);
  if (projectleider === undefined || projectondersteuner === undefined)
    return fout('Een projectleider of projectondersteuner heeft een id en een naam nodig.');
  return { ok: true, waarde: { projectleider, projectondersteuner } };
}
