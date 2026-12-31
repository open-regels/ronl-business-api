import { useState } from 'react';
import { managesAll, RIP_ROLE, type BordPersoon, type Projectteam } from '@ronl/shared';
import type { BordProject } from '../../pages/infra-board/bord-project';
import { businessApi } from '../../services/api';
import { useViewer } from '../process/useViewer';
import PersoonKeuze from './PersoonKeuze';
import { useBordProjecten } from './useBordProjecten';

const MISLUKT = 'Opslaan is niet gelukt. Probeer het later opnieuw.';
const IN_HET_NEDERLANDS = new Set(['PROJECTTEAM_ONGELDIG', 'PROJECT_ONBEKEND', 'FORBIDDEN']);

function TeamRij({
  project: { ref, naam, sleutel, team },
  personen,
  onBewaard,
}: {
  project: BordProject;
  personen: readonly BordPersoon[];
  onBewaard: () => void;
}) {
  const [nieuw, setNieuw] = useState<Projectteam>({
    projectleider: team.projectleider,
    projectondersteuner: team.projectondersteuner,
  });
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ fout: boolean; tekst: string } | null>(null);
  const gewijzigd =
    nieuw.projectleider?.id !== team.projectleider?.id ||
    nieuw.projectondersteuner?.id !== team.projectondersteuner?.id;

  const bewaar = async () => {
    setBezig(true);
    setMelding(null);
    const res = await businessApi.rip.bewaarTeam(sleutel!, nieuw).catch(() => null);
    setBezig(false);
    if (res?.success) {
      setMelding({ fout: false, tekst: 'Opgeslagen.' });
      onBewaard();
    } else {
      const bekend = IN_HET_NEDERLANDS.has(res?.error?.code ?? '') && res?.error?.message;
      setMelding({ fout: true, tekst: bekend || MISLUKT });
    }
  };
  const plek = (sleutelPlek: keyof Projectteam, label: string) => (
    <td>
      <PersoonKeuze
        label={`${label} van ${ref.nr}`}
        verborgenLabel
        rol={RIP_ROLE[sleutelPlek]}
        personen={personen}
        waarde={nieuw[sleutelPlek]}
        onKies={(p) => {
          setNieuw((n) => ({ ...n, [sleutelPlek]: p }));
          setMelding(null);
        }}
      />
    </td>
  );
  return (
    <tr>
      <th scope="row">
        <span className="ib-num">{ref.nr}</span> {naam}
      </th>
      {plek('projectleider', 'Projectleider')}
      {plek('projectondersteuner', 'Projectondersteuner')}
      <td>
        <button
          type="button"
          className="ib-btn quiet"
          disabled={!gewijzigd || bezig}
          onClick={() => void bewaar()}
        >
          Opslaan <span className="ib-sr">voor {ref.nr}</span>
        </button>
        <small role="status" className={melding?.fout ? 'late' : undefined}>
          {melding?.tekst}
        </small>
      </td>
    </tr>
  );
}

/** Beheer → Projectteams: who leads and supports each live project. */
export default function Projectteams() {
  const viewer = useViewer();
  const mag = managesAll({ id: viewer.userId ?? '', roles: viewer.roles });
  const { planning, live, rijen, error } = useBordProjecten();
  const projecten = [...live].sort((a, b) => a.ref.nr.localeCompare(b.ref.nr, 'nl'));
  const mislukt = error || (planning.error && !planning.data);
  return (
    <section className="ib-panel">
      <h2>Projectteams</h2>
      <p>
        De projectleider en de projectondersteuner beheren de taken in hun project.{' '}
        {mag
          ? 'Je kunt kiezen uit mensen met die rol die het Infra-board al eens hebben geopend.'
          : 'Alleen een beheerder of de manager projectbeheersing wijzigt een team.'}
      </p>
      {mislukt ? (
        <p className="ib-err" role="alert">
          De projecten konden niet worden opgehaald. Probeer het later opnieuw.
        </p>
      ) : !rijen || !planning.data ? (
        <p className="ib-empty">Projecten laden…</p>
      ) : projecten.length === 0 ? (
        <p className="ib-empty">Er zijn geen lopende projecten.</p>
      ) : (
        <div className="ib-scroll" tabIndex={0} role="region" aria-label="Projectteams">
          <table className="ib-table ib-teams">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Projectleider</th>
                <th scope="col">Projectondersteuner</th>
                {mag && (
                  <th scope="col">
                    <span className="ib-sr">Opslaan</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {projecten.map((p) =>
                mag ? (
                  <TeamRij
                    key={p.sleutel}
                    project={p}
                    personen={planning.data!.personen}
                    onBewaard={planning.reload}
                  />
                ) : (
                  <tr key={p.sleutel}>
                    <th scope="row">
                      <span className="ib-num">{p.ref.nr}</span> {p.naam}
                    </th>
                    <td>{p.team.projectleider?.naam ?? 'Niet ingevuld'}</td>
                    <td>{p.team.projectondersteuner?.naam ?? 'Niet ingevuld'}</td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
