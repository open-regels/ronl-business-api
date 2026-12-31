// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { KeycloakUser } from '@ronl/shared';
import GebruikerMenu from './GebruikerMenu';

const toon = (user: Partial<KeycloakUser>) => {
  const acties = { onChangelog: vi.fn(), onLogout: vi.fn() };
  render(
    <>
      <GebruikerMenu user={user as KeycloakUser} {...acties} />
      <button type="button">elders</button>
    </>
  );
  return acties;
};
const uitloggen = () => screen.queryByRole('button', { name: 'Uitloggen' });

it('names the person as well as it can', () => {
  toon({ name: 'Test Persoon', roles: [] });
  toon({ preferred_username: 'test-infra' });
  toon({});
  for (const naam of [/^Test Persoon/, /^test-infra/, /^Medewerker/])
    expect(screen.getByRole('button', { name: naam })).toBeInTheDocument();
});

it('opens the changelog and closes, and logs out', async () => {
  const { onChangelog, onLogout } = toon({ name: 'Test Persoon', loa: 'hoog' });
  const knop = screen.getByRole('button', { name: /^Test Persoon/ });
  expect(uitloggen()).not.toBeInTheDocument();
  await userEvent.click(knop);
  expect(screen.getByText('LOA hoog')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Changelog' }));
  expect(onChangelog).toHaveBeenCalled();
  expect(uitloggen()).not.toBeInTheDocument();
  await userEvent.click(knop);
  await userEvent.click(uitloggen()!);
  expect(onLogout).toHaveBeenCalled();
});

it('closes on Escape, with the focus back on the name, and on a click elsewhere', async () => {
  toon({ name: 'Test Persoon' });
  const knop = screen.getByRole('button', { name: /^Test Persoon/ });
  await userEvent.click(knop);
  expect(screen.queryByText(/^LOA/)).not.toBeInTheDocument();
  screen.getByRole('button', { name: 'Changelog' }).focus();
  fireEvent.keyDown(document, { key: 'a' });
  expect(uitloggen()).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  expect(uitloggen()).not.toBeInTheDocument();
  expect(knop).toHaveFocus();
  await userEvent.click(knop);
  await userEvent.click(screen.getByRole('button', { name: 'elders' }));
  expect(uitloggen()).not.toBeInTheDocument();
});
