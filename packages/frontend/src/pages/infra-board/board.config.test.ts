import { describe, expect, it } from 'vitest';
import {
  BEHEER_ONDERDELEN,
  onderdeelLabel,
  phaseCodeFromSectionId,
  phaseSectionId,
  rolTekst,
} from './board.config';
import { leesPlek, plekNaarSearch, type BoardPlek } from './board-plek';
import { RIP_PHASES } from './rip-phases.catalog';

describe('the sections of Beheer', () => {
  it('has every section the board had before the werkoverzicht, and the new ones', () => {
    expect(BEHEER_ONDERDELEN.map((o) => o.id).sort()).toEqual([
      'archief',
      'faseladder',
      'gereedschap-overzicht',
      'iou-actieve-zaken',
      'iou-archief',
      'iou-feedback',
      'iou-gebruiksscenario',
      'logboek',
      'profiel',
      'project-updates',
      'projectteams',
      'rollen',
      'standaardplanning',
      'zaakmap-sjabloon',
    ]);
  });

  it('round-trips every phase page', () => {
    for (const p of RIP_PHASES) {
      expect(phaseCodeFromSectionId(phaseSectionId(p.code))).toBe(p.code);
      expect(onderdeelLabel(phaseSectionId(p.code))).toBe(p.code);
    }
    expect(phaseCodeFromSectionId('archief')).toBeUndefined();
    expect(onderdeelLabel('bestaat-niet')).toBeUndefined();
  });
});

describe('the place in the address', () => {
  it.each<BoardPlek>([
    { tab: 'taken' },
    { tab: 'project' },
    { tab: 'project', project: { nr: 'E2E 1&2' } },
    { tab: 'project', project: { nr: '24102', instanceId: 'pi-1' }, fase: 'R2.3' },
    { tab: 'overzicht', weergave: 'planning' },
    { tab: 'beheer', onderdeel: 'faseladder' },
    { tab: 'beheer', onderdeel: 'fase-r5-3' },
    { tab: 'beheer', taak: 'a1-b2' },
  ])('comes back as it went in: %o', (plek) => {
    expect(leesPlek(plekNaarSearch(plek))).toEqual(plek);
  });

  it('leaves out what it does not know, and what belongs to another tab', () => {
    expect(leesPlek('')).toEqual({ tab: 'taken' });
    expect(leesPlek('?tab=onzin&p=1')).toEqual({ tab: 'taken' });
    expect(leesPlek('?tab=project&p=1&fase=R9.9')).toEqual({
      tab: 'project',
      project: { nr: '1' },
    });
    expect(leesPlek('?tab=project&fase=R2.1')).toEqual({ tab: 'project' });
    expect(leesPlek('?tab=beheer&onderdeel=weg&p=1')).toEqual({ tab: 'beheer' });
    expect(leesPlek('?tab=overzicht&weergave=weg')).toEqual({ tab: 'overzicht' });
  });
});

it('names the role under the name', () => {
  expect(rolTekst(['infra-projectteam'])).toBe('Infra-projectteam');
  expect(rolTekst(['infra-projectteam', 'rip-projectleider'])).toBe('Projectleider');
  expect(rolTekst(['rip-manager-pb'])).toBe('Manager projectbeheersing');
  expect(rolTekst(['infra-beheerder'])).toBe('Beheerder');
  expect(rolTekst(['rip-beheerder', 'infra-beheerder'])).toBe('2 rollen');
});
