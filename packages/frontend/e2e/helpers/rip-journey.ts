import { expect, type Page } from '@playwright/test';

import { recordPendingCleanup } from './operaton-cleanup';
import { OPERATON_URL, operatonFetch } from './target';

/**
 * Working a RIP phase through the Infra-board, shared by the R2.1 journey and
 * the journeys of the later phases (rip-phases-journey.spec.ts).
 *
 * The later phases are filled in from the form each task actually shows: the
 * required fields come from the schema the page itself receives, and a route
 * only names the answers that choose a branch. A form that gains a field or is
 * translated therefore needs no change here.
 */

const OPERATON = OPERATON_URL;
const TEXT = 'E2E — automated run';

/** How to fill one form-js field, keyed by the field id in the .form file. */
export type Field =
  | { id: string; kind: 'text'; value: string }
  | { id: string; kind: 'datetime' }
  | { id: string; kind: 'select'; option: RegExp }
  | { id: string; kind: 'radio'; option: RegExp }
  | { id: string; kind: 'check' };

/**
 * Fills one form-js field.
 *
 * Every id is matched with "ends with" because form-js prefixes a random
 * per-render token: `fjs-form-<token>-Field_ProjectNumber`. Selects need the
 * separate `-display` element — the labelled input is a visually hidden,
 * zero-size value holder that cannot be clicked. Both quirks are the same ones
 * documented in caseworker-journey.spec.ts.
 */
export async function fillField(page: Page, field: Field) {
  const input = page.locator(`[id$="-${field.id}"]`).first();

  switch (field.kind) {
    case 'text':
      // form-js stores typed text after 300 ms, or when the field loses focus,
      // and a form that draws again before that puts the stored value back: an
      // empty field. It draws once more just after it appears, which is when a
      // test fills in the first field. So leave the field at once, and check
      // that the text is still there.
      await expect(async () => {
        await input.fill(field.value);
        await input.blur();
        await expect(input).toHaveValue(field.value, { timeout: 1_000 });
      }, `"${field.id}" keeps the text typed into it`).toPass({ timeout: 15_000 });
      return;
    case 'datetime': {
      // Typing into a form-js datetime is unreliable: the input is a flatpickr
      // whose id gets a `-date` suffix, it expects mm/dd/yyyy, and a filled
      // value is not necessarily committed to form state — the field then
      // submits empty and validation blocks with no error rendered anywhere,
      // which showed up as a run that stalled on a form that looked complete.
      // Clicking a day is what flatpickr actually commits. Today always exists
      // and is always valid, and no field here constrains which date it is.
      const container = page
        .locator('.fjs-form-field')
        .filter({ has: page.locator(`[id$="-${field.id}-date"]`) })
        .first();
      await container.locator('input.flatpickr-input').click();
      await container.locator('.flatpickr-day.today').first().click();
      return;
    }
    case 'check':
      await input.check();
      return;
    case 'select':
      // The visible trigger is `-display`; the labelled input is a
      // visually-hidden value holder that cannot be clicked. Options are plain
      // divs — form-js gives them no `option` role, so getByRole finds nothing
      // and the click hangs until the test times out.
      await page.locator(`[id$="-${field.id}-display"]`).first().click();
      await page.locator('.fjs-dropdownlist-item', { hasText: field.option }).first().click();
      return;
    case 'radio':
      await page.getByRole('radio', { name: field.option }).first().check();
      return;
  }
}

/**
 * Gives the task what it asks for from eDOCS, when it asks for anything: a
 * document to link, the key figures of that document, and the kredietcheck.
 * Call it once the form is there, because the form appears only after the
 * documents are read; a task without the block then asks for none.
 *
 * Picks from the projectmap when that lists a document, so a run adds nothing
 * to eDOCS. Otherwise it uploads a small text file, which a project without a
 * projectmap needs. Against a live eDOCS that file stays in its library.
 *
 * A document the form says is not needed (an optional one) is left alone, so
 * for a task with one of those the form must be filled in first.
 */
export async function completeTaskDocuments(
  page: Page,
  name: string,
  krediet: 'binnen' | 'buiten' = 'binnen'
): Promise<void> {
  const block = page.locator('.ripdoc-task');
  if ((await block.count()) === 0) return;

  const docs = block.locator('.ripdoc-doc:not(.ripdoc-kc)');
  for (let i = 0; i < (await docs.count()); i++) {
    const doc = docs.nth(i);
    if ((await doc.getByText('Volgens het formulier nu niet nodig.').count()) > 0) continue;

    const listed = doc.locator('fieldset.ripdoc-ws');
    const failed = doc.locator('.ripdoc-error');
    await expect(
      listed.or(failed).first(),
      `the projectmap for "${name}" neither listed nor failed`
    ).toBeVisible({ timeout: 30_000 });

    // Already linked when an earlier task of this project gave the same document.
    const linked = doc.locator('.ripdoc-ws-row.on');
    if ((await linked.count()) === 0) {
      const rows = listed.getByRole('radio');
      if ((await rows.count()) > 0) {
        // click, not check: the radio turns on only after the link is stored.
        await rows.first().click();
      } else {
        await doc.locator('input[type="file"]').setInputFiles({
          name: 'e2e-document.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('E2E — automated run, safe to delete'),
        });
      }
      await expect(linked.first(), `the document for "${name}" was not linked`).toBeVisible({
        timeout: 30_000,
      });
    }

    const figures = doc.locator('.ripdoc-figin input');
    for (let f = 0; f < (await figures.count()); f++) {
      // The one figure that is a year shows a year as its example.
      const isYear = (await figures.nth(f).getAttribute('placeholder')) === '2026';
      await figures.nth(f).fill(isYear ? '2026' : String(RAMING));
    }
  }

  const check = block.locator('.ripdoc-kc');
  if ((await check.count()) > 0) {
    // On the side of the raming that makes the board suggest the same answer:
    // a different one would also ask for a reason.
    await check
      .locator('.ripdoc-figin-in input')
      .fill(String(krediet === 'buiten' ? RAMING / 5 : RAMING * 2));
    await check.getByRole('radio', { name: krediet === 'buiten' ? /^Buiten/ : /^Binnen/ }).check();
  }

  await expect(
    block.getByText('Alles compleet.'),
    `"${name}" still asks for documents, figures or the kredietcheck`
  ).toBeVisible({ timeout: 30_000 });
}

/** Every amount a raming asks for; the kredietcheck compares its total. */
const RAMING = 500_000;

/** Reads the live badge on a Faseladder row, e.g. "40 1 LIVE" -> 1. */
export async function liveCount(
  page: Page,
  phase: RegExp,
  column: 'klaar' | 'gereed'
): Promise<number> {
  // By the first cell: "Sluit met" can name the phase that follows.
  const row = page
    .locator('table tr')
    .filter({ has: page.locator('td:first-child', { hasText: phase }) })
    .first();
  const cells = row.locator('td');
  // Columns: Fase | Status | Trekker | Sluit met | Klaar | WIP | Gereed
  const cell = cells.nth(column === 'klaar' ? 4 : 6);
  const badge = cell.locator('.pb-live-badge');
  if ((await badge.count()) === 0) return 0;
  return Number((await badge.innerText()).replace(/\D+/g, ''));
}

/**
 * Whether the engine has positively finished with this instance.
 *
 * Reads history rather than inferring completion from an absent runtime
 * instance. The version this replaces returned "finished" whenever the runtime
 * lookup came back not-ok, so one transient error from the engine ended the
 * journey six tasks in and reported it as an orderly finish — absence of
 * evidence read as evidence of completion.
 */
export async function instanceFinished(instanceId: string): Promise<boolean> {
  const res = await operatonFetch(`${OPERATON}/history/process-instance/${instanceId}`);
  if (!res.ok) return false;
  return ((await res.json()) as { state?: string }).state === 'COMPLETED';
}

/**
 * Waits until the engine either has another task for us or has finished.
 *
 * Asking only "is it running?" is not enough: for a moment after the final
 * task the instance is still running while it completes its end event, and a
 * test that reads that as "more work coming" waits out its timeout on a task
 * that will never exist. Asking only "is there a task?" is not enough either,
 * because of the automatic Relatics step. Both questions, polled together.
 */
export async function nextStep(instanceId: string, timeoutMs = 90_000): Promise<'task' | 'done'> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // A task first: if one exists there is work to do regardless of anything
    // else the engine reports.
    const tasks = await operatonFetch(`${OPERATON}/task/count?processInstanceId=${instanceId}`);
    if (tasks.ok && ((await tasks.json()) as { count: number }).count > 0) return 'task';
    if (await instanceFinished(instanceId)) return 'done';
    if (Date.now() > deadline) {
      throw new Error(
        `instance ${instanceId} has neither an open task nor a COMPLETED history entry after ` +
          `${timeoutMs}ms — most likely stalled on the Relatics external task with no worker ` +
          `consuming it`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * Removes every trace of the instance this test created, pass or fail.
 *
 * Both halves matter. Deleting the runtime instance stops the next run's
 * precondition tripping over it. Deleting the *historic* record stops the
 * Faseladder's "Gereed" and "Klaar" live counters climbing by one per run —
 * which is not a tidiness point: those counters are product state that someone
 * reads to see how much work has been done, and a test that inflates them is
 * lying to whoever looks next. Twenty-four runs during development moved R2.1
 * Gereed by twenty-four before this was added.
 *
 * Unconditional rather than routed through operaton-cleanup's prompt. That
 * prompt lives in globalTeardown and is skipped whenever stdin is not a TTY,
 * so every piped or CI run left its record behind — which is exactly how the
 * counters drifted in the first place.
 *
 * A completed instance is gone from runtime already, so a 404 on the runtime
 * DELETE is the normal case and stays quiet; the history DELETE is the one
 * that does the work.
 *
 * Everything else is reported. Cleanup failures are how strays accumulate, and
 * a silent catch makes a failed delete indistinguishable from a successful
 * one — the run goes green either way and the leftover only surfaces later, as
 * a skipped run blocked by an instance nobody remembers creating. Reported
 * rather than thrown: this runs in afterEach, and a cleanup problem should not
 * overwrite the result of the journey that just ran.
 */
export async function deleteInstance(id: string): Promise<void> {
  await del(`${OPERATON}/process-instance/${id}?skipCustomListeners=true`, 'runtime', [404]);
  await del(`${OPERATON}/history/process-instance/${id}`, 'history', []);
}

/** One DELETE, quiet on the statuses it expects, loud on anything else. */
async function del(url: string, what: string, expected: number[]): Promise<void> {
  let res: Response;
  try {
    res = await operatonFetch(url, { method: 'DELETE' });
  } catch (err) {
    console.warn(
      `[rip-journey] ${what} cleanup could not reach the engine: ${(err as Error).message}. ` +
        `The instance is still there and will block the next run.`
    );
    return;
  }
  if (res.ok || expected.includes(res.status)) return;
  console.warn(
    `[rip-journey] ${what} cleanup failed with HTTP ${res.status} for ${url}. ` +
      `The instance is still there and will block the next run.`
  );
}

// ── The later phases ─────────────────────────────────────────────────────────

/** A form-js component, as far as filling it in needs to know. */
interface FormComponent {
  id: string;
  key?: string;
  type: string;
  validate?: { required?: boolean };
  values?: Array<{ label: string; value: string }>;
  components?: FormComponent[];
}

/** The answers that choose a route: form key (or kredietcheck variable) to value. */
export type RouteAnswers = Record<string, string>;

/** Names in the models hold line breaks; the board shows them on one line. */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The whole text, with any white space where it has some: a pattern is matched
 * against the text as it is in the page, line breaks included.
 */
const exactly = (s: string) => {
  const words = oneLine(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*${words.replace(/ /g, '\\s+')}\\s*$`);
};

/**
 * The value a select or radio gets: the route's answer when it has one, else
 * "ja" where that is offered, else the first choice.
 */
function choose(field: FormComponent, answers: RouteAnswers, used: Set<string>) {
  const values = field.values ?? [];
  const wanted = field.key ? answers[field.key] : undefined;
  if (wanted !== undefined) used.add(field.key!);
  const picked =
    wanted !== undefined
      ? values.find((v) => v.value === wanted)
      : (values.find((v) => v.value === 'ja') ?? values[0]);
  if (!picked) {
    throw new Error(
      `"${field.key}" offers ${values.map((v) => v.value).join(', ') || 'no choices'}` +
        (wanted === undefined ? '' : `, not the route's "${wanted}"`)
    );
  }
  return picked;
}

/** Fills in every required field of a form, and any field the route has an answer for. */
async function fillForm(
  page: Page,
  components: FormComponent[],
  answers: RouteAnswers,
  used: Set<string>
): Promise<void> {
  for (const c of components) {
    if (c.components) await fillForm(page, c.components, answers, used);
    const answered = c.key !== undefined && c.key in answers;
    if (!c.validate?.required && !answered) continue;

    switch (c.type) {
      case 'textfield':
      case 'textarea':
        await fillField(page, { id: c.id, kind: 'text', value: TEXT });
        break;
      case 'number':
        await fillField(page, { id: c.id, kind: 'text', value: '100' });
        break;
      case 'datetime':
        await fillField(page, { id: c.id, kind: 'datetime' });
        break;
      case 'checkbox':
        await fillField(page, { id: c.id, kind: 'check' });
        break;
      case 'select':
      case 'radio': {
        const option = exactly(choose(c, answers, used).label);
        await fillField(page, { id: c.id, kind: c.type, option });
        break;
      }
      default:
        throw new Error(`no way to fill in required field "${c.id}" of type "${c.type}"`);
    }
  }
}

/** The latest Flevoland definition of a process. */
async function definitionId(key: string): Promise<string> {
  const res = await operatonFetch(`${OPERATON}/process-definition/key/${key}/tenant-id/flevoland`);
  if (!res.ok) throw new Error(`${key} is not deployed for flevoland: HTTP ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

/**
 * Leaves a project that has just finished a phase, so the next one can start
 * from its own page: an instance started right before the phase's last end
 * event, which the engine completes at once. Returns its instance id.
 */
export async function finishPhase(
  phase: { process: string; endEvent: string },
  project: { businessKey: string; number: string; name: string }
): Promise<string> {
  const res = await operatonFetch(
    `${OPERATON}/process-definition/${await definitionId(phase.process)}/start`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessKey: project.businessKey,
        variables: {
          municipality: { value: 'flevoland', type: 'String' },
          projectNumber: { value: project.number, type: 'String' },
          projectName: { value: project.name, type: 'String' },
        },
        startInstructions: [{ type: 'startBeforeActivity', activityId: phase.endEvent }],
      }),
    }
  );
  if (!res.ok) throw new Error(`finishing ${phase.process} failed: HTTP ${res.status}`);
  recordPendingCleanup(project.businessKey);
  const { id } = (await res.json()) as { id: string };
  expect(await instanceFinished(id), `${phase.process} finished for the test project`).toBe(true);
  return id;
}

/**
 * Opens a running project from the Portfolio. Not from Mijn dag: a task there
 * shows the process and not the project, so another project in the same phase
 * looks the same. Here the row carries the test's own project number.
 */
async function openProject(page: Page, projectNumber: string): Promise<void> {
  await page.locator('.v2-tabs button', { hasText: 'Mijn dag' }).first().click();
  await page.locator('.v2-tabs button', { hasText: 'Portfolio' }).first().click();
  await page
    .locator('.pb-gantt-row', { hasText: projectNumber })
    .first()
    .click({ timeout: 30_000 });
}

interface EngineTask {
  id: string;
  name: string;
  taskDefinitionKey: string;
}

/**
 * Selects this very task in the project's list. Two open tasks can carry the
 * same name (R3.2 has two "Ontvangen projectraming bestek"), so the id in the
 * opened panel decides, not the name.
 */
async function openTask(page: Page, task: EngineTask, projectNumber: string): Promise<void> {
  const items = page.locator('.pb-taken-item').filter({ has: page.getByText(exactly(task.name)) });
  const openId = page.locator('.pb-task-panel .v2-taken-meta .v2-taken-mono');

  const select = async () => {
    expect(await items.count(), `"${oneLine(task.name)}" is on the board`).toBeGreaterThan(0);
    for (let i = 0; i < (await items.count()); i++) {
      if ((await openId.count()) > 0 && (await openId.innerText()) === task.id) return;
      await items.nth(i).click({ timeout: 5_000 });
      if ((await openId.count()) > 0 && (await openId.innerText()) === task.id) return;
    }
    throw new Error(`the board shows no "${oneLine(task.name)}" with id ${task.id}`);
  };

  try {
    await expect(select).toPass({ timeout: 10_000 });
  } catch {
    // The list is read when the project opens and after a completion: open it again.
    await openProject(page, projectNumber);
    await expect(select).toPass({ timeout: 30_000 });
  }
}

/** Claims one task, fills in its form and documents, and completes it. */
async function workTask(
  page: Page,
  task: EngineTask,
  projectNumber: string,
  answers: RouteAnswers,
  used: Set<string>
): Promise<void> {
  const name = oneLine(task.name);
  const response = (path: string, method: string) => {
    const waiting = page.waitForResponse(
      (r) => r.url().endsWith(`/task/${task.id}/${path}`) && r.request().method() === method,
      { timeout: 60_000 }
    );
    // Awaited further down; an earlier failure must not leave it unhandled.
    waiting.catch(() => undefined);
    return waiting;
  };

  // The form is built again when the variables arrive, which would drop what
  // was filled in, so they have to be in before the form is touched.
  const variables = response('variables', 'GET');
  await openTask(page, task, projectNumber);
  await variables;

  const claimed = response('claim', 'POST');
  const schema = response('form-schema', 'GET');
  await page.getByRole('button', { name: 'Taak claimen' }).click();
  expect((await claimed).ok(), `claiming "${name}" succeeded`).toBe(true);

  // A task without a form gets a plain button instead.
  const hasForm = (await schema).ok();
  const submit = hasForm
    ? page.locator('.fjs-form button[type="submit"]').first()
    : page.getByRole('button', { name: 'Taak voltooien' });
  await expect(submit, `the form for "${name}" never appeared`).toBeVisible({ timeout: 20_000 });

  if (hasForm) {
    const { data } = (await (await schema).json()) as { data: { components: FormComponent[] } };
    await fillForm(page, data.components, answers, used);
  }

  const krediet = answers.projectkredietDekking as 'binnen' | 'buiten' | undefined;
  if (krediet && (await page.locator('.ripdoc-kc').count()) > 0) used.add('projectkredietDekking');
  await completeTaskDocuments(page, name, krediet);

  const completed = page
    .waitForResponse(
      (r) => r.url().endsWith(`/task/${task.id}/complete`) && r.request().method() === 'POST',
      { timeout: 30_000 }
    )
    .catch(() => null);
  await submit.click();
  const res = await completed;
  if (!res) {
    const errors = await page.locator('.fjs-form-field-error').allInnerTexts();
    throw new Error(
      `"${name}" was not sent. The form reports: ${errors.map(oneLine).join(' | ') || 'nothing'}`
    );
  }
  expect(res.status(), `completing "${name}" failed`).toBeLessThan(400);
  // The board closes the panel once it has handled the completion.
  await expect(page.locator('.pb-task-panel')).toHaveCount(0, { timeout: 20_000 });
}

/**
 * Works every task of a phase until the engine has finished it, and returns
 * the activity ids of those tasks. The engine says which tasks are open, so no
 * order is assumed where the process works on several branches at once.
 */
export async function workPhase(
  page: Page,
  instanceId: string,
  projectNumber: string,
  answers: RouteAnswers
): Promise<string[]> {
  // More than the longest phase has (R5.2: 36 tasks), so only a loop gets here.
  const MAX_TASKS = 60;
  const worked: string[] = [];
  const used = new Set<string>();

  await openProject(page, projectNumber);
  while ((await nextStep(instanceId)) === 'task') {
    const res = await operatonFetch(
      `${OPERATON}/task?processInstanceId=${instanceId}&sortBy=created&sortOrder=asc`
    );
    if (!res.ok) throw new Error(`Operaton returned ${res.status} listing the open tasks`);
    const [task] = (await res.json()) as EngineTask[];
    if (!task) continue;
    if (worked.length >= MAX_TASKS) {
      throw new Error(`still not finished after ${MAX_TASKS} tasks: ${worked.join(' | ')}`);
    }
    await workTask(page, task, projectNumber, answers, used);
    worked.push(task.taskDefinitionKey);
  }

  // An answer nobody asked for means the route no longer goes where it says.
  expect(
    Object.keys(answers).filter((k) => !used.has(k)),
    `answers the forms never asked for (worked: ${worked.join(' | ')})`
  ).toEqual([]);
  return worked;
}

/** The end events a finished instance reached. */
export async function endEventsOf(instanceId: string): Promise<string[]> {
  const res = await operatonFetch(
    `${OPERATON}/history/activity-instance?processInstanceId=${instanceId}&activityType=noneEndEvent`
  );
  if (!res.ok) throw new Error(`Operaton returned ${res.status} reading the end events`);
  return ((await res.json()) as Array<{ activityId: string }>).map((a) => a.activityId);
}
