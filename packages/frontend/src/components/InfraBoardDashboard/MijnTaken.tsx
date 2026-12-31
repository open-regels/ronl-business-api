import { useState } from 'react';
import { calendarDay, type BoardUser, type KeycloakUser, type Task } from '@ronl/shared';
import type { BoardPlek } from '../../pages/infra-board/board-plek';
import { mijnRuns, mijnTaken } from '../../pages/infra-board/mijn-taken';
import {
  inFilter,
  opEenRegel,
  TAAK_FILTERS,
  telTaken,
  type TaakFilter,
} from '../../pages/infra-board/taken';
import { useFinishedTasks, useOpenTasks, usePhaseModels } from '../../services/infra.api';
import { useViewer } from '../process/useViewer';
import { Chips, Stats } from './bord-ui';
import TaskTable from './TaskTable';
import { namenVan, useBordProjecten } from './useBordProjecten';

/** Tab "Mijn taken": what this user has to do, in every live project. */
export default function MijnTaken({
  user,
  onGa,
}: {
  user: KeycloakUser | null;
  onGa: (plek: BoardPlek) => void;
}) {
  const viewer = useViewer();
  const ik: BoardUser = { id: viewer.userId ?? '', roles: viewer.roles };
  const vandaag = calendarDay(new Date());
  const { planning, live, rijen, error, reload: reloadProjecten } = useBordProjecten();
  const open = useOpenTasks();
  const klaar = useFinishedTasks();
  const [filter, setFilter] = useState<TaakFilter>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  /** The task just completed here; its panel is gone by then. */
  const [voltooid, setVoltooid] = useState<string | null>(null);

  const runs = mijnRuns({
    ik,
    projecten: live,
    rijen: rijen ?? [],
    open: open.data ?? [],
    klaar: klaar.data ?? [],
  });
  const modellen = usePhaseModels([...new Set(runs.map((r) => r.rij.phaseCode))].sort());
  const taken = mijnTaken(runs, modellen.data ?? new Map(), planning.data?.eigenDeadlines ?? {});
  const projecten = new Map(taken.map((t) => [t.id, t.project]));

  const mislukt = error || (open.error && !open.data);
  // Deadlines and the unclaimed tasks need the plan, the teams and the models.
  const laden =
    !mislukt &&
    (!rijen ||
      !open.data ||
      (!planning.data && !planning.error) ||
      (!klaar.data && !klaar.error) ||
      (!modellen.data && !modellen.error));

  const kies = (id: string | null) => {
    setVoltooid(null);
    setOpenId(id);
  };

  return (
    <>
      <h2 className="ib-sr">Mijn taken</h2>
      {!laden && !mislukt && <Stats {...telTaken(taken, vandaag)} />}
      <Chips label="Filter taken" options={TAAK_FILTERS} value={filter} onChange={setFilter} />
      <section className="ib-panel">
        {voltooid && (
          <p className="ib-ok" role="status">
            Taak voltooid: {voltooid}
          </p>
        )}
        {planning.error && (
          <p className="ib-err" role="alert">
            De planning kon niet worden opgehaald. Deadlines ontbreken, en ook open taken in je
            projecten die nog niemand heeft geclaimd.
          </p>
        )}
        {filter === 'done' && klaar.error && (
          <p className="ib-err" role="alert">
            Je afgeronde taken konden niet worden opgehaald. Probeer het later opnieuw.
          </p>
        )}
        <TaskTable
          taken={laden || mislukt ? [] : taken.filter(inFilter(filter, vandaag))}
          ik={ik}
          projectVan={(t) => projecten.get(t.id)!}
          onProject={(t) => {
            const { ref, pos } = projecten.get(t.id)!;
            const fase = t.fase === pos.current ? undefined : t.fase;
            onGa({ tab: 'project', project: ref, ...(fase ? { fase } : {}) });
          }}
          namen={namenVan(planning.data, user)}
          vandaag={vandaag}
          openId={openId}
          onOpen={kies}
          acties={{
            onVoltooid: (task: Task) => {
              // The list still holds the task until it is read again; its panel closes now.
              setOpenId(null);
              setVoltooid(opEenRegel(task.name));
              open.reload();
              klaar.reload();
              reloadProjecten();
            },
            onGeclaimd: open.reload,
            onDeadline: planning.reload,
            onBeheer: (taak) => onGa({ tab: 'beheer', taak }),
          }}
          leeg={
            laden
              ? 'Taken laden…'
              : mislukt
                ? 'Je taken konden niet worden opgehaald. Probeer het later opnieuw.'
                : filter === 'late'
                  ? 'Je hebt geen taken die te laat zijn.'
                  : taken.length === 0
                    ? 'Er staan geen taken op jouw naam.'
                    : 'Geen taken binnen dit filter.'
          }
        />
      </section>
    </>
  );
}
