import { getMockPortfolio, liveProjectRows } from '../../pages/infra-board/infra-board.data';
import type { ProjectRef } from '../../pages/infra-board/board-plek';
import { useRipActiveAcrossPhases, useRipCompletedAcrossPhases } from '../../services/infra.api';

const sleutel = (p: ProjectRef) => p.instanceId ?? `nr:${p.nr}`;

/** Chooses the project "Mijn projecten" shows: the live ones, then the examples. */
export default function ProjectKiezer({
  project,
  onKies,
}: {
  project?: ProjectRef;
  onKies: (ref: ProjectRef) => void;
}) {
  const { data: active } = useRipActiveAcrossPhases();
  const { data: completed } = useRipCompletedAcrossPhases();
  const live = liveProjectRows(active, completed);
  const nrs = new Set(live.map((p) => p.nr));
  const voorbeelden = getMockPortfolio().filter((p) => !nrs.has(p.nr));
  const refs = new Map<string, ProjectRef>(
    [...live, ...voorbeelden].map(({ nr, instanceId }) => {
      const ref = instanceId ? { nr, instanceId } : { nr };
      return [sleutel(ref), ref];
    })
  );
  const opties = (rijen: typeof live) =>
    rijen.map((p) => (
      <option key={sleutel(p)} value={sleutel(p)}>
        {p.nr} {p.naam}
      </option>
    ));

  return (
    <label className="ib-pick">
      <span>Project</span>
      <select
        value={project ? sleutel(project) : ''}
        onChange={(e) => {
          const ref = refs.get(e.target.value);
          if (ref) onKies(ref);
        }}
      >
        {!project && <option value="">Kies een project</option>}
        {/* A link to a project the lists do not have (yet). */}
        {project && !refs.has(sleutel(project)) && (
          <option value={sleutel(project)}>{project.nr}</option>
        )}
        {live.length > 0 && <optgroup label="Projecten">{opties(live)}</optgroup>}
        <optgroup label="Voorbeeldprojecten">{opties(voorbeelden)}</optgroup>
      </select>
    </label>
  );
}
