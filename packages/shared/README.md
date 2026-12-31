# `@ronl/shared`

Types, constant data and calculations that the backend and the frontends must
never author separately: the RIP phase→process-key map, the RIP standard plan
and the deadlines that follow from it, the PA dossier seed, the Operaton and
auth type declarations.

## Tests

`npm test --workspace=@ronl/shared` runs Vitest with the same **per-file 80%
branch floor** as every other workspace
([#80](https://github.com/open-regels/ronl-business-api/issues/80)). It runs in
the `audit` job, which has no `paths:` filter and is a required check, and in
the backend, frontend and PA demo workflows before their own suites.

Put logic here only when the server and a frontend both need it and must agree.
What one package uses belongs in that package.

Until 31 December 2026 this package held no logic at all, and a check kept it
that way ([#84](https://github.com/open-regels/ronl-business-api/issues/84)),
because it had no test runner to measure any. The standard plan ended that: the
server checks the deadlines the Infra-board shows, so both must calculate them
the same way.

## Build

`tsc` to `dist/`, consumed by the other workspaces through the workspace
protocol. `npm run build --workspace=@ronl/shared` — the backend and frontend
builds do this for you. Tests are left out of the build; `npm run type-check`
covers them through `tsconfig.test.json`.
