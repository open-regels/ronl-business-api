#!/usr/bin/env node
/**
 * Copy Flevoland IT's token file into the Keycloak login theme (#400) and the
 * CRM's theme.
 *
 * Keycloak serves the theme itself, outside our build, so the theme cannot
 * import from packages/shared. It carries this committed copy instead, which
 * travels with the manual copy of keycloak-themes/ronl to the VM.
 * EspoCRM serves crm/client the same way.
 * packages/frontend/src/keycloak-theme.test.ts and crm-theme.test.ts fail when
 * a copy falls behind its source.
 *
 * Usage: npm run sync:keycloak-tokens
 */
import { copyFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = join(REPO, 'packages/shared/styles/flevoland/tokens.css');
const TARGETS = [
  'keycloak-themes/ronl/login/resources/css/flevoland-tokens.css',
  'crm/client/iou/css/flevoland-tokens.css',
];

for (const target of TARGETS) {
  copyFileSync(SOURCE, join(REPO, target));
  console.log(`Copied ${relative(REPO, SOURCE)} -> ${target}`);
}
