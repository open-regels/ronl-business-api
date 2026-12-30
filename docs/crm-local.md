# The CRM on the local stack

The CRM is optional. It is EspoCRM with IOU's module, in `crm/`. How an organisation runs it is in
`linked-data-explorer`'s `docs/organisation-guide.md`, chapter "The CRM". On the local stack it
uses the same Keycloak and PostgreSQL as RBA, so one Keycloak session serves both.

## On and off

```sh
npm run docker:up   # the stack itself, if it does not run yet
npm run crm:on
npm run crm:off
```

`crm:on` builds the image `iou-crm:local` from `crm/`, starts the CRM at <http://localhost:8082> and writes `VITE_CRM_URL` to
`packages/frontend/.env.development.local`, which Git ignores; Flevoland's landing page then shows
the CRM card. The first time, it also adds the database `crm`, and the client `crm` and the realm
roles `crm-user` and `crm-admin` to the realm `ronl`. `crm:off` stops the CRM and removes the
setting; the data stays. Restart the frontend dev server if the card does not follow.

## Who gets in

Give a user the realm role `crm-user` or `crm-admin` in Keycloak (<http://localhost:8080/admin>,
`admin`/`admin`). Everyone else is refused. The CRM card opens Keycloak's sign-in page with
`test-caseworker-flevoland` filled in; signing out returns to the landing page, and signs out of RBA
as well. The one local account is `crmadmin`/`crmadmin`: open <http://localhost:8082/?local> and then
the arrow on that page.

Example data:

```sh
docker exec -u www-data ronl-crm-web bin/command iou-mock-data load     # or: remove
```

## The look

The theme `Iou` gives EspoCRM the top bar, tabs, type and colours of the boards. It is part of the
module: `crm/client/iou/css/iou.css`, and `writeLook()` in `Setup.php`, which sets it on every start.
Nothing in EspoCRM's own files changes. After an EspoCRM update, look at a list, a record, the
dashboard and the menus again: the stylesheet depends on EspoCRM's class names. The line
"© EspoCRM, Inc." at the bottom of the page has to stay visible (EspoCRM's licence).

| Setting               | Without it         | What it does                                                                |
| --------------------- | ------------------ | --------------------------------------------------------------------------- |
| `CRM_ORGANISATION`    | nothing shown      | The organisation, at the right of the tabs                                  |
| `CRM_OG_IMAGE`        | `og-image-crm.png` | The image of the link preview, a file of 1200 x 630 in `crm/client/iou/img` |
| `CRM_OG_TITLE_PREFIX` | nothing            | Before the title of the link preview, such as `[ACC] `                      |

The link preview (Open Graph) is in a copy of EspoCRM's main page, `data/iou/main.html`, that
`iou-setup` writes on every start (`Classes/Client`).

## Changing the module

Change it in `crm/` and run `npm run crm:on` again. `sh scripts/smoke-crm.sh iou-crm:local unknown`
and `node scripts/crm-login.test.mjs` check it. `linked-data-explorer` holds unchanged copies of
`crm/crm-realm.sh` and `crm/crm-database.sh` (`deploy/compose/keycloak` and
`deploy/compose/postgres`): change them here first, and copy them there.
