import { useState } from 'react';
import { RIP_ROLE, type BoardUser, type BordPersoon, type Persoon } from '@ronl/shared';
import type { ProjectRef } from '../../pages/infra-board/board-plek';
import type { BordProject } from '../../pages/infra-board/bord-project';
import PersoonKeuze from './PersoonKeuze';
import { startProject } from './start-project';
import { useZaakmapStart } from './useZaakmapStart';
import ZaakmapStartBlok from './ZaakmapStartBlok';

function Formulier({
  ik,
  personen,
  live,
  onGestart,
}: {
  ik: BoardUser;
  personen: readonly BordPersoon[];
  /** Null while the live projects are not known. */
  live: readonly BordProject[] | null;
  onGestart: (project: ProjectRef) => void;
}) {
  const ikzelf = personen.find((p) => p.id === ik.id);
  const [nr, setNr] = useState('');
  const [projectnaam, setNaam] = useState('');
  /** Undefined until somebody chooses: a projectleider starts their own project. */
  const [leider, setLeider] = useState<Persoon | null>();
  const [ondersteuner, setOndersteuner] = useState<Persoon | null>(null);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<{ tekst: string; bijNummer?: boolean } | null>(null);
  const zaakmap = useZaakmapStart(true);
  const nummer = nr.trim();
  const naam = projectnaam.trim();
  const projectleider =
    leider === undefined
      ? ikzelf?.rollen.includes(RIP_ROLE.projectleider)
        ? { id: ikzelf.id, naam: ikzelf.naam }
        : null
      : leider;

  const start = async () => {
    setFout(null);
    // Before the case folder choice is recorded; the server checks it again.
    const bestaand = live?.find((p) => p.ref.nr.toLowerCase() === nummer.toLowerCase());
    if (bestaand) {
      setFout({ tekst: `Project ${nummer} bestaat al: ${bestaand.naam}.`, bijNummer: true });
      return;
    }
    setBezig(true);
    const uit = await startProject(zaakmap, {
      nummer,
      naam,
      team: { projectleider, projectondersteuner: ondersteuner },
    });
    setBezig(false);
    if ('fout' in uit)
      setFout({
        tekst: uit.fout ?? 'Het project kon niet worden gestart. Probeer het later opnieuw.',
      });
    else onGestart({ nr: nummer, instanceId: uit.instanceId });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (nummer && naam) void start();
      }}
    >
      <label className="ib-field">
        <span>Projectnummer</span>
        <input
          required
          maxLength={12}
          value={nr}
          placeholder="Bijvoorbeeld 26014"
          aria-invalid={!!fout?.bijNummer}
          aria-describedby={fout?.bijNummer ? 'ib-start-fout' : undefined}
          onChange={(e) => {
            setNr(e.target.value);
            setFout(null);
          }}
        />
      </label>
      <label className="ib-field">
        <span>Projectnaam</span>
        <input
          required
          maxLength={80}
          value={projectnaam}
          placeholder="Naam van het project"
          onChange={(e) => setNaam(e.target.value)}
        />
      </label>
      <PersoonKeuze
        label="Projectleider"
        rol={RIP_ROLE.projectleider}
        personen={personen}
        waarde={projectleider}
        onKies={setLeider}
      />
      <PersoonKeuze
        label="Projectondersteuner"
        rol={RIP_ROLE.projectondersteuner}
        personen={personen}
        waarde={ondersteuner}
        onKies={setOndersteuner}
      />
      <p className="ib-hint">
        Staat iemand er niet bij? Dan heeft die persoon het Infra-board nog niet geopend.
      </p>
      <ZaakmapStartBlok nummer={nummer} naam={naam} start={zaakmap} />
      {fout && (
        <p className="ib-err" id="ib-start-fout" role="alert">
          {fout.tekst}
        </p>
      )}
      <button type="submit" className="ib-btn" disabled={bezig || !zaakmap.klaar}>
        Project starten
      </button>
    </form>
  );
}

/** Beheer, 1: starts R2.1 for a new project. */
export default function ProjectStarten({
  planVersie,
  onGestart,
  onOpenProject,
  ...rest
}: Omit<Parameters<typeof Formulier>[0], 'onGestart'> & {
  planVersie?: number;
  onGestart: () => void;
  onOpenProject: (project: ProjectRef) => void;
}) {
  const [gestart, setGestart] = useState<ProjectRef | null>(null);
  return (
    <section className="ib-panel">
      <h2>1. Project starten</h2>
      <Formulier
        // A fresh form, so the next project does not get this one's case folder.
        key={gestart?.instanceId ?? ''}
        {...rest}
        onGestart={(project) => {
          setGestart(project);
          onGestart();
        }}
      />
      {gestart && (
        <p className="ib-ok" role="status">
          Project {gestart.nr} is gestart in 2.1
          {planVersie ? `, met standaardplanning versie ${planVersie}` : ''}.{' '}
          <button type="button" className="ib-link" onClick={() => onOpenProject(gestart)}>
            Bekijk project
          </button>
        </p>
      )}
    </section>
  );
}
