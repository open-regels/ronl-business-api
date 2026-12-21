// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { KeycloakUser } from '@ronl/shared';
import { structuur28103 as structuur } from '../../pages/infra-board/zaakmap-28103.testdata';
import ZaakmapSjabloonPagina from './ZaakmapSjabloonPagina';

const api = vi.hoisted(() => ({ zaakmapSjabloon: vi.fn(), bewaarZaakmapSjabloon: vi.fn() }));
vi.mock('../../services/api', () => ({ businessApi: { rip: api } }));

const versie = (n: number, s = structuur) => ({
  success: true,
  data: { versie: n, door: 'a', opmerking: '', createdAt: '2026-12-21T09:00:00Z', structuur: s },
});
const met = (...roles: string[]) => ({ roles }) as unknown as KeycloakUser;
const beheerder = met('infra-projectteam', 'infra-zaakmap-beheer');

const knop = (name: string | RegExp) => screen.getByRole('button', { name });
const paneel = () => within(screen.getByRole('complementary', { name: 'Details' }));
/** A template's card in the diagram; its name goes on with where it is used. */
const kaart = (begin: string) =>
  within(screen.getByRole('group', { name: 'Takkendiagram van de zaakmap' })).queryByRole(
    'button',
    {
      name: (naam) => naam.startsWith(begin),
    }
  );
const onUnsavedChange = vi.fn();

async function openPagina(user: KeycloakUser | null = beheerder) {
  const view = render(<ZaakmapSjabloonPagina user={user} onUnsavedChange={onUnsavedChange} />);
  await screen.findByText(/^Sjabloon v/);
  return view;
}
async function bewerk() {
  await openPagina();
  await userEvent.click(knop('✎ Structuur bewerken'));
}
/** `userEvent.type` renders 80 cards per key; one change event is enough here. */
const vul = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => {
  api.zaakmapSjabloon.mockResolvedValue(versie(1));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('looking at the template', () => {
  it('shows the diagram and the totals', async () => {
    await openPagina();
    expect(screen.getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();
    for (const [label, n] of [
      ['hoofdmappen', '8'],
      ['submappen', '52'],
      ['sjablonen gekoppeld', '22'],
      ['map door Infra genoemd', '4'],
    ]) {
      expect(paneel().getByText(label).parentElement).toHaveTextContent(n);
    }
    expect(paneel().getByRole('button', { name: /2640968/ })).toBeInTheDocument();
    expect(paneel().getByText(/Er is geen map 40/)).toBeInTheDocument();
    expect(knop('Opslaan als v2')).toBeDisabled();
  });

  it('shows a folder, its template, and the way back', async () => {
    await openPagina();
    await userEvent.click(knop('26 Raming (kosten)'));
    expect(paneel().getByText('[projectnr]-26 Raming (kosten)')).toBeInTheDocument();
    await userEvent.click(paneel().getByRole('button', { name: /2591295/ }));
    expect(paneel().getByText('map door Infra genoemd')).toBeInTheDocument();
    await userEvent.click(paneel().getByRole('button', { name: '[projectnr]-26 Raming (kosten)' }));
    expect(paneel().getByText('Gekoppelde sjablonen')).toBeInTheDocument();
    await userEvent.click(knop('Details sluiten'));
    expect(paneel().getByText('Overzicht')).toBeInTheDocument();
  });

  it('shows a template without a folder', async () => {
    await openPagina();
    await userEvent.click(paneel().getByRole('button', { name: /2640968/ }));
    expect(paneel().getByText('Geen map')).toBeInTheDocument();
  });

  it('folds and unfolds, turns the diagram, and hides the templates', async () => {
    await openPagina();
    expect(screen.queryByRole('button', { name: '01 Quickscan' })).toBeNull();
    const vouw = knop('Uitklappen: Verkenningen');
    expect(vouw).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(vouw);
    expect(knop('01 Quickscan')).toBeInTheDocument();
    await userEvent.click(knop('Inklappen: Verkenningen'));
    expect(screen.queryByRole('button', { name: '01 Quickscan' })).toBeNull();

    await userEvent.click(knop('Alles uitklappen'));
    expect(knop('63-100-130 Aandachtspunten t.a.v. uitvoering')).toBeInTheDocument();
    await userEvent.click(knop('Boven → onder'));
    expect(knop('Boven → onder')).toHaveAttribute('aria-pressed', 'true');

    expect(kaart('2591295 Projectraming')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Sjablonen tonen' }));
    expect(kaart('2591295 Projectraming')).toBeNull();
    await userEvent.click(knop('Alles inklappen'));
    expect(screen.queryByRole('button', { name: '11 Projectplan - PSU - PvA' })).toBeNull();
  });

  it.each([[met('infra-projectteam')], [null]])(
    'cannot be changed without the role',
    async (user) => {
      await openPagina(user);
      expect(screen.getByText(/Aanpassen kan met de rol/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '✎ Structuur bewerken' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Opslaan als/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Terugzetten/ })).toBeNull();
    }
  );

  it('says when it cannot be loaded, and tries again', async () => {
    api.zaakmapSjabloon.mockRejectedValueOnce(new Error('network'));
    render(<ZaakmapSjabloonPagina user={beheerder} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('kon niet worden geladen');
    api.zaakmapSjabloon.mockResolvedValueOnce({ success: false, error: { code: 'X' } });
    await userEvent.click(knop('Opnieuw proberen'));
    expect(await screen.findByRole('alert')).toHaveTextContent('kon niet worden geladen');
    await userEvent.click(knop('Opnieuw proberen'));
    expect(await screen.findByText('Sjabloon v1')).toBeInTheDocument();
  });

  it('says when the organisation has no template', async () => {
    api.zaakmapSjabloon.mockResolvedValue({
      success: false,
      error: { code: 'ZAAKMAP_SJABLOON_ONBEKEND', message: '' },
    });
    render(<ZaakmapSjabloonPagina user={beheerder} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('nog geen zaakmap-sjabloon');
  });
});

describe('changing the template', () => {
  it('never offers to change or delete the root', async () => {
    await bewerk();
    await userEvent.click(knop('[projectnr] Zaakmap'));
    expect(paneel().queryByRole('textbox')).toBeNull();
    expect(paneel().queryByRole('button', { name: /Map verwijderen/ })).toBeNull();
    expect(paneel().getByRole('button', { name: '+ Submap toevoegen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Verwijder map .*Zaakmap/ })).toBeNull();
  });

  it('renames a folder on its card and in the panel, and counts one change', async () => {
    await bewerk();
    const naam = screen.getByRole('textbox', { name: 'Naam map 13' });
    fireEvent.focus(naam);
    vul(naam, 'Directieraad');
    expect(screen.getByText('1 wijziging niet opgeslagen')).toBeInTheDocument();
    expect(onUnsavedChange).toHaveBeenLastCalledWith(true);
    vul(paneel().getByRole('textbox', { name: 'Naam' }), 'Directie');
    vul(paneel().getByRole('textbox', { name: 'Code' }), '19');
    expect(paneel().getByText('[projectnr]-19 Directie')).toBeInTheDocument();
    vul(paneel().getByRole('textbox', { name: 'Code' }), '13');
    expect(screen.getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();
    expect(onUnsavedChange).toHaveBeenLastCalledWith(false);
  });

  it('adds a subfolder with the next code, ready to be named', async () => {
    await bewerk();
    await userEvent.click(knop('Submap toevoegen onder Directie'));
    const nieuw = screen.getByRole('textbox', { name: 'Naam map 13-010' });
    await waitFor(() => expect(nieuw).toHaveFocus());
    expect(nieuw.closest('.zm-card')).toHaveClass('nieuw');
  });

  it('asks before deleting a folder that holds templates', async () => {
    await bewerk();
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await userEvent.click(knop('Verwijder map 63 Werken'));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('De 6 gekoppelde'));
    expect(screen.getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();

    await userEvent.click(knop('Verwijder map 63 Werken'));
    expect(screen.getByText('1 wijziging niet opgeslagen')).toBeInTheDocument();
    expect(paneel().getByText('Sjablonen zonder map')).toHaveTextContent('7');
    expect(screen.getByRole('complementary', { name: 'Details' })).toHaveFocus();
  });

  it('deletes an empty folder without asking', async () => {
    await bewerk();
    fireEvent.focus(screen.getByRole('textbox', { name: 'Naam map 00' }));
    await userEvent.click(
      paneel().getByRole('button', { name: 'Map verwijderen (met 2 submappen)' })
    );
    expect(window.confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Naam map 00' })).toBeNull();
  });

  it('links, unlinks, adds and deletes templates in a folder', async () => {
    await bewerk();
    fireEvent.focus(screen.getByRole('textbox', { name: 'Naam map 13' }));
    const kies = paneel().getByRole('combobox', { name: 'Sjabloon koppelen' });
    expect(within(kies).getByText('2640968 · Inkoopplan (zonder map)')).toBeInTheDocument();
    await userEvent.selectOptions(kies, '2640968');
    await userEvent.click(knop('Koppelen'));
    expect(kaart('2640968 Inkoopplan')).toBeInTheDocument();
    await userEvent.click(knop('Ontkoppelen: sjabloon 2640968 Inkoopplan'));
    expect(kaart('2640968 Inkoopplan')).toBeNull();
    expect(screen.getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();

    const nummer = paneel().getByRole('textbox', { name: 'Ander eDOCS-sjabloon' });
    vul(paneel().getByRole('textbox', { name: 'Naam sjabloon' }), 'Besluitformulier');
    vul(nummer, '2591295');
    expect(paneel().getByText(/staat al in de lijst/)).toBeInTheDocument();
    expect(knop('Toevoegen')).toBeDisabled();
    vul(nummer, 'nr 123456');
    await userEvent.click(knop('Toevoegen'));
    expect(screen.getByText('1 wijziging niet opgeslagen')).toBeInTheDocument();
    await userEvent.click(knop('Verwijderen: sjabloon 123456 Besluitformulier'));
    expect(screen.getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();
  });

  it('changes every field of a template, and deletes it', async () => {
    await bewerk();
    await userEvent.click(kaart('2591295 Projectraming')!);
    vul(paneel().getByRole('textbox', { name: 'eDOCS-nummer' }), '99x');
    vul(paneel().getByRole('textbox', { name: 'Naam' }), 'Raming');
    vul(paneel().getByRole('textbox', { name: /Gebruikt in/ }), 'R2.3');
    await userEvent.selectOptions(paneel().getByRole('combobox', { name: 'Map' }), '13 Directie');
    await userEvent.selectOptions(
      paneel().getByRole('combobox', { name: 'Status van de map' }),
      'voorstel'
    );
    expect(kaart('99 Raming')).toBeInTheDocument();
    await userEvent.selectOptions(paneel().getByRole('combobox', { name: 'Map' }), 'Geen map');
    expect(kaart('99 Raming')).toBeNull();
    expect(screen.getByText('1 wijziging niet opgeslagen')).toBeInTheDocument();
    await userEvent.click(knop('Sjabloon verwijderen uit de zaakmap'));
    expect(paneel().getByText('Overzicht')).toBeInTheDocument();

    await userEvent.click(knop('Verwijder sjabloon 3325975 PSU-presentatie'));
    expect(screen.getByText('2 wijzigingen niet opgeslagen')).toBeInTheDocument();
  });
});

describe('saving', () => {
  const wijzigNaam = () =>
    vul(screen.getByRole('textbox', { name: 'Naam map 13' }), 'Directieraad');

  it('makes the next version', async () => {
    const nieuw = {
      ...structuur,
      mappen: structuur.mappen.map((m) => (m.code === '13' ? { ...m, naam: 'Directieraad' } : m)),
    };
    api.bewaarZaakmapSjabloon.mockResolvedValue(versie(2, nieuw));
    await bewerk();
    wijzigNaam();
    await userEvent.click(knop('Opslaan als v2'));
    expect(api.bewaarZaakmapSjabloon).toHaveBeenCalledWith(nieuw, 1);
    expect(await screen.findByText('Sjabloon v2')).toBeInTheDocument();
    expect(screen.getByText(/lopende projecten houden hun zaakmap/)).toBeInTheDocument();
    expect(screen.getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();
    expect(knop('Opslaan als v3')).toBeDisabled();
  });

  it('takes its message away after a while', async () => {
    api.bewaarZaakmapSjabloon.mockResolvedValue(versie(2));
    await bewerk();
    wijzigNaam();
    vi.useFakeTimers();
    try {
      fireEvent.click(knop('Opslaan als v2'));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(screen.getByText(/v2 opgeslagen/)).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(7000));
      expect(screen.queryByText(/v2 opgeslagen/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [structuur.mappen.find((m) => m.code === '26')!.id, 'Code'],
    ['2591295', 'eDOCS-nummer'],
  ])('opens the item the server refuses (%s)', async (item, veld) => {
    api.bewaarZaakmapSjabloon.mockResolvedValue({
      success: false,
      error: { code: 'ZAAKMAP_CODE', message: 'Code 26 komt vaker voor.' },
      item,
    });
    await bewerk();
    wijzigNaam();
    await userEvent.click(knop('Opslaan als v2'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Code 26 komt vaker voor.');
    expect(paneel().getByRole('textbox', { name: veld })).toBeInTheDocument();
    expect(screen.getByText('1 wijziging niet opgeslagen')).toBeInTheDocument();
  });

  it('keeps the changes when someone else saved first, and can load theirs', async () => {
    api.bewaarZaakmapSjabloon.mockResolvedValue({
      success: false,
      error: { code: 'ZAAKMAP_VERSIE_VEROUDERD', message: 'Intussen gewijzigd.' },
    });
    await bewerk();
    wijzigNaam();
    await userEvent.click(knop('Opslaan als v2'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Intussen gewijzigd.');
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await userEvent.click(knop('Nieuwste versie laden'));
    expect(screen.getByText('1 wijziging niet opgeslagen')).toBeInTheDocument();
    api.zaakmapSjabloon.mockResolvedValue(versie(2));
    await userEvent.click(knop('Nieuwste versie laden'));
    expect(await screen.findByText('Sjabloon v2')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    () => Promise.reject(new Error('network')),
    () => Promise.resolve({ success: false, error: { code: 'X', message: 'internal detail' } }),
  ])('says that nothing was saved when it fails', async (antwoord) => {
    api.bewaarZaakmapSjabloon.mockImplementation(antwoord);
    await bewerk();
    wijzigNaam();
    await userEvent.click(knop('Opslaan als v2'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Je wijzigingen staan er nog.');
    expect(knop('Opslaan als v2')).toBeEnabled();
  });

  it('warns before the browser leaves, only while something is unsaved', async () => {
    await bewerk();
    const weg = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(weg()).toBe(true);
    wijzigNaam();
    expect(weg()).toBe(false);
  });
});

describe('going back to 28103', () => {
  it('puts version 1 in the editor, to be saved as a new version', async () => {
    const v3 = { ...structuur, mappen: structuur.mappen.filter((m) => m.code !== '80') };
    api.zaakmapSjabloon.mockImplementation((v?: number) =>
      Promise.resolve(v === 1 ? versie(1) : versie(3, v3))
    );
    await openPagina();
    await userEvent.click(knop('Terugzetten naar 28103'));
    expect(await screen.findByText('1 wijziging niet opgeslagen')).toBeInTheDocument();
    expect(knop('80 Evaluatie')).toBeInTheDocument();
    expect(knop('Opslaan als v4')).toBeEnabled();

    vi.mocked(window.confirm).mockReturnValueOnce(false);
    api.zaakmapSjabloon.mockClear();
    await userEvent.click(knop('Terugzetten naar 28103'));
    expect(api.zaakmapSjabloon).not.toHaveBeenCalled();
  });

  it('says when version 1 cannot be loaded', async () => {
    await openPagina();
    api.zaakmapSjabloon.mockResolvedValue({ success: false });
    await userEvent.click(knop('Terugzetten naar 28103'));
    expect(await screen.findByRole('alert')).toHaveTextContent('28103 kon niet worden geladen');
  });
});

describe('the preview of an R2.1 start', () => {
  it('shows the case folder of a project, and keeps nothing', async () => {
    await openPagina(met('infra-projectteam'));
    const opener = knop('Bekijk als R2.1-start →');
    await userEvent.click(opener);
    const dialoog = within(screen.getByRole('dialog', { name: /^28103 · Houtribweg/ }));
    expect(dialoog.getByText(/sjabloon v1\./)).toBeInTheDocument();
    await userEvent.click(dialoog.getByRole('button', { name: '✎ Structuur bewerken' }));
    await userEvent.click(dialoog.getByRole('button', { name: 'Verwijder map 00 Verkenningen' }));
    expect(dialoog.queryByRole('textbox', { name: 'Naam map 00' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
    expect(knop('00 Verkenningen')).toBeInTheDocument();
  });

  it('includes changes that are not saved yet', async () => {
    await bewerk();
    vul(screen.getByRole('textbox', { name: 'Naam map 13' }), 'Directieraad');
    await userEvent.click(knop('Bekijk als R2.1-start →'));
    const dialoog = within(screen.getByRole('dialog'));
    expect(dialoog.getByText(/je wijzigingen die nog niet/)).toBeInTheDocument();
    expect(dialoog.getByRole('button', { name: '13 Directieraad' })).toBeInTheDocument();
    await userEvent.click(dialoog.getAllByRole('button', { name: 'Voorbeeld sluiten' })[1]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
