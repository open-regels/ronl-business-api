import type { ZaakmapStructuur } from '@ronl/shared';
import { folderCodePath, nameCarriesCode } from './filing';

// root ─ 00 ─ 01        (template 111 in 01)
//      └ 63 ─ 63-100 ─ 63-100-010   (template 222 in 63-100-010)
//      └ 20             (template 333 in the root, 444 without a folder)
const structuur: ZaakmapStructuur = {
  mappen: [
    { id: 'r', parent: null, code: '', naam: 'Zaakmap' },
    { id: 'a', parent: 'r', code: '00', naam: 'Verkenningen' },
    { id: 'b', parent: 'a', code: '01', naam: 'Quickscan' },
    { id: 'c', parent: 'r', code: '63', naam: 'Werken' },
    { id: 'd', parent: 'c', code: '63-100', naam: 'Werkcontract' },
    { id: 'e', parent: 'd', code: '63-100-010', naam: 'Aanbesteding' },
    { id: 'f', parent: 'r', code: '20', naam: 'Projectbeheersing' },
  ],
  sjablonen: [
    { edocsNummer: '111', naam: 'Quickscan', gebruik: '', map: 'b', bron: 'infra' },
    { edocsNummer: '222', naam: 'Offerte', gebruik: '', map: 'e', bron: 'voorstel' },
    { edocsNummer: '333', naam: 'Los', gebruik: '', map: 'r', bron: 'infra' },
    { edocsNummer: '444', naam: 'Nergens', gebruik: '', map: null, bron: 'voorstel' },
  ],
};

describe('folderCodePath', () => {
  it('gives the codes from the first level down to the template folder', () => {
    expect(folderCodePath(structuur, '111')).toEqual(['00', '01']);
    expect(folderCodePath(structuur, '222')).toEqual(['63', '63-100', '63-100-010']);
  });

  it('gives null when there is no subfolder to file in', () => {
    expect(folderCodePath(structuur, '333')).toBeNull();
    expect(folderCodePath(structuur, '444')).toBeNull();
    expect(folderCodePath(structuur, '999')).toBeNull();
    expect(folderCodePath(null, '111')).toBeNull();
    const kapot = {
      mappen: [{ id: 'x', parent: 'weg', code: '10', naam: 'Los' }],
      sjablonen: [{ edocsNummer: '555', naam: '', gebruik: '', map: 'x', bron: 'infra' as const }],
    };
    expect(folderCodePath(kapot, '555')).toBeNull();
    const rond = {
      mappen: [
        { id: 'p', parent: 'q', code: '10', naam: '' },
        { id: 'q', parent: 'p', code: '11', naam: '' },
      ],
      sjablonen: [{ edocsNummer: '666', naam: '', gebruik: '', map: 'p', bron: 'infra' as const }],
    };
    expect(folderCodePath(rond, '666')).toBeNull();
  });
});

describe('nameCarriesCode', () => {
  it('reads the code from the first word, whatever project number precedes it', () => {
    expect(nameCarriesCode('28103-21 Management Rapportage', '21')).toBe(true);
    expect(nameCarriesCode('23108-21 Management Rapportage', '21')).toBe(true);
    expect(nameCarriesCode('P-1-63-100-010 Aanbesteding', '63-100-010')).toBe(true);
    expect(nameCarriesCode('09876-63-100', '63-100')).toBe(true);
    expect(nameCarriesCode('21', '21')).toBe(true);
  });

  it('does not match another code that ends in the same digits', () => {
    expect(nameCarriesCode('28103-121 Iets', '21')).toBe(false);
    expect(nameCarriesCode('28103-21-010 Iets', '21')).toBe(false);
    expect(nameCarriesCode('Management 21', '21')).toBe(false);
    expect(nameCarriesCode('28103-21 x', '')).toBe(false);
  });
});
