import type { BordProject } from '../../pages/infra-board/bord-project';
import type { ProjectRef } from '../../pages/infra-board/board-plek';

const sleutel = (p: ProjectRef) => p.instanceId ?? `nr:${p.nr}`;

/** Chooses the project "Mijn projecten" shows: one's own, the other live ones, then the examples. */
export default function ProjectKiezer({
  gekozen,
  live,
  voorbeelden,
  gebruikerId,
  onKies,
}: {
  gekozen?: ProjectRef;
  live: BordProject[];
  voorbeelden: BordProject[];
  gebruikerId: string | null;
  onKies: (ref: ProjectRef) => void;
}) {
  const refs = new Map([...live, ...voorbeelden].map(({ ref }) => [sleutel(ref), ref]));
  const isMijn = ({ team }: BordProject) =>
    !!gebruikerId && [team.projectleider?.id, team.projectondersteuner?.id].includes(gebruikerId);
  const groep = (label: string, projecten: BordProject[]) =>
    projecten.length > 0 && (
      <optgroup label={label}>
        {projecten.map(({ ref, naam }) => (
          <option key={sleutel(ref)} value={sleutel(ref)}>
            {ref.nr} · {naam}
          </option>
        ))}
      </optgroup>
    );

  return (
    <label className="ib-pick">
      <span>Project</span>
      <select
        value={gekozen ? sleutel(gekozen) : ''}
        onChange={(e) => {
          const ref = refs.get(e.target.value);
          if (ref) onKies(ref);
        }}
      >
        {!gekozen && <option value="">Kies een project</option>}
        {/* A link to a project the lists do not have (yet). */}
        {gekozen && !refs.has(sleutel(gekozen)) && (
          <option value={sleutel(gekozen)}>{gekozen.nr}</option>
        )}
        {groep('Mijn projecten', live.filter(isMijn))}
        {groep(
          'Overige projecten',
          live.filter((p) => !isMijn(p))
        )}
        {groep('Voorbeeldprojecten', voorbeelden)}
      </select>
    </label>
  );
}
