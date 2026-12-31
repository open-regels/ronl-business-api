import { expect, test } from '@playwright/test';
import { loginAsMedewerker } from './helpers/auth';
import {
  beheerItem,
  infraTabs,
  openBeheer,
  openInfraTab,
  openPhaseFromFaseladder,
} from './helpers/infra-board';
import { watchForRateLimit } from './helpers/rate-limit';

/**
 * The infra board, driven end to end against the running stack.
 *
 * The board had no E2E cover at all. That is a gap rather than a decision: it
 * has the same shape as the PA cockpit — a section router, a command palette,
 * panels reading through hooks — and so the same exposure to the class of
 * defect the PA work turned up repeatedly. Those were not logic errors. A
 * saved write that was a bare `return;`, a confirm that built an object and
 * discarded it, a panel hardcoded to empty, a resource fetched once at mount.
 * Every one passed its component tests, because a component test mocks the
 * very seam that broke.
 *
 * ── What this spec deliberately does NOT assert ──────────────────────────
 *
 * Any number on this board. Unlike the PA cockpit, the infra board has no
 * mock/live switch: it *blends* the two, on the overview and on Faseladder. So
 * the numbers move with Operaton state — which the caseworker and zorgtoeslag
 * journeys in this same suite actively mutate.
 *
 * Asserting a count here would be asserting the mood of a shared engine. What
 * is left is still worth having, and is what the board is actually made of:
 * every tab reaches its own surface, every catalogued phase has a row in
 * Faseladder that opens, every section renders real content rather than an empty
 * shell, and a full sweep produces no failed request and no console error.
 *
 * That last pair is doing more work than it looks. The board is read-only —
 * `infra.api` exports only `use*` readers, no writer — so there is no state
 * change to assert survives a reload. What can break is a panel that renders
 * nothing, a hook wired to an endpoint that 500s, or a section that throws;
 * none of which a mocked component test can see, and all of which this catches.
 */

/**
 * The twelve RIP phases, written out rather than imported from
 * `rip-phases.catalog`.
 *
 * Deliberate: Faseladder is *built from* that catalogue, so asserting the UI
 * matches it proves nothing — both sides move together and the test passes
 * whatever the catalogue says. An earlier version of this spec did exactly
 * that. It was caught by renaming R6.1 to a phase that cannot exist and
 * watching the test pass anyway, which is the same trap `expectMockNamesRealExports`
 * carries a warning about.
 *
 * This list is a second, independent statement of the RIP model. If the
 * catalogue changes, this fails and someone has to agree the change was
 * intended — which is the point.
 */
const PHASE_CODES = [
  'R2.1',
  'R2.2',
  'R2.3',
  'R2.4',
  'R3.1',
  'R3.2',
  'R4.1',
  'R5.1',
  'R5.2',
  'R5.3',
  'R5.4',
  'R6.1',
] as const;

let rateLimit: ReturnType<typeof watchForRateLimit>;

test.describe('Infra board', () => {
  test.beforeEach(async ({ page }) => {
    rateLimit = watchForRateLimit(page);
    await loginAsMedewerker(page, 'test-infra-flevoland', 'test123');
    await expect(infraTabs(page).filter({ hasText: 'Mijn taken' })).toBeVisible();
  });

  test.afterEach(() => {
    // Sweeping every section costs a lot of requests, so this suite is the
    // most likely in the repo to run into the API budget. A throttled run is
    // not a valid run; without this it would surface as an empty panel.
    const throttled = rateLimit.hit();
    if (throttled) throw new Error(throttled);
  });

  test('opens on Mijn taken with all four tabs available', async ({ page }) => {
    await expect(infraTabs(page)).toHaveText([
      '1. Mijn taken',
      '2. Mijn projecten',
      '3. Projectenoverzicht',
      '4. Beheer',
    ]);

    // Landing surface, not a blank shell behind a spinner.
    await expect(page.getByRole('heading', { name: 'Mijn taken' })).toBeVisible();
  });

  test('each tab reaches its own surface, and the back button returns', async ({ page }) => {
    await openInfraTab(page, 'Projectenoverzicht');
    await expect(page.getByRole('heading', { name: 'Projecten', exact: true })).toBeVisible();

    await openInfraTab(page, 'Mijn projecten');
    await expect(page.getByRole('combobox', { name: 'Project' })).toBeVisible();

    await openInfraTab(page, 'Beheer');
    await expect(page.getByRole('heading', { name: 'Beheer', exact: true })).toBeVisible();

    // Returning must re-render Mijn taken rather than leave Beheer's panel up.
    await openInfraTab(page, 'Mijn taken');
    await expect(page.getByRole('heading', { name: 'Mijn taken' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Beheer', exact: true })).toHaveCount(0);

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Beheer', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/tab=beheer/);
  });

  test('Faseladder carries all twelve RIP phases, and each opens its own detail', async ({
    page,
  }) => {
    test.slow(); // twelve navigations against a live engine

    // No thirteenth, and no phase quietly dropped: exactly these twelve.
    await openBeheer(page, 'Faseladder');
    await expect(page.getByRole('heading', { name: 'Faseladder' })).toBeVisible();
    const names = await page.locator('.pb-faseladder-table tbody button').allInnerTexts();
    expect(names.map((n) => n.trim().split(' ')[0])).toEqual([...PHASE_CODES]);

    // The status chip beside the code ("Gedeployed" / "In ontwerp") is
    // deliberately not asserted: it reflects which BPMNs happen to be deployed.
    for (const code of PHASE_CODES) {
      await openBeheer(page, 'Faseladder');
      await openPhaseFromFaseladder(page, code);
    }
  });

  test('every account, IOU and hulpmiddelen section renders real content', async ({ page }) => {
    test.slow();

    // Anchors chosen to be recognisable but not brittle — a word the section
    // exists to show, rather than a full sentence of copy.
    const sections: Array<{ item: string; anchor: RegExp }> = [
      { item: 'Project-updates', anchor: /Project-updates/i },
      { item: 'Profiel', anchor: /PERSOONLIJKE GEGEVENS/i },
      { item: 'Rollen & rechten', anchor: /TOEGEWEZEN ROLLEN/i },
      { item: 'Gebruiksscenario indienen', anchor: /Gebruiksscenario/i },
      { item: 'Feedback geven', anchor: /Feedback/i },
      { item: 'Actieve zaken', anchor: /Actieve zaken/i },
      { item: 'Afgesloten zaken', anchor: /Archief/i },
      { item: 'Gereedschap', anchor: /CPSV Editor/i },
    ];

    for (const { item, anchor } of sections) {
      await openBeheer(page, item);
      await expect(page.locator('main'), `${item} rendered nothing`).toContainText(anchor, {
        timeout: 15_000,
      });
    }
  });

  test('the RIP archive opens from its own entry, not the IOU one', async ({ page }) => {
    await openInfraTab(page, 'Beheer');
    await expect(beheerItem(page, 'Afgesloten zaken')).toBeVisible();
    await beheerItem(page, 'Archief').click();
    await expect(page).toHaveURL(/onderdeel=archief/);
    await expect(page.locator('main .ib-bestaand')).not.toHaveText('');
  });

  test('the case folder template opens from Beheer with its live structure', async ({ page }) => {
    await openBeheer(page, 'Zaakmap-sjabloon');
    await expect(page.getByRole('heading', { name: 'Zaakmap-sjabloon' })).toBeVisible();
    // The root and at least one main folder: the names and the version can be edited.
    await expect(page.getByRole('button', { name: '[projectnr] Zaakmap' })).toBeVisible();
    await expect(page.locator('.zm-card')).not.toHaveCount(1);
    await page.getByRole('button', { name: 'Bekijk als R2.1-start →' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a full sweep produces no failed request and no console error', async ({ page }) => {
    test.slow();

    const failed: string[] = [];
    const errors: string[] = [];
    page.on('response', (r) => {
      // 429 is reported by the afterEach tripwire with a better message.
      if (r.status() >= 400 && r.status() !== 429) {
        failed.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
      }
    });
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 200));
    });

    for (const tab of ['Mijn taken', 'Mijn projecten', 'Projectenoverzicht', 'Beheer'] as const) {
      await openInfraTab(page, tab);
      await expect(page.locator('main')).not.toHaveText('');
    }
    const labels = await page.locator('.ib-more button').allInnerTexts();
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      await openBeheer(page, label.trim());
      await expect(page.locator('main .ib-panel').first()).not.toHaveText('');
    }
    await openBeheer(page, 'Faseladder');
    for (const code of PHASE_CODES) {
      await openPhaseFromFaseladder(page, code);
      await openBeheer(page, 'Faseladder');
    }

    expect(failed, `failed requests during the sweep: ${failed.join(', ')}`).toEqual([]);
    expect([...new Set(errors)], 'console errors during the sweep').toEqual([]);
  });

  test('the command palette jumps straight to a section', async ({ page }) => {
    await page.getByRole('button', { name: /Zoek project of taak/ }).click();

    const input = page.getByPlaceholder('Zoek project of taak');
    await expect(input).toBeVisible();
    await input.fill('Faseladder');

    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Faseladder' })).toBeVisible();
    await expect(input).toHaveCount(0);
  });
});
