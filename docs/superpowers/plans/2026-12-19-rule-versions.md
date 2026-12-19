# Rule Versions on the Public Site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the current version number and the list of versions of a service's rules on the public site.

**Architecture:** A sixth SPARQL query in `regelcatalogus.service.ts` adds an optional `versies` to each catalogue service; `search.service.ts` copies it to the regel item. The public site renders it on the detail page, the services tab and the prerendered pages.

**Tech Stack:** Express + Jest (backend), React + Vitest (public site), OpenAPI with Spectral.

**Spec:** `docs/superpowers/specs/2026-12-19-rule-versions-design.md`

## Global Constraints

- Field names, exactly: `versies`, `nummer`, `huidig`, `datum`, `toelichting`, `voorbeeld`.
- `versies` is absent, never `[]`, when a service has no versions.
- Marks are text, never colour alone.
- Branch `feat/570-rule-versions`. No commit without the user's approval of subject and body; no attribution lines.
- Never start or restart a dev server. The user runs the full `npm test`.

## Review Focus

- The current version is itself an example: both marks appear, and the line under the title says so (Task 2).
- An older number is published again, so the current one is not the newest: current first, the others still newest to oldest (Task 1).
- The list is damaged (no current version, a duplicate record, a loop in `previousVersion`): no crash, no endless loop, no duplicate rows (Task 1).
- A version without notes or date: an em dash, not an empty cell (Task 2).
- Version notes with HTML characters in a prerendered page: escaped (Task 3).

---

### Task 1: Backend field and contract

**Files:**

- Modify: `packages/backend/src/services/regelcatalogus.service.ts`, `packages/backend/src/services/search.service.ts`, `packages/backend/openapi/openapi.yaml`
- Test: `regelcatalogus.service.test.ts` and `search.service.test.ts` (same folder), `packages/backend/src/routes/public.routes.test.ts`

**Interfaces:**

- Produces: `export interface CatalogVersion { nummer: string; huidig: boolean; datum: string | null; toelichting: string | null; voorbeeld: boolean }`; `CatalogService.versies?: CatalogVersion[]`; `PublicIndexItem.versies?: CatalogVersion[]`.

- [ ] **Step 1: Failing tests in `regelcatalogus.service.test.ts`.** Route queries containing `dcat:hasVersion` to version rows (`service`, `version`, `current`, `number`, `issued`, `notes`, `status`, `previous`).
  - `puts the versions on their service, the current one first`: rows in the order 2026.1, 2026.2 give
    `[{ nummer: '2026.2', huidig: true, datum: '2026-12-19', toelichting: 'De regels voor 2026.', voorbeeld: false }, { nummer: '2026.1', huidig: false, datum: '2026-12-19', toelichting: null, voorbeeld: true }]`
  - `leaves the field out for a service without versions`: `expect(services[0]).not.toHaveProperty('versies')`
  - `keeps the rest of the catalogue when the versions query fails`: services, rules, concepts and organizations have length 1, no `versies`
  - `orders the others from newest to oldest when an older version is current again`: 3 supersedes 2 supersedes 1, current 1, gives `['1', '3', '2']`
  - `survives a damaged list`: no current, 1 and 2 naming each other, a duplicate of 1, a row without number, gives both numbers once and every `huidig` false
- [ ] **Step 2: Run** `npx jest src/services/regelcatalogus --coverage=false` in `packages/backend`. Expected: the new tests fail.
- [ ] **Step 3: Implement** `fetchVersions(): Promise<Map<string, CatalogVersion[]>>` (keyed by service URI, catches its own errors with `logger.warn`) and `orderVersions`: start at the version no other names as previous, follow `previous` with a visited set, append what is left by date descending, then move the current one to the front. Call it inside the existing `Promise.all`. `voorbeeld` is true only for status `http://purl.org/adms/status/UnderDevelopment`.
- [ ] **Step 4: Failing test in `search.service.test.ts`**: `copies the versions of a service to its regel item`, and no `versies` property without them. Then copy the field in `mapRegelService`.
- [ ] **Step 5: Contract.** Add schema `CatalogVersion` (all five properties required, `datum` `format: date`, both nullable fields as `[string, 'null']`, an `example` for 2026.2). Reference it from `PublicIndexItem.versies` and from `versies` on the `services` items of `/public/regelcatalogus`, which stay open objects. In `public.routes.test.ts`, check a regel and a catalogue response with versions through `expectToMatchOperation`.
- [ ] **Step 6: Run** the three test files, `npm run lint:openapi`, `npm run type-check` and `npm run lint` in `packages/backend`. Expected: all pass.

### Task 2: Detail page and services tab

**Files:**

- Create: `packages/public-site/src/components/RuleVersions.tsx` and `RuleVersions.test.tsx`
- Modify: `src/lib/api.ts`, `src/i18n/nl.ts`, `src/i18n/en.ts`, `src/pages/Detail.tsx`, `src/pages/Regelcatalogus.tsx`, `src/styles/pub.css` (all in `packages/public-site`)
- Test: `src/pages/Detail.test.tsx`, `src/pages/Regelcatalogus.test.tsx`

**Interfaces:**

- Consumes: the JSON of Task 1.
- Produces: `CatalogVersion` in `src/lib/api.ts`, with `versies?` on `CatalogService` and `PublicHit`; components `CurrentVersion({ t, versies })` (number, date, example mark; renders nothing without a current version) and `VersionsTable({ t, versies })`.

Texts (nl / en):

| Key              | nl                                                                            | en                                                                    |
| ---------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `version`        | Versie                                                                        | Version                                                               |
| `versions`       | Versies                                                                       | Versions                                                              |
| `versionDate`    | Datum                                                                         | Date                                                                  |
| `versionNotes`   | Wat is er veranderd                                                           | What changed                                                          |
| `versionCurrent` | Huidige versie                                                                | Current version                                                       |
| `versionExample` | Voorbeeld                                                                     | Example                                                               |
| `versionScope`   | De regels, begrippen en het DMN-bestand op deze pagina horen bij deze versie. | The rules, concepts and DMN file on this page belong to this version. |

- [ ] **Step 1: Failing tests.**
  - `RuleVersions.test.tsx`: the table has one row per version with its marks; a version that is current and an example has both; missing date and notes give `—`; `CurrentVersion` renders nothing without a current version and shows "Voorbeeld" for an example.
  - `Detail.test.tsx`: with versions, the number, `versionScope` and the heading "Versies (2)" show, also in English and with `ruleCount: 0`; without versions, none of them.
  - `Regelcatalogus.test.tsx`: the services tab shows "Versie 2026.2" for the service with versions only.
- [ ] **Step 2: Run** `npx vitest run src/components/RuleVersions.test.tsx src/pages` in `packages/public-site`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** The line goes between the `h1` and the standfirst, the table after the rules and concepts, outside the `ruleCount > 0` block. Reuse `pub-kv` and `pub-status` (`s-example` for an example, `s-other` for current). The notes cell has `lang="nl"`: the editor publishes them in Dutch only.
- [ ] **Step 4: Run** the same tests, `npm run type-check` and `npm run lint`. Expected: all pass.

### Task 3: Prerendered pages

**Files:**

- Modify: `packages/public-site/scripts/prerender.ts`
- Test: `packages/public-site/scripts/prerender.test.ts`

**Interfaces:**

- Consumes: `CatalogService.versies` and the Dutch texts of Task 2.
- Produces: `export function versionsFragment(versies: CatalogVersion[] | undefined): string`, inserted before `</article>` through an optional last parameter of `detailFragment`.

- [ ] **Step 1: Failing tests**: the fragment holds the current number, the scope sentence, both rows and both marks; notes with `<b>` come out escaped; `undefined` gives `''`.
- [ ] **Step 2: Implement**, passing `s.versies` for `/regels/:slug`. `/regels` already embeds the whole catalogue.
- [ ] **Step 3: Run** `npx vitest run scripts/prerender.test.ts`, `npm run type-check` and `npm run lint`. Expected: all pass.

### Task 4: Check and hand over

- [ ] **Step 1:** Read the live data through the built service code and compare it with the two published versions.
- [ ] **Step 2:** Hand the user `npm test` and the page `/regels/prognose-inkomstenbelasting-2026-voor-aow-gerechtigden`, the services tab, and a service without versions. The backend needs a restart by the user first.
- [ ] **Step 3:** After their green, propose the commit with subject and body, then the pull request to `acc`.

On release the backend has to be live before the public site is built: the prerender reads the deployed API. Built earlier, the static pages lack the versions until the next build; the live page still shows them.
