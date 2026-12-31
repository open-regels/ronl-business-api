/** Every project the process engine knows, with its position on the ladder. */
import { buildProjects, RIP_PHASE_KEYS, type LiveProject } from '@ronl/shared';
import { operatonService } from '@services/operaton.service';

export async function liveProjecten(tenantId: string): Promise<LiveProject[]> {
  const codes = new Map(RIP_PHASE_KEYS.map((p) => [p.processDefinitionKey as string, p.code]));
  const lijst = async (state: 'active' | 'completed') => {
    const rijen = await operatonService.getRipPhaseLists([...codes.keys()], tenantId, state);
    return rijen.map((r) => ({
      ...r,
      endTime: r.endTime ?? '',
      phaseCode: codes.get(r.processDefinitionKey) ?? '',
    }));
  };
  const [active, completed] = await Promise.all([lijst('active'), lijst('completed')]);
  return buildProjects(active, completed);
}

/** Another project with this number; `sleutel` is the project that is starting, if it has one. */
export async function projectMetNummer(
  tenantId: string,
  nummer: string,
  sleutel?: string
): Promise<LiveProject | undefined> {
  const gezocht = nummer.trim().toLowerCase();
  if (!gezocht) return undefined;
  return (await liveProjecten(tenantId)).find(
    (p) => p.key !== sleutel && (p.row.projectNumber ?? '').trim().toLowerCase() === gezocht
  );
}
