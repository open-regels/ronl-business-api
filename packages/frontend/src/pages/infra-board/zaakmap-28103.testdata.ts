import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ZaakmapStructuur } from '@ronl/shared';

/**
 * Tests only: the template Infra starts from, as the backend seeds it. Read at
 * run time, because the container build type-checks this folder without having
 * packages/backend.
 */
const hier = dirname(fileURLToPath(import.meta.url));
const bestand = '../../../../backend/src/infra-zaakmap/zaakmap-sjabloon-28103.json';
export const structuur28103 = JSON.parse(
  readFileSync(join(hier, bestand), 'utf8')
) as ZaakmapStructuur;
