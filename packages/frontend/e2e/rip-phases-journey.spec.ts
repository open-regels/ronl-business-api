import { expect, test, type Page } from '@playwright/test';

import { loginAsMedewerker } from './helpers/auth';
import { watchForRateLimit } from './helpers/rate-limit';
import {
  deleteInstance,
  endEventsOf,
  finishPhase,
  liveCount,
  workPhase,
  type RouteAnswers,
} from './helpers/rip-journey';
import { isProductionTarget } from './helpers/target';

/**
 * RIP phases R2.3 and R3.1 to R6.1, each from start to end through the
 * Infra-board: start it for a project that finished the previous phase, work
 * every task, and see it land in Gereed. R2.1 has its own journey; R2.2 and
 * R2.4 are only shown (process-view.spec.ts).
 *
 * The routes are the ones Infra took when it tested project 30123 on ACC
 * (October and November 2026). `answers` holds only the choices that make the
 * route; every other choice is "ja", or the first one offered
 * (helpers/rip-journey.ts). `through` and `notThrough` name the tasks on
 * either side of those choices, so a route that quietly changes fails.
 *
 * None of these phases asks for a signature, so unlike R2.1 they run to the
 * end on ACC too.
 */
interface Journey {
  code: string;
  process: string;
  /** Which route this is, for a phase that has more than one. */
  route: string;
  /** The phase before this one, and the end event that leads here. */
  previous: { process: string; endEvent: string };
  answers: RouteAnswers;
  through: string[];
  notThrough: string[];
  /** The end event this route finishes on. */
  endEvent: string;
}

const R41 = {
  code: 'R4.1',
  process: 'RipR41Process',
  previous: { process: 'RipR32Process', endEvent: 'EndEvent_R41' },
};

const JOURNEYS: Journey[] = [
  {
    code: 'R2.3',
    process: 'RipR23Process',
    route: 'the raming is over the projectkrediet',
    previous: { process: 'RipR22Process', endEvent: 'EndEvent_VOGereed' },
    // No inkoopplan: with one, the task also asks for that document.
    answers: { projectkredietDekking: 'buiten', inkoopplanNodig: 'nee' },
    through: [
      'Task_OpstellenSskRaming', // the one task without a form
      'Task_OpstellenMemoProjectkrediet',
      'Task_BesluitenOverProjectkrediet',
    ],
    notThrough: [],
    endEvent: 'EndEvent_R24',
  },
  {
    code: 'R3.1',
    process: 'RipR31Process',
    route: 'everything approved at once',
    previous: { process: 'RipR24Process', endEvent: 'EndEvent_R31' },
    answers: {},
    through: ['Task_ToetsenBestek', 'Task_ToetsenInschrijfleidraad'],
    notThrough: ['Task_LatenAanpassenBestek'],
    endEvent: 'EndEvent_R32',
  },
  {
    code: 'R3.2',
    process: 'RipR32Process',
    route: 'the projectkrediet is refused',
    previous: { process: 'RipR31Process', endEvent: 'EndEvent_R32' },
    // Today a refused krediet runs on like a granted one: there is no gateway
    // after the decision. Infra reported that, and the model will change.
    answers: { projectramingBestekAkkoord: 'nee', besluitProjectkredietBestek: 'afgewezen' },
    through: [
      'Task_OpstellenMemoProjectkredietBestek',
      'Task_BesluitenOverProjectkredietBestek',
      'Task_VerwerkenProjectramingBestek',
    ],
    notThrough: ['Task_AanpassenConceptToezichtplan'],
    endEvent: 'EndEvent_R41',
  },
  {
    ...R41,
    route: 'an irregularity ends in a rejected bid',
    // Where Infra's first run stopped.
    answers: { onregelmatigheidNotaInlichtingen: 'ja' },
    through: ['Task_TerzijdeLeggenOnrechtmatigeInschrijving', 'Task_AfwijzenInschrijving'],
    notThrough: ['Task_ControlerenEenheidsprijzen'],
    endEvent: 'EndEvent_InschrijvingAfgewezen',
  },
  {
    ...R41,
    route: 'no irregularities, through to the award',
    // How Infra's second run went on, from the check of the unit prices.
    answers: {
      onregelmatigheidNotaInlichtingen: 'nee',
      onregelmatigheidEenheidsprijzen: 'nee',
      bpkvVanToepassing: 'nee',
    },
    through: ['Task_ControlerenEenheidsprijzen', 'Task_AfrondenInkoopprocedure'],
    notThrough: ['Task_AfwijzenInschrijving'],
    endEvent: 'EndEvent_Inkoopprocedure',
  },
  {
    code: 'R5.1',
    process: 'RipR51Process',
    route: 'with technical installations',
    previous: { process: 'RipR41Process', endEvent: 'EndEvent_Inkoopprocedure' },
    answers: { technischeInstallaties: 'ja' },
    through: ['Task_CommunicerenOverdrachtInstallatiedeel', 'Task_HoudenOverlegVgCoordinator'],
    notThrough: [],
    endEvent: 'EndEvent_StartWerkBuiten',
  },
  {
    code: 'R5.2',
    process: 'RipR52Process',
    route: 'one week, then ready',
    previous: { process: 'RipR51Process', endEvent: 'EndEvent_StartWerkBuiten' },
    // "nee" starts another week.
    answers: { werkGereed: 'ja' },
    through: ['Task_MeldenAfwijking', 'Task_Directievoering', 'Task_PlaatsenBriefInVisi'],
    notThrough: [],
    endEvent: 'EndEvent_R53',
  },
  {
    code: 'R5.3',
    process: 'RipR53Process',
    route: 'the oplevering is not approved',
    previous: { process: 'RipR52Process', endEvent: 'EndEvent_R53' },
    answers: { schouwType: 'oplevering', opleveringAkkoord: 'nee' },
    through: ['Task_UitvoerenOpleverschouwIntern', 'Task_VaststellenOpleveringschouw'],
    notThrough: [],
    endEvent: 'EndEvent_R52_RestpuntenOplevering',
  },
  {
    code: 'R5.4',
    process: 'RipR54Process',
    route: 'open restpunten, and over the krediet',
    previous: { process: 'RipR53Process', endEvent: 'EndEvent_R54_Oplevering' },
    answers: { restpuntenAkkoord: 'nee', kredietAanneemsom: 'buiten-krediet' },
    through: ['Task_VersturenKennisgevingSchorsing', 'Task_NotaConcerndirecteurEindafrekening'],
    notThrough: [],
    endEvent: 'EndEvent_R61',
  },
  {
    code: 'R6.1',
    process: 'RipR61Process',
    route: 'everything approved at once',
    previous: { process: 'RipR54Process', endEvent: 'EndEvent_R61' },
    answers: { overdrachtsverklaringAkkoord: 'ja' },
    through: ['Task_AccorderenDechargedossier', 'Task_LatenSluitenProjectmap'],
    notThrough: [],
    endEvent: 'EndEvent_EindeProces',
  },
];

/** Opens the Faseladder; its live counts are read again on the way in. */
async function openFaseladder(page: Page): Promise<void> {
  await page.locator('.v2-tabs button', { hasText: 'Mijn dag' }).first().click();
  const counts = page.waitForResponse(
    (r) => r.url().includes('/rip/phases/counts') && r.request().method() === 'GET',
    { timeout: 30_000 }
  );
  await page.locator('.v2-tabs button', { hasText: 'Beheer' }).first().click();
  await page.locator('.v2-rail button', { hasText: 'Faseladder' }).first().click();
  await expect(page.getByRole('heading', { name: 'Faseladder' })).toBeVisible();
  await counts;
}

/** Opens a phase's own page, from anywhere on the board. */
async function openPhase(page: Page, code: string): Promise<void> {
  await openFaseladder(page);
  await page.locator('.v2-rail button', { hasText: code }).first().click();
  await expect(page.locator('.pb-h1 .pb-phase-chip')).toHaveText(code);
}

test.describe('RIP phases after R2.1', () => {
  // A few hundred requests in a row; production allows 100 a minute (#310).
  test.skip(isProductionTarget, 'too many requests for the rate limit of production');

  let rateLimit: ReturnType<typeof watchForRateLimit>;
  let instances: string[] = [];

  test.beforeEach(({ page }) => {
    instances = [];
    rateLimit = watchForRateLimit(page);
  });

  test.afterEach(async () => {
    // Pass or fail: a finished instance left behind counts in Gereed for good.
    for (const id of instances) await deleteInstance(id);
    const throttled = rateLimit.hit();
    if (throttled) throw new Error(throttled);
  });

  for (const journey of JOURNEYS) {
    test(`${journey.code}: ${journey.route}`, async ({ page }) => {
      test.setTimeout(10 * 60_000); // up to 26 forms, each a round trip to the engine

      const stamp = Date.now().toString(36).toUpperCase();
      const project = {
        businessKey: `flevoland-e2e-${journey.code}-${stamp}`,
        number: `E2E-${journey.code}-${stamp}`,
        name: `E2E — ${journey.code} journey (test, safe to delete)`,
      };
      instances.push(await finishPhase(journey.previous, project));

      await loginAsMedewerker(page, 'test-infra-flevoland', 'test123');

      // ── start it from its own page, for the project that is ready ───────
      await openPhase(page, journey.code);
      const ready = page.locator('.pb-ready-list li', { hasText: project.number });
      await expect(ready, 'a project that finished the previous phase can start').toBeVisible({
        timeout: 30_000,
      });
      await ready.getByRole('checkbox').check();

      const started = page.waitForResponse(
        (r) =>
          r.url().includes(`/process/${journey.process}/start`) && r.request().method() === 'POST'
      );
      await page
        .locator('.pb-starten-main button.v2-btn', { hasText: `${journey.code} starten` })
        .click();
      const { data } = (await (await started).json()) as {
        data?: { businessKey?: string; processInstanceId?: string };
      };
      const instanceId = data?.processInstanceId;
      expect(instanceId, `${journey.code} started`).toBeTruthy();
      instances.push(instanceId!);
      expect(data?.businessKey, 'the phase carries the project on').toBe(project.businessKey);
      await expect(page.getByText('1 proces(sen) gestart.')).toBeVisible();
      await expect(ready, 'a started project is no longer ready to start').toHaveCount(0);

      // ── work it to the end ──────────────────────────────────────────────
      const worked = await workPhase(page, instanceId!, project.number, journey.answers);

      const route = `worked: ${worked.join(' | ')}`;
      expect(worked, route).toEqual(expect.arrayContaining(journey.through));
      expect(
        worked.filter((t) => journey.notThrough.includes(t)),
        route
      ).toEqual([]);
      expect(await endEventsOf(instanceId!), route).toContain(journey.endEvent);

      // ── and it counts as finished ───────────────────────────────────────
      // By the project itself rather than by a difference in the counts: other
      // people's projects finish phases on a shared engine too.
      await openFaseladder(page);
      await expect
        .poll(() => liveCount(page, new RegExp(`^\\s*${journey.code} `), 'gereed'), {
          timeout: 20_000,
        })
        .toBeGreaterThan(0);
      await openPhase(page, journey.code);
      await page.locator('.pb-tabs button', { hasText: 'Gereed' }).first().click();
      await expect(
        page.locator('.pb-instance-table tbody tr', { hasText: project.number })
      ).toBeVisible({ timeout: 20_000 });
    });
  }
});
