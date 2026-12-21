/**
 * The case folder (zaakmap) while it is being edited: every change, the count
 * of unsaved changes, and where the branch diagram puts its cards. No React;
 * ZaakmapEditor draws it. The server checks the result (structuur.ts there).
 */
import type { ZaakmapMap, ZaakmapSjabloon, ZaakmapStructuur } from '@ronl/shared';

/** `key` stays the same while someone edits the eDOCS number. */
export interface ConceptSjabloon extends ZaakmapSjabloon {
  key: string;
}
export interface Concept {
  mappen: ZaakmapMap[];
  sjablonen: ConceptSjabloon[];
}

export type Selectie = { soort: 'map' | 'sjabloon'; id: string } | null;

export const naarConcept = (s: ZaakmapStructuur): Concept => ({
  mappen: s.mappen,
  sjablonen: s.sjablonen.map((d) => ({ ...d, key: d.edocsNummer })),
});

export const naarStructuur = (c: Concept): ZaakmapStructuur => ({
  mappen: c.mappen,
  sjablonen: c.sjablonen.map(({ edocsNummer, naam, gebruik, map, bron }) => ({
    edocsNummer,
    naam,
    gebruik,
    map,
    bron,
  })),
});

export const submappen = (c: Concept, id: string) => c.mappen.filter((m) => m.parent === id);
export const sjablonenIn = (c: Concept, id: string) => c.sjablonen.filter((d) => d.map === id);

/** The folder and everything under it. */
function tak(c: Concept, id: string): Set<string> {
  const ids = new Set([id]);
  for (const nu of ids) submappen(c, nu).forEach((m) => ids.add(m.id));
  return ids;
}

/** Templates in the folder or anywhere under it. */
export function sjablonenInTak(c: Concept, id: string): ConceptSjabloon[] {
  const ids = tak(c, id);
  return c.sjablonen.filter((d) => d.map !== null && ids.has(d.map));
}

// ── Changes ─────────────────────────────────────────────────────────

let teller = 0;
/** Never reused, so a new folder is not mistaken for a deleted one. */
const nieuwId = () => `n-${Date.now().toString(36)}-${++teller}`;

const twee = (n: number) => String(n).padStart(2, '0');
const drie = (n: number) => String(n).padStart(3, '0');

/**
 * The next code as eDOCS numbers them: main folders in tens (90), subfolders
 * within their ten (19), deeper levels as -010, -020. A full ten continues
 * a level deeper (10-010). Empty when nothing is free.
 */
export function volgendeCode(c: Concept, ouder: ZaakmapMap): string {
  const bezet = new Set(c.mappen.map((m) => m.code));
  const nummer = (code: string) => Number(code.split('-').pop());
  const broers = submappen(c, ouder.id).map((m) => m.code);
  const hoogste = (codes: string[]) => Math.max(0, ...codes.map((code) => nummer(code) || 0));
  const laatste = hoogste(broers);
  // After the last sibling first, then a gap before it.
  const kies = (codes: string[], na: (code: string) => boolean) => {
    const vrij = codes.filter((code) => !bezet.has(code));
    return vrij.find(na) ?? vrij[0];
  };

  if (ouder.parent === null) {
    const tienen = Array.from({ length: 10 }, (_, i) => twee(i * 10));
    const alle = Array.from({ length: 100 }, (_, i) => twee(i));
    return kies(tienen, (code) => nummer(code) > laatste) ?? kies(alle, () => true) ?? '';
  }
  if (/^\d0$/.test(ouder.code)) {
    const tien = Number(ouder.code);
    const binnen = Array.from({ length: 9 }, (_, i) => twee(tien + i + 1));
    const code = kies(binnen, (kandidaat) => nummer(kandidaat) > laatste);
    if (code) return code;
  }
  const dieper = Array.from({ length: 99 }, (_, i) => `${ouder.code}-${drie((i + 1) * 10)}`);
  // In a full ten, 29 says nothing about where -010 starts.
  const laatsteDieper = hoogste(broers.filter((code) => code.startsWith(`${ouder.code}-`)));
  return kies(dieper, (code) => nummer(code) > laatsteDieper) ?? '';
}

export function voegMapToe(c: Concept, ouderId: string): { concept: Concept; id: string } {
  const ouder = c.mappen.find((m) => m.id === ouderId)!;
  const map = { id: nieuwId(), parent: ouderId, code: volgendeCode(c, ouder), naam: 'Nieuwe map' };
  return { concept: { ...c, mappen: [...c.mappen, map] }, id: map.id };
}

/** Deletes the folder with everything under it; its templates stay, without a folder. */
export function verwijderMap(c: Concept, id: string): Concept {
  const ids = tak(c, id);
  return {
    mappen: c.mappen.filter((m) => !ids.has(m.id)),
    sjablonen: c.sjablonen.map((d) => (d.map !== null && ids.has(d.map) ? { ...d, map: null } : d)),
  };
}

export const wijzigMap = (
  c: Concept,
  id: string,
  deel: Partial<Pick<ZaakmapMap, 'code' | 'naam'>>
): Concept => ({ ...c, mappen: c.mappen.map((m) => (m.id === id ? { ...m, ...deel } : m)) });

export const wijzigSjabloon = (
  c: Concept,
  key: string,
  deel: Partial<ZaakmapSjabloon>
): Concept => ({
  ...c,
  sjablonen: c.sjablonen.map((d) => (d.key === key ? { ...d, ...deel } : d)),
});

export const verwijderSjabloon = (c: Concept, key: string): Concept => ({
  ...c,
  sjablonen: c.sjablonen.filter((d) => d.key !== key),
});

export const voegSjabloonToe = (
  c: Concept,
  map: string,
  edocsNummer: string,
  naam: string
): Concept => ({
  ...c,
  sjablonen: [
    ...c.sjablonen,
    {
      key: nieuwId(),
      edocsNummer,
      naam,
      gebruik: 'Nog aan een taak te koppelen',
      map,
      bron: 'voorstel',
    },
  ],
});

/**
 * What differs from the saved structure, not how often someone typed: undoing
 * a change takes it off the count, and deleting a folder counts once, with
 * everything under it.
 */
export function aantalWijzigingen(basis: Concept, nu: Concept): number {
  const oudeMappen = new Map(basis.mappen.map((m) => [m.id, m]));
  const mapIds = new Set(nu.mappen.map((m) => m.id));
  const oudeSjablonen = new Map(basis.sjablonen.map((d) => [d.key, d]));
  const keys = new Set(nu.sjablonen.map((d) => d.key));

  const mappen = nu.mappen.filter((m) => {
    const oud = oudeMappen.get(m.id);
    return !oud || oud.code !== m.code || oud.naam !== m.naam;
  }).length;
  const mappenWeg = basis.mappen.filter(
    (m) => !mapIds.has(m.id) && (m.parent === null || mapIds.has(m.parent))
  ).length;
  const sjablonen = nu.sjablonen.filter((d) => {
    const oud = oudeSjablonen.get(d.key);
    if (!oud) return true;
    const losDoorMap = d.map === null && oud.map !== null && !mapIds.has(oud.map);
    return (
      oud.edocsNummer !== d.edocsNummer ||
      oud.naam !== d.naam ||
      oud.gebruik !== d.gebruik ||
      oud.bron !== d.bron ||
      (oud.map !== d.map && !losDoorMap)
    );
  }).length;
  const sjablonenWeg = basis.sjablonen.filter((d) => !keys.has(d.key)).length;
  return mappen + mappenWeg + sjablonen + sjablonenWeg;
}

// ── Branch diagram ──────────────────────────────────────────────────

export type Richting = 'lr' | 'td';

export type Kaart = { x: number; y: number } & (
  { soort: 'map'; map: ZaakmapMap } | { soort: 'sjabloon'; sjabloon: ConceptSjabloon }
);
export interface Lijn {
  x: number;
  y: number;
  breedte: number;
  hoogte: number;
  /** Dashed: the last stretch to a template. */
  sjabloon: boolean;
}
export interface Indeling {
  kaartBreedte: number;
  kaartHoogte: number;
  breedte: number;
  hoogte: number;
  /** In reading order: a folder, its templates, then its subfolders. */
  kaarten: Kaart[];
  lijnen: Lijn[];
}

/** Folders that open by default: those with a template somewhere under them. */
export function beginOpen(c: Concept): Set<string> {
  return new Set(
    c.mappen.filter((m) => m.parent === null || sjablonenInTak(c, m.id).length > 0).map((m) => m.id)
  );
}

export function deelIn(
  c: Concept,
  open: ReadonlySet<string>,
  richting: Richting,
  toonSjablonen: boolean
): Indeling {
  const td = richting === 'td';
  const [B, H, tussen, vooruit] = td ? [176, 58, 14, 44] : [232, 46, 10, 52];
  const kaarten: Kaart[] = [];
  const lijnen: Lijn[] = [];
  let slot = 0;
  let diepste = 0;

  // Slots run across the branches, depth along them.
  const plek = (s: number, diepte: number) =>
    td
      ? { x: s * (B + tussen), y: diepte * (H + vooruit) }
      : { x: diepte * (B + vooruit), y: s * (H + tussen) };

  /** Places the folder with its visible branch; returns the folder's slot. */
  const plaats = (map: ZaakmapMap, diepte: number): number => {
    diepste = Math.max(diepste, diepte);
    const kaart: Kaart = { soort: 'map', map, x: 0, y: 0 };
    kaarten.push(kaart);

    const kinderen: Array<{ slot: number; sjabloon: boolean }> = [];
    if (open.has(map.id)) {
      for (const sjabloon of toonSjablonen ? sjablonenIn(c, map.id) : []) {
        diepste = Math.max(diepste, diepte + 1);
        kaarten.push({ soort: 'sjabloon', sjabloon, ...plek(slot, diepte + 1) });
        kinderen.push({ slot: slot++, sjabloon: true });
      }
      for (const kind of submappen(c, map.id)) {
        kinderen.push({ slot: plaats(kind, diepte + 1), sjabloon: false });
      }
    }
    if (kinderen.length === 0) {
      Object.assign(kaart, plek(slot, diepte));
      return slot++;
    }

    const eerste = kinderen[0].slot;
    const laatste = kinderen[kinderen.length - 1].slot;
    const eigen = (eerste + laatste) / 2;
    const { x, y } = Object.assign(kaart, plek(eigen, diepte));
    const half = vooruit / 2;
    const lijn = (lx: number, ly: number, breedte: number, hoogte: number, sjabloon = false) =>
      lijnen.push({ x: lx, y: ly, breedte, hoogte, sjabloon });
    if (td) {
      const midden = y + H + half;
      const op = (s: number) => plek(s, 0).x + B / 2;
      lijn(x + B / 2, y + H, 1, half);
      lijn(op(eerste), midden, op(laatste) - op(eerste) + 1, 1);
      kinderen.forEach((k) => lijn(op(k.slot), midden, 1, half, k.sjabloon));
    } else {
      const midden = x + B + half;
      const op = (s: number) => plek(s, 0).y + H / 2;
      lijn(x + B, y + H / 2, half, 1);
      lijn(midden, op(eerste), 1, op(laatste) - op(eerste) + 1);
      kinderen.forEach((k) => lijn(midden, op(k.slot), half, 1, k.sjabloon));
    }
    return eigen;
  };

  plaats(
    c.mappen.find((m) => m.parent === null)!,
    0
  );
  // Room for the + on the edge of the last card.
  const rand = 14;
  const dwars = slot * ((td ? B : H) + tussen) - tussen + rand;
  const langs = diepste * ((td ? H : B) + vooruit) + (td ? H : B) + rand;
  return {
    kaartBreedte: B,
    kaartHoogte: H,
    breedte: td ? dwars : langs,
    hoogte: td ? langs : dwars,
    kaarten,
    lijnen,
  };
}
