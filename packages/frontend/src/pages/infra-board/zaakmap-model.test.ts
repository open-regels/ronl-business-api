import { describe, expect, it } from 'vitest';
import { structuur28103 as seed } from './zaakmap-28103.testdata';
import {
  aantalWijzigingen,
  beginOpen,
  deelIn,
  naarConcept,
  naarStructuur,
  sjablonenInTak,
  verwijderMap,
  verwijderSjabloon,
  voegMapToe,
  voegSjabloonToe,
  volgendeCode,
  wijzigMap,
  wijzigSjabloon,
  type Concept,
} from './zaakmap-model';

const basis = naarConcept(seed);
const id = (code: string, c: Concept = basis) => c.mappen.find((m) => m.code === code)!.id;
const code = (ouder: string, c: Concept = basis) =>
  volgendeCode(
    c,
    c.mappen.find((m) => m.code === ouder)!
  );
const kaal = (...codes: string[]): Concept => ({
  mappen: [
    { id: 'r', parent: null, code: '', naam: 'Zaakmap' },
    ...codes.map((c) => ({ id: c, parent: 'r', code: c, naam: c })),
  ],
  sjablonen: [],
});

it('gives back the structure it was given', () => {
  expect(naarStructuur(basis)).toEqual(seed);
});

describe('the code of a new folder', () => {
  it('follows how eDOCS numbers them', () => {
    expect(code('')).toBe('90');
    expect(code('10')).toBe('19');
    expect(code('13')).toBe('13-010');
    expect(code('63')).toBe('63-110');
    expect(code('63-100')).toBe('63-100-140');
  });

  it('takes a free code when the one after the last is gone', () => {
    const { concept } = voegMapToe(basis, id(''));
    expect(code('', concept)).toBe('40');
    expect(code('', kaal(...Array.from({ length: 10 }, (_, i) => `${i}0`)))).toBe('01');
    // 21 to 29 are all in use.
    expect(code('20')).toBe('20-010');
  });

  it('is never one that is in use', () => {
    let c = basis;
    for (let i = 0; i < 60; i++) c = voegMapToe(c, id('10')).concept;
    const codes = c.mappen.map((m) => m.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((x) => x === '' || /^\d{2}(-\d{3})*$/.test(x))).toBe(true);
  });

  it('is empty when nothing is free', () => {
    expect(
      volgendeCode(kaal(...Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0'))), {
        id: 'r',
        parent: null,
        code: '',
        naam: '',
      })
    ).toBe('');
    const vol = kaal('11');
    for (let i = 1; i < 100; i++) {
      const c = `11-${String(i * 10).padStart(3, '0')}`;
      vol.mappen.push({ id: c, parent: '11', code: c, naam: c });
    }
    expect(code('11', vol)).toBe('');
  });
});

describe('deleting a folder', () => {
  it('takes everything under it, and leaves its templates without a folder', () => {
    expect(sjablonenInTak(basis, id('63'))).toHaveLength(6);
    const c = verwijderMap(basis, id('63'));
    expect(c.mappen.some((m) => m.code.startsWith('63'))).toBe(false);
    expect(c.mappen).toHaveLength(basis.mappen.length - 15);
    expect(c.sjablonen).toHaveLength(basis.sjablonen.length);
    expect(c.sjablonen.filter((d) => d.map === null)).toHaveLength(7);
  });
});

describe('the number of changes', () => {
  const n = (c: Concept) => aantalWijzigingen(basis, c);
  const eerste = basis.sjablonen[0].key;

  it('counts what differs, and nothing once it is undone', () => {
    expect(n(basis)).toBe(0);
    const c = wijzigMap(basis, id('13'), { naam: 'Directieraad' });
    expect(n(c)).toBe(1);
    expect(n(wijzigMap(c, id('13'), { code: '19' }))).toBe(1);
    expect(n(wijzigMap(c, id('13'), { naam: 'Directie' }))).toBe(0);
  });

  it('counts a deleted folder once, with its subfolders and templates', () => {
    expect(n(verwijderMap(basis, id('00')))).toBe(1);
    expect(n(verwijderMap(basis, id('63')))).toBe(1);
  });

  it('counts new folders, and new, moved, changed and deleted templates', () => {
    expect(n(voegMapToe(basis, id('13')).concept)).toBe(1);
    expect(n(voegSjabloonToe(basis, id('13'), '123456', 'Nieuw'))).toBe(1);
    expect(n(wijzigSjabloon(basis, eerste, { map: id('13') }))).toBe(1);
    expect(n(wijzigSjabloon(basis, eerste, { map: null }))).toBe(1);
    expect(n(wijzigSjabloon(basis, eerste, { edocsNummer: '1' }))).toBe(1);
    expect(n(wijzigSjabloon(basis, eerste, { naam: 'x' }))).toBe(1);
    expect(n(wijzigSjabloon(basis, eerste, { gebruik: 'x' }))).toBe(1);
    expect(n(wijzigSjabloon(basis, eerste, { bron: 'infra' }))).toBe(1);
    expect(n(verwijderSjabloon(basis, eerste))).toBe(1);
  });
});

describe('the branch diagram', () => {
  const open = beginOpen(basis);
  const alles = new Set(basis.mappen.map((m) => m.id));

  it('opens the folders that hold a template somewhere', () => {
    expect(open.has(id('11'))).toBe(true);
    expect(open.has(id('60'))).toBe(true);
    expect(open.has(id('00'))).toBe(false);
  });

  it.each(['lr', 'td'] as const)('never lets two cards overlap (%s)', (richting) => {
    const d = deelIn(basis, alles, richting, true);
    // Every folder, and the 22 templates that have one.
    expect(d.kaarten).toHaveLength(basis.mappen.length + 22);
    d.kaarten.forEach((a, i) => {
      expect(a.x + d.kaartBreedte).toBeLessThanOrEqual(d.breedte);
      expect(a.y + d.kaartHoogte).toBeLessThanOrEqual(d.hoogte);
      for (const b of d.kaarten.slice(i + 1)) {
        const los = Math.abs(a.x - b.x) >= d.kaartBreedte || Math.abs(a.y - b.y) >= d.kaartHoogte;
        expect(los).toBe(true);
      }
    });
    expect(d.lijnen.filter((l) => l.sjabloon)).toHaveLength(22);
  });

  it('hides what is folded, and the templates when asked', () => {
    const dicht = deelIn(basis, new Set([id('')]), 'lr', true);
    expect(dicht.kaarten).toHaveLength(9);
    expect(deelIn(basis, alles, 'lr', false).kaarten).toHaveLength(basis.mappen.length);
    expect(deelIn(kaal(), new Set(), 'td', true).lijnen).toEqual([]);
  });
});
