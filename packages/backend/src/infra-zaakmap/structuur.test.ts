import type { ZaakmapStructuur } from '@ronl/shared';
import { valideerStructuur } from './structuur';
import standaard from './zaakmap-sjabloon-28103.json';

const geldig = (): ZaakmapStructuur => ({
  mappen: [
    { id: 'root', parent: null, code: '', naam: 'Zaakmap' },
    { id: 'f10', parent: 'root', code: '10', naam: 'Projectmanagement' },
    { id: 'f11', parent: 'f10', code: '11', naam: 'Projectplan' },
    { id: 'f13', parent: 'f10', code: '13-010', naam: 'Directie' },
  ],
  sjablonen: [
    { edocsNummer: '2993896', naam: 'Projectplan', gebruik: 'R2.1', map: 'f11', bron: 'infra' },
    { edocsNummer: '2640968', naam: 'Inkoopplan', gebruik: '', map: null, bron: 'voorstel' },
  ],
});

/** A valid structure with one thing changed. */
const met = (wijzig: (s: ZaakmapStructuur) => void): unknown => {
  const s = geldig();
  wijzig(s);
  return s;
};

const fout = (invoer: unknown) => {
  const r = valideerStructuur(invoer);
  if (r.ok) throw new Error('expected a refusal');
  return r.fout;
};

type Geval = [string, (s: ZaakmapStructuur) => void, string, string];

const MAPFOUTEN: Geval[] = [
  ['no root', (s) => (s.mappen[0].parent = 'f10'), 'ZAAKMAP_CODE', 'root'],
  [
    'two roots',
    (s) => Object.assign(s.mappen[1], { parent: null, code: '' }),
    'ZAAKMAP_ROOT',
    'f10',
  ],
  ['a code on the root', (s) => (s.mappen[0].code = '00'), 'ZAAKMAP_ROOT', 'root'],
  ['an unknown parent', (s) => (s.mappen[2].parent = 'weg'), 'ZAAKMAP_PARENT', 'f11'],
  ['a parent that is not text', (s) => (s.mappen[2].parent = 7 as never), 'ZAAKMAP_PARENT', 'f11'],
  ['a folder id twice', (s) => (s.mappen[3].id = 'f11'), 'ZAAKMAP_MAP_ID', 'f11'],
  ['an empty folder id', (s) => (s.mappen[3].id = ' '), 'ZAAKMAP_MAP_ID', ''],
  ['a code twice', (s) => (s.mappen[3].code = '11'), 'ZAAKMAP_CODE', 'f13'],
  ['a malformed code', (s) => (s.mappen[3].code = '1a'), 'ZAAKMAP_CODE', 'f13'],
  ['an empty code', (s) => (s.mappen[3].code = ''), 'ZAAKMAP_CODE', 'f13'],
  ['a code that is not text', (s) => (s.mappen[3].code = 13 as never), 'ZAAKMAP_CODE', 'f13'],
  ['an empty folder name', (s) => (s.mappen[3].naam = ' '), 'ZAAKMAP_NAAM', 'f13'],
  ['a line break in a name', (s) => (s.mappen[3].naam = 'a\nb'), 'ZAAKMAP_NAAM', 'f13'],
  ['a too long name', (s) => (s.mappen[3].naam = 'x'.repeat(201)), 'ZAAKMAP_NAAM', 'f13'],
];

const SJABLOONFOUTEN: Geval[] = [
  ['letters in a number', (s) => (s.sjablonen[0].edocsNummer = '29a'), 'SJABLOON_NUMMER', '29a'],
  ['a missing number', (s) => (s.sjablonen[0].edocsNummer = 29 as never), 'SJABLOON_NUMMER', ''],
  [
    'a template twice',
    (s) => (s.sjablonen[1].edocsNummer = '2993896'),
    'SJABLOON_NUMMER',
    '2993896',
  ],
  ['a template without a name', (s) => (s.sjablonen[0].naam = ''), 'SJABLOON_NAAM', '2993896'],
  [
    'usage that is not text',
    (s) => (s.sjablonen[0].gebruik = 1 as never),
    'SJABLOON_GEBRUIK',
    '2993896',
  ],
  ['an unknown folder', (s) => (s.sjablonen[0].map = 'weg'), 'SJABLOON_MAP', '2993896'],
  [
    'no map field',
    (s) => delete (s.sjablonen[0] as { map?: unknown }).map,
    'SJABLOON_MAP',
    '2993896',
  ],
  ['an unknown source', (s) => (s.sjablonen[0].bron = 'x' as never), 'SJABLOON_BRON', '2993896'],
];

describe('valideerStructuur', () => {
  it('accepts the 28103 default: 61 folders and 23 templates', () => {
    const r = valideerStructuur(standaard);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.structuur.mappen).toHaveLength(61);
    expect(r.structuur.sjablonen).toHaveLength(23);
  });

  it('trims names and drops fields it does not know', () => {
    const invoer = met((s) => {
      s.mappen[1].naam = '  Projectmanagement ';
      Object.assign(s.mappen[1], { nieuw: true });
      Object.assign(s, { extra: 1 });
    });
    expect(valideerStructuur(invoer)).toEqual({ ok: true, structuur: geldig() });
  });

  it.each([
    ['nothing', undefined],
    ['text', 'x'],
    ['no folders', { sjablonen: [] }],
    ['no templates', { mappen: geldig().mappen }],
    ['folders that are not objects', { mappen: [null], sjablonen: [] }],
    ['templates that are not objects', { ...geldig(), sjablonen: ['x'] }],
  ])('refuses %s', (_naam, invoer) => {
    expect(fout(invoer).code).toBe('ZAAKMAP_ONGELDIG');
  });

  it('refuses a structure without any folder', () => {
    expect(fout({ mappen: [], sjablonen: [] })).toMatchObject({ code: 'ZAAKMAP_ROOT', item: '' });
  });

  it.each([...MAPFOUTEN, ...SJABLOONFOUTEN])(
    'refuses %s and names the item',
    (_naam, wijzig, code, item) => {
      const f = fout(met(wijzig));
      expect(f).toMatchObject({ code, item });
      expect(f.melding).not.toBe('');
    }
  );

  it('refuses folders that hang under each other in a circle', () => {
    const f = fout(met((s) => (s.mappen[1].parent = 'f11')));
    expect(f).toMatchObject({ code: 'ZAAKMAP_KRINGLOOP', item: 'f10' });
  });

  it('refuses more than 500 folders or templates', () => {
    const veel = Array.from({ length: 501 }, () => ({}));
    expect(fout({ mappen: veel, sjablonen: [] }).code).toBe('ZAAKMAP_TE_GROOT');
    expect(fout({ mappen: geldig().mappen, sjablonen: veel }).code).toBe('ZAAKMAP_TE_GROOT');
  });
});
