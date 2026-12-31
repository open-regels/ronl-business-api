import { useState } from 'react';
import { calendarDay, inTeam, type BoardUser } from '@ronl/shared';
import type { ProjectRef, Weergave } from '../../pages/infra-board/board-plek';
import { teamIds, voorbeeldProjecten } from '../../pages/infra-board/bord-project';
import { overzichtRijen, type OverzichtRij } from '../../pages/infra-board/overzicht';
import { MAIN_PHASES, shortCode, subPhasesOf } from '../../pages/infra-board/phases';
import { PROJECT_LABEL } from '../../pages/infra-board/planning';
import { usePhaseModels, useRipOpenTasks } from '../../services/infra.api';
import { useViewer } from '../process/useViewer';
import { Chips } from './bord-ui';
import ProjectPlanning from './ProjectPlanning';
import ProjectTabel from './ProjectTabel';
import { useBordProjecten } from './useBordProjecten';

type Bereik = 'alle' | 'mijn' | 'late' | 'soon';

/** Tab "Projectenoverzicht": every project, as a table or as a schedule. */
export default function Projectenoverzicht({
  weergave,
  onWeergave,
  onOpen,
}: {
  weergave: Weergave;
  onWeergave: (w: Weergave) => void;
  /** Without a sub-phase the project opens where it is now. */
  onOpen: (project: ProjectRef, fase?: string) => void;
}) {
  const viewer = useViewer();
  const ik: BoardUser = { id: viewer.userId ?? '', roles: viewer.roles };
  const { planning, live, rijen: lijsten, error } = useBordProjecten();
  const taken = useRipOpenTasks();
  const metTaken = new Set((taken.data ?? []).map((t) => t.processInstanceId));
  const modellen = usePhaseModels(
    [
      ...new Set(
        live.flatMap((p) => p.runs.filter((r) => metTaken.has(r.instanceId)).map((r) => r.code))
      ),
    ].sort()
  );
  const [bereik, setBereik] = useState<Bereik>('alle');
  const [fase, setFase] = useState('alle');
  const [zoek, setZoek] = useState('');

  const nu = new Date();
  const laden =
    (!lijsten && !error) ||
    (!planning.data && !planning.error) ||
    (!taken.data && !taken.error) ||
    modellen.loading;
  const alle = laden
    ? []
    : overzichtRijen({
        live,
        voorbeelden: voorbeeldProjecten(live),
        openTaken: taken.data,
        modellen: modellen.data ?? new Map(),
        eigenDeadlines: planning.data?.eigenDeadlines ?? {},
        nu,
      });

  const inBereik = (r: OverzichtRij, b: Bereik) =>
    b === 'alle' || (b === 'mijn' ? inTeam(ik, teamIds(r.project.team)) : r.status === b);
  const naald = zoek.trim().toLowerCase();
  const rijen = alle.filter((r) => {
    const p = r.project;
    const tekst = `${p.ref.nr} ${p.naam} ${p.team.projectleider?.naam ?? ''}`.toLowerCase();
    return (
      inBereik(r, bereik) &&
      // The phase a project is in; between two phases, the one it finished last.
      (fase === 'alle' || p.pos.current.startsWith(fase)) &&
      tekst.includes(naald)
    );
  });
  const optie = (b: Bereik, label: string): [Bereik, string] => [
    b,
    laden ? label : `${label} (${alle.filter((r) => inBereik(r, b)).length})`,
  ];
  const open = ({ project: { ref, pos } }: OverzichtRij, code?: string) =>
    onOpen(ref, code === pos.current ? undefined : code);

  return (
    <>
      <div className="ib-overhead">
        <h2>Projecten</h2>
        <Chips
          label="Weergave"
          value={weergave}
          onChange={onWeergave}
          options={[
            ['tabel', 'Tabel'],
            ['planning', 'Planning'],
          ]}
        />
      </div>
      <div className="ib-filters">
        <Chips
          label="Filter projecten"
          value={bereik}
          onChange={setBereik}
          options={[
            optie('alle', 'Alle'),
            optie('mijn', 'Mijn projecten'),
            optie('late', PROJECT_LABEL.late),
            optie('soon', PROJECT_LABEL.soon),
          ]}
        />
        <label>
          <span>Fase</span>
          <select value={fase} onChange={(e) => setFase(e.target.value)}>
            <option value="alle">Alle fasen</option>
            {MAIN_PHASES.filter((m) => m.inIou).map((m) => (
              <optgroup key={m.code} label={`${m.nr}. ${m.name}`}>
                <option value={m.code}>
                  Heel {m.nr}. {m.name}
                </option>
                {subPhasesOf(m.code).map((s) => (
                  <option key={s.code} value={s.code}>
                    {shortCode(s.code)} {s.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          <span>Zoeken</span>
          <input
            type="search"
            value={zoek}
            onChange={(e) => setZoek(e.target.value)}
            placeholder="Nummer, naam of projectleider"
          />
        </label>
      </div>
      {error && (
        <p className="ib-err" role="alert">
          De lopende projecten konden niet worden opgehaald. Je ziet alleen voorbeelden.
        </p>
      )}
      {planning.error && (
        <p className="ib-err" role="alert">
          De planning kon niet worden opgehaald. Projectleiders, deadlines en verwachtingen
          ontbreken.
        </p>
      )}
      {taken.error && (
        <p className="ib-err" role="alert">
          De open acties konden niet worden opgehaald.
        </p>
      )}
      <section className="ib-panel flush">
        {laden ? (
          <p className="ib-empty pad">Projecten laden…</p>
        ) : rijen.length === 0 ? (
          <p className="ib-empty pad">
            Geen projecten binnen dit filter.{' '}
            <button
              type="button"
              className="ib-link"
              onClick={() => {
                setBereik('alle');
                setFase('alle');
                setZoek('');
              }}
            >
              Filters wissen
            </button>
          </p>
        ) : weergave === 'tabel' ? (
          <ProjectTabel rijen={rijen} onOpen={open} />
        ) : (
          <ProjectPlanning rijen={rijen} alle={alle} vandaag={calendarDay(nu)} onOpen={open} />
        )}
      </section>
    </>
  );
}
