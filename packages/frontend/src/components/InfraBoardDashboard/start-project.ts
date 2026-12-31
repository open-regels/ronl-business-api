import type { Projectteam } from '@ronl/shared';
import { RIP_PHASES } from '../../pages/infra-board/rip-phases.catalog';
import { businessApi } from '../../services/api';
import type { ZaakmapStart } from './useZaakmapStart';

/** Refusals the server words for the person who starts. */
const IN_HET_NEDERLANDS = new Set([
  'PROJECT_BESTAAT_AL',
  'PROJECTTEAM_ONGELDIG',
  'NOT_CANDIDATE_STARTER',
]);

/**
 * Starts R2.1: first the case folder choice is recorded, then the process
 * begins. `fout` is undefined when nothing is known about why it failed.
 */
export async function startProject(
  zaakmap: ZaakmapStart,
  { nummer, naam, team }: { nummer: string; naam: string; team?: Projectteam }
): Promise<{ instanceId: string } | { fout: string | undefined }> {
  try {
    const vastgelegd = await zaakmap.legVast(nummer);
    if ('fout' in vastgelegd) return vastgelegd;
    const variabelen = {
      projectNumber: nummer,
      projectName: naam,
      // The choice only; the structure stays with the project's record.
      ...(vastgelegd.keuze ? { zaakmapKeuze: vastgelegd.keuze } : {}),
    };
    const sleutel = RIP_PHASES[0].processDefinitionKey;
    const res = team
      ? await businessApi.process.start(sleutel, variabelen, undefined, team)
      : await businessApi.process.start(sleutel, variabelen);
    if (res.success) return { instanceId: res.data?.processInstanceId ?? '' };
    const { code, details, message } = res.error ?? {};
    return { fout: details ?? (IN_HET_NEDERLANDS.has(code ?? '') ? message : undefined) };
  } catch {
    return { fout: undefined };
  }
}
