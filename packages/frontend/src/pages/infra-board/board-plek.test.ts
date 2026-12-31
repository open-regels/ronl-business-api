import { expect, it } from 'vitest';
import { leesPlek, plekNaarSearch, type BoardPlek } from './board-plek';

it.each<BoardPlek>([
  { tab: 'taken' },
  { tab: 'project', project: { nr: '1', instanceId: 'pi' }, fase: 'R2.3' },
  // Verkenning has no sub-phases, so the main phase itself is what is chosen.
  { tab: 'project', project: { nr: '1' }, fase: 'R1' },
  { tab: 'overzicht', weergave: 'planning' },
  { tab: 'beheer', onderdeel: 'archief' },
])('the address keeps %o', (plek) => {
  expect(leesPlek(plekNaarSearch(plek))).toEqual(plek);
});

it('leaves out what does not exist', () => {
  // A main phase with sub-phases is no choice by itself.
  for (const fase of ['R2', 'R9.9'])
    expect(leesPlek(`?tab=project&p=1&fase=${fase}`)).toEqual({
      tab: 'project',
      project: { nr: '1' },
    });
  expect(leesPlek('?tab=project&fase=R2.1')).toEqual({ tab: 'project' });
  expect(leesPlek('?tab=beheer&onderdeel=nee')).toEqual({ tab: 'beheer' });
  expect(leesPlek('?tab=nee')).toEqual({ tab: 'taken' });
});
