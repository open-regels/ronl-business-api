import { calendarDay, parseDay, type LogActie, type LogRegel, type LogRol } from '@ronl/shared';
import { datum, tijd } from '../../pages/infra-board/datum';
import { opEenRegel } from '../../pages/infra-board/taken';

const ACTIE: Record<LogActie, string> = {
  'project-gestart': 'Project gestart',
  'team-gewijzigd': 'Team gewijzigd',
  'planning-gepubliceerd': 'Planning gepubliceerd',
  'taak-geclaimd': 'Taak geclaimd',
  'taak-afgehandeld': 'Taak afgehandeld',
  'taak-overgezet': 'Taak overgezet',
  'taak-ondertekening': 'Ter ondertekening verstuurd',
  'eigen-deadline': 'Eigen deadline',
};
const ROL: Record<NonNullable<LogRol>, string> = {
  projectleider: 'Projectleider',
  projectondersteuner: 'Projectondersteuner',
  managerProjectbeheersing: 'Manager projectbeheersing',
  bordbeheerder: 'Beheerder Infra-board',
  planningBeheer: 'Beheerder standaardplanning',
};

/** Who changed what, newest first. Read-only: nobody edits or removes a line. */
export default function Logboek({
  regels,
  namen,
  metProject = false,
}: {
  regels: LogRegel[];
  /** Names by user id: a line can hold an id where the name was not known. */
  namen: ReadonlyMap<string, string>;
  /** Shows which project a line is about. */
  metProject?: boolean;
}) {
  if (!regels.length) return <p className="ib-empty">Er is nog niets gewijzigd.</p>;
  const waarde = (v: string | null) => {
    if (!v) return 'geen';
    const dag = parseDay(v);
    return dag ? datum(dag) : (namen.get(v) ?? v);
  };
  return (
    <div className="ib-scroll" tabIndex={0} role="region" aria-label="Wijzigingen">
      <table className="ib-table">
        <thead>
          <tr>
            <th scope="col">Wanneer</th>
            <th scope="col">Wie</th>
            {metProject && <th scope="col">Project</th>}
            <th scope="col">Wijziging</th>
            <th scope="col">Van en naar</th>
            <th scope="col">Reden</th>
          </tr>
        </thead>
        <tbody>
          {regels.map((r) => (
            <tr key={r.id}>
              <td className="ib-nowrap ib-num">
                {datum(calendarDay(r.wanneer))} {tijd(r.wanneer)}
              </td>
              <td>
                {r.door.naam}
                <small>{r.rol ? ROL[r.rol] : 'Actiehouder'}</small>
              </td>
              {metProject && (
                <td>
                  {r.project ? (
                    <>
                      <span className="ib-num">{r.project.nummer}</span> {r.project.naam}
                    </>
                  ) : (
                    '–'
                  )}
                </td>
              )}
              <td>
                {ACTIE[r.actie]}: {opEenRegel(r.onderwerp)}
                {r.mislukt && <small className="late">Niet gelukt, er is niets gewijzigd</small>}
              </td>
              <td>{r.van || r.naar ? `${waarde(r.van)} → ${waarde(r.naar)}` : '–'}</td>
              <td>{r.reden ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
