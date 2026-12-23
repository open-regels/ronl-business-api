/**
 * Checks a case folder structure (see infra-zaakmap.types in @ronl/shared).
 *
 * The browser checks the same things while editing, but this is the check that
 * counts: the structure is what folders are created and documents filed from.
 * A refusal names the item, so the editor can point at it.
 */
import type { ZaakmapMap, ZaakmapSjabloon, ZaakmapStructuur } from '@ronl/shared';

export interface StructuurFout {
  code: string;
  /** Dutch, shown to the person editing. */
  melding: string;
  /** Folder id or eDOCS number of what is wrong; empty when it is the whole structure. */
  item: string;
}

export type StructuurResultaat =
  { ok: true; structuur: ZaakmapStructuur } | { ok: false; fout: StructuurFout };

const CODE = /^\d{2}(-\d{3})*$/;
const NUMMER = /^\d{1,20}$/;
const MAX_ITEMS = 500;
const MAX_TEKST = 200;

class Weigering extends Error {
  constructor(readonly fout: StructuurFout) {
    super(fout.melding);
  }
}

function weiger(code: string, melding: string, item = ''): never {
  throw new Weigering({ code, melding, item });
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Trimmed text of one line, or null: a control character would end up in an eDOCS name. */
function regel(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length <= MAX_TEKST && !/\p{Cc}/u.test(t) ? t : null;
}

function lijst(v: unknown, wat: string): Array<Record<string, unknown>> {
  if (!Array.isArray(v)) weiger('ZAAKMAP_ONGELDIG', `De lijst met ${wat} ontbreekt.`);
  if (v.length > MAX_ITEMS) weiger('ZAAKMAP_TE_GROOT', `Meer dan ${MAX_ITEMS} ${wat}.`);
  if (!v.every(isObject)) weiger('ZAAKMAP_ONGELDIG', `De lijst met ${wat} is ongeldig.`);
  return v;
}

function leesMappen(invoer: unknown): ZaakmapMap[] {
  const ids = new Set<string>();
  const codes = new Set<string>();
  const mappen = lijst(invoer, 'mappen').map((m): ZaakmapMap => {
    const id = regel(m.id);
    if (!id) weiger('ZAAKMAP_MAP_ID', 'Een map heeft geen id.');
    if (ids.has(id)) weiger('ZAAKMAP_MAP_ID', `Map-id ${id} komt vaker voor.`, id);
    ids.add(id);
    const naam = regel(m.naam);
    if (!naam) weiger('ZAAKMAP_NAAM', `Map ${id} heeft geen geldige naam.`, id);
    if (m.parent === null) {
      if (m.code !== '') weiger('ZAAKMAP_ROOT', 'De bovenste map heeft geen code.', id);
      return { id, parent: null, code: '', naam };
    }
    if (typeof m.parent !== 'string') {
      weiger('ZAAKMAP_PARENT', `Map ${naam} hangt niet onder een map.`, id);
    }
    if (typeof m.code !== 'string' || !CODE.test(m.code)) {
      weiger('ZAAKMAP_CODE', `Map ${naam} heeft geen geldige code (zoals 11 of 63-100-010).`, id);
    }
    if (codes.has(m.code)) weiger('ZAAKMAP_CODE', `Code ${m.code} komt vaker voor.`, id);
    codes.add(m.code);
    return { id, parent: m.parent, code: m.code, naam };
  });

  const bovenste = mappen.filter((m) => m.parent === null);
  if (bovenste.length !== 1) {
    weiger('ZAAKMAP_ROOT', 'Een zaakmap heeft precies één bovenste map.', bovenste[1]?.id);
  }
  const perId = new Map(mappen.map((m) => [m.id, m]));
  for (const map of mappen) {
    if (map.parent !== null && !perId.has(map.parent)) {
      weiger('ZAAKMAP_PARENT', `Map ${map.naam} hangt onder een map die niet bestaat.`, map.id);
    }
  }
  for (const map of mappen) {
    const gezien = new Set<string>();
    let hogere: ZaakmapMap | undefined = map;
    while (hogere && hogere.parent !== null) {
      if (gezien.has(hogere.id)) {
        weiger('ZAAKMAP_KRINGLOOP', `Map ${map.naam} hangt onder zichzelf.`, map.id);
      }
      gezien.add(hogere.id);
      hogere = perId.get(hogere.parent);
    }
  }
  return mappen;
}

function leesSjablonen(invoer: unknown, mappen: ZaakmapMap[]): ZaakmapSjabloon[] {
  const mapIds = new Set(mappen.map((m) => m.id));
  const nummers = new Set<string>();
  return lijst(invoer, 'sjablonen').map((s): ZaakmapSjabloon => {
    const nr = regel(s.edocsNummer) ?? '';
    if (!NUMMER.test(nr)) {
      weiger('SJABLOON_NUMMER', 'Een eDOCS-nummer bestaat alleen uit cijfers.', nr);
    }
    if (nummers.has(nr)) weiger('SJABLOON_NUMMER', `Sjabloon ${nr} komt vaker voor.`, nr);
    nummers.add(nr);
    const naam = regel(s.naam);
    if (!naam) weiger('SJABLOON_NAAM', `Sjabloon ${nr} heeft geen geldige naam.`, nr);
    const gebruik = regel(s.gebruik);
    if (gebruik === null) {
      weiger('SJABLOON_GEBRUIK', `Bij sjabloon ${nr} is het gebruik ongeldig.`, nr);
    }
    const map = s.map;
    if (map !== null && (typeof map !== 'string' || !mapIds.has(map))) {
      weiger('SJABLOON_MAP', `Sjabloon ${nr} staat in een map die niet bestaat.`, nr);
    }
    if (s.bron !== 'infra' && s.bron !== 'voorstel') {
      weiger('SJABLOON_BRON', `Bij sjabloon ${nr} is de status ongeldig.`, nr);
    }
    return { edocsNummer: nr, naam, gebruik, map, bron: s.bron };
  });
}

/** The structure with only its known fields, or the first thing wrong with it. */
export function valideerStructuur(invoer: unknown): StructuurResultaat {
  try {
    if (!isObject(invoer)) weiger('ZAAKMAP_ONGELDIG', 'De zaakmap ontbreekt.');
    const mappen = leesMappen(invoer.mappen);
    return { ok: true, structuur: { mappen, sjablonen: leesSjablonen(invoer.sjablonen, mappen) } };
  } catch (error) {
    if (error instanceof Weigering) return { ok: false, fout: error.fout };
    throw error;
  }
}
