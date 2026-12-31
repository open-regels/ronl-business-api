// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProjectKiezer from './ProjectKiezer';
import type { BordProject } from '../../pages/infra-board/bord-project';

const project = (nr: string, instanceId?: string, projectleider = ''): BordProject => ({
  ref: { nr, ...(instanceId ? { instanceId } : {}) },
  naam: `Project ${nr}`,
  pos: { current: 'R2.1', state: 'loopt' },
  runs: [],
  sleutel: instanceId ?? null,
  team: {
    projectleider: projectleider ? { id: projectleider, naam: projectleider } : null,
    projectondersteuner: null,
  },
  plan: null,
});
const live = [project('1', 'pi-1', 'ik'), project('2', 'pi-2', 'ander')];

it('offers my projects, the other live ones and, apart from them, the examples', async () => {
  const onKies = vi.fn();
  render(
    <ProjectKiezer live={live} voorbeelden={[project('3')]} gebruikerId="ik" onKies={onKies} />
  );
  const kiezer = screen.getByRole('combobox', { name: 'Project' });
  expect(kiezer).toHaveDisplayValue('Kies een project');
  const inGroep = (naam: string) =>
    within(screen.getByRole('group', { name: naam }))
      .getAllByRole('option')
      .map((o) => o.textContent);
  expect(inGroep('Mijn projecten')).toEqual(['1 · Project 1']);
  expect(inGroep('Overige projecten')).toEqual(['2 · Project 2']);
  expect(inGroep('Voorbeeldprojecten')).toEqual(['3 · Project 3']);

  await userEvent.selectOptions(kiezer, '2 · Project 2');
  expect(onKies).toHaveBeenLastCalledWith({ nr: '2', instanceId: 'pi-2' });
  await userEvent.selectOptions(kiezer, '3 · Project 3');
  expect(onKies).toHaveBeenLastCalledWith({ nr: '3' });
});

it('shows the number of a linked project the lists do not have', () => {
  render(
    <ProjectKiezer
      gekozen={{ nr: '99999', instanceId: 'pi-9' }}
      live={live}
      voorbeelden={[]}
      gebruikerId={null}
      onKies={vi.fn()}
    />
  );
  expect(screen.getByRole('combobox', { name: 'Project' })).toHaveDisplayValue('99999');
});
