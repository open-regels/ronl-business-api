import { Fragment, useState } from 'react';
import { canManageTasks, isTaskOwner, type BoardUser, type Task } from '@ronl/shared';
import { teamIds, type BordProject } from '../../pages/infra-board/bord-project';
import { datum } from '../../pages/infra-board/datum';
import { shortCode } from '../../pages/infra-board/phases';
import { ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';
import { flip, type SortState } from '../../pages/infra-board/sorteer';
import { geldend, taakStatus, type BordTaak } from '../../pages/infra-board/taken';
import { Badge, SortTh } from './bord-ui';
import EigenDeadline from './EigenDeadline';
import TaskWorkPanel from './TaskWorkPanel';

type K = 'project' | 'status' | 'deadline';

const claimStatus = (ik: BoardUser, t: BordTaak): string =>
  t.klaarOp
    ? 'Afgerond'
    : !t.assignee
      ? 'Open'
      : isTaskOwner(ik, { ...t, candidateGroups: [] })
        ? 'Geclaimd door jou'
        : 'Geclaimd';

/** What happens on the board when something changes in a task. */
export interface TaakActies {
  onVoltooid: (task: Task) => void;
  onGeclaimd: () => void;
  onDeadline: () => void;
  /** Opens Beheer with this task chosen. */
  onBeheer: (taskId: string) => void;
}

export default function TaskTable({
  taken,
  ik,
  projectVan,
  onProject,
  namen,
  vandaag,
  openId,
  onOpen,
  acties,
  leeg,
}: {
  taken: BordTaak[];
  ik: BoardUser;
  projectVan: (t: BordTaak) => BordProject;
  /** Opens a task's project; with it the table also shows which one that is. */
  onProject?: (t: BordTaak) => void;
  /** Names by user id, as far as the board knows them. */
  namen: ReadonlyMap<string, string>;
  vandaag: Date;
  openId: string | null;
  onOpen: (id: string | null) => void;
  acties: TaakActies;
  leeg: string;
}) {
  const [sort, setSort] = useState<SortState<K>>({ key: 'deadline', asc: true });
  const on = (k: K) => setSort((s) => flip(s, k));
  if (!taken.length) return <p className="ib-empty">{leeg}</p>;

  // A task without a known deadline comes last.
  const dag = (t: BordTaak) => geldend(t)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const rijen = [...taken].sort(
    (a, b) =>
      (sort.asc ? 1 : -1) *
      (sort.key === 'deadline'
        ? dag(a) - dag(b)
        : sort.key === 'project'
          ? projectVan(a).ref.nr.localeCompare(projectVan(b).ref.nr, 'nl')
          : claimStatus(ik, a).localeCompare(claimStatus(ik, b), 'nl'))
  );

  return (
    <div className="ib-scroll" tabIndex={0} role="region" aria-label="Taken">
      <table className="ib-table">
        <thead>
          <tr>
            {onProject && (
              <SortTh k="project" sort={sort} onSort={on}>
                Project
              </SortTh>
            )}
            <th scope="col">Actie</th>
            <th scope="col">Actiehouder</th>
            <SortTh k="status" sort={sort} onSort={on}>
              Status
            </SortTh>
            <SortTh k="deadline" sort={sort} onSort={on}>
              Deadline
            </SortTh>
            {onProject && (
              <th scope="col">
                <span className="ib-sr">Naar project</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rijen.map((t) => {
            const open = openId === t.id;
            const project = projectVan(t);
            const beheert = canManageTasks(ik, teamIds(project.team));
            const eigenTaak = t.assignee === ik.id;
            const naam = t.assignee ? namen.get(t.assignee) : undefined;
            const datumNu = geldend(t);
            const status = taakStatus(t, vandaag);
            return (
              <Fragment key={t.id}>
                <tr className={open ? 'open' : ''} data-task-id={t.id} data-task-open={!t.klaarOp}>
                  {onProject && (
                    <td>
                      <span className="ib-num">{project.ref.nr}</span> {project.naam}
                      <small>
                        {shortCode(t.fase)} {ripPhaseByCode(t.fase)?.name}
                      </small>
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="ib-link"
                      aria-expanded={open}
                      onClick={() => onOpen(open ? null : t.id)}
                    >
                      {t.naam}
                    </button>
                  </td>
                  <td>
                    {naam ? (
                      <>
                        {naam}
                        <small>{t.rol}</small>
                      </>
                    ) : (
                      t.rol || '–'
                    )}
                  </td>
                  <td>{claimStatus(ik, t)}</td>
                  <td className="ib-nowrap">
                    {datumNu ? <span className="ib-num">{datum(datumNu)}</span> : 'Niet bekend'}{' '}
                    {status && <Badge status={status} />}
                    {t.eigen && t.deadline && !t.klaarOp && (
                      <small>
                        {t.eigen < t.deadline
                          ? `Eigen deadline; planning ${datum(t.deadline)}`
                          : 'Planning; eigen deadline vervalt'}
                      </small>
                    )}
                  </td>
                  {onProject && (
                    <td className="ib-nowrap">
                      <button type="button" className="ib-link" onClick={() => onProject(t)}>
                        Bekijk project <span className="ib-sr">{project.ref.nr}</span>
                      </button>
                    </td>
                  )}
                </tr>
                {open && (
                  <tr className="ib-detailrow">
                    <td colSpan={onProject ? 6 : 4}>
                      <div className="ib-detail">
                        <div>
                          {t.task && (!t.assignee || eigenTaak || beheert) ? (
                            <TaskWorkPanel
                              key={t.id}
                              task={t.task}
                              onDone={acties.onVoltooid}
                              onClaimed={acties.onGeclaimd}
                            />
                          ) : (
                            <>
                              <h3>{t.naam}</h3>
                              <p>
                                {t.klaarOp
                                  ? `Afgerond op ${datum(t.klaarOp)}.`
                                  : t.assignee
                                    ? `${naam ?? 'Een collega'} heeft deze taak geclaimd.`
                                    : `Deze taak is voor ${t.rol || 'een andere rol'}.`}
                              </p>
                            </>
                          )}
                          {!t.klaarOp && (
                            <EigenDeadline
                              taak={t}
                              vandaag={vandaag}
                              magWijzigen={eigenTaak || beheert}
                              onGewijzigd={acties.onDeadline}
                            />
                          )}
                        </div>
                        <div className="ib-detail-act">
                          {beheert && !t.klaarOp && (
                            <button
                              type="button"
                              className="ib-btn quiet"
                              onClick={() => acties.onBeheer(t.id)}
                            >
                              Taak beheren
                            </button>
                          )}
                          <button
                            type="button"
                            className="ib-btn quiet"
                            onClick={() => onOpen(null)}
                          >
                            Sluiten
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
