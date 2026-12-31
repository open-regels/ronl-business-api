import { useState } from 'react';
import type { BoardUser, LogRegel, Task } from '@ronl/shared';
import type { BordProject } from '../../pages/infra-board/bord-project';
import { datum } from '../../pages/infra-board/datum';
import type { Segment } from '../../pages/infra-board/planning';
import { ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';
import { stappenVanRun, stappenVanVoorbeeld } from '../../pages/infra-board/stap-status';
import { inFilter, TAAK_FILTERS, telTaken, type TaakFilter } from '../../pages/infra-board/taken';
import type { AsyncState } from '../../services/infra.api';
import DocumentsPanel, { type VerwachtDocument } from '../rip-documents/DocumentsPanel';
import type { InstanceDocumentsData } from '../../services/rip-documents.types';
import { Chips, Stats } from './bord-ui';
import Logboek from './Logboek';
import ProcessPanel from './ProcessPanel';
import TaskTable, { type TaakActies } from './TaskTable';
import type { DeelfaseGegevens } from './useDeelfase';

/** Dates of the sub-phase: what happened, or what the plan expects. */
function Planning({ segment, trekker }: { segment?: Segment; trekker: string }) {
  return (
    <dl className="ib-facts small">
      {segment && (
        <>
          <div>
            <dt>{segment.state === 'planned' ? 'Verwachte start' : 'Gestart'}</dt>
            <dd>{datum(segment.from)}</dd>
          </div>
          <div>
            <dt>{segment.state === 'done' ? 'Afgerond' : 'Verwacht gereed'}</dt>
            <dd>
              {segment.overdueFrom
                ? `${datum(segment.overdueFrom)}, verstreken`
                : datum(segment.to)}
            </dd>
          </div>
        </>
      )}
      <div>
        <dt>Trekker</dt>
        <dd>{trekker}</dd>
      </div>
    </dl>
  );
}

/** One sub-phase of a project: its tasks, its process, its documents, and the project's log. */
export default function Deelfase({
  project,
  code,
  gegevens,
  segment,
  ik,
  namen,
  vandaag,
  voltooid,
  onOpen,
  acties,
  docsTick,
  documenten,
  log,
}: {
  project: BordProject;
  code: string;
  gegevens: DeelfaseGegevens;
  segment?: Segment;
  ik: BoardUser;
  namen: ReadonlyMap<string, string>;
  vandaag: Date;
  /** The task just completed here; its panel is gone by then. */
  voltooid: string | null;
  /** Another task is opened. */
  onOpen: () => void;
  acties: TaakActies;
  docsTick: number;
  /** The documents of this run, when the page already read them. */
  documenten?: AsyncState<InstanceDocumentsData>;
  log: { data: LogRegel[] | null; loading: boolean };
}) {
  const { status, run, history, model, taken } = gegevens;
  const [filter, setFilter] = useState<TaakFilter>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const { name, lead } = ripPhaseByCode(code)!;
  const titel = `${code} ${name}`;
  const voorbeeld = project.sleutel === null;
  const open = taken.filter((t) => !t.klaarOp);

  const kies = (id: string | null) => {
    onOpen();
    setOpenId(id);
  };
  /** From the diagram or a document: show that task in the list, and bring it into view. */
  const openTaak = (id: string) => {
    setFilter('open');
    kies(id);
    requestAnimationFrame(() =>
      document.getElementById('taken')?.scrollIntoView({ block: 'start' })
    );
  };
  const tabel = {
    ik,
    projectVan: () => project,
    namen,
    vandaag,
    openId,
    onOpen: kies,
    acties: {
      ...acties,
      // The list still holds the task until it is read again; its panel closes now.
      onVoltooid: (task: Task) => {
        setOpenId(null);
        acties.onVoltooid(task);
      },
    },
  };

  const zonderTaken = voorbeeld
    ? 'Dit is een voorbeeldproject. Het heeft geen taken.'
    : status === 'done'
      ? 'Alle taken in deze deelfase zijn afgerond. Je ziet ze in het schema hieronder.'
      : 'Er zijn nog geen taken. Ze verschijnen zodra deze deelfase start.';
  const toelichting =
    status === 'todo'
      ? `Deze deelfase is nog niet gestart${segment ? `; verwachte start ${datum(segment.from)}` : ''}. Dit is de route die het project gaat volgen.`
      : voorbeeld
        ? 'Dit is een voorbeeldproject. De voortgang in het schema is niet echt.'
        : !run
          ? 'Deze deelfase is afgerond, maar de stappen ervan zijn niet bekend in de IOU.'
          : status === 'done'
            ? `Deze deelfase is afgerond op ${datum(run.end ?? run.start)}. Kies een stap om te zien wat er is gedaan.`
            : null;
  // What the process will ask for; only true for a sub-phase that still has to start.
  const verwacht: VerwachtDocument[] =
    status !== 'todo'
      ? []
      : (model.data?.nodes ?? []).flatMap((n) => [
          ...(n.docs ?? []).map((naam) => ({ naam, kind: 'A' as const })),
          ...(n.linkedDocs ?? []).map((naam) => ({ naam, kind: 'B' as const })),
        ]);
  const uniek = [...new Map(verwacht.map((v) => [v.naam, v])).values()];
  const mijnOpen = open.filter((t) => t.task);

  return (
    <>
      <section className="ib-panel" id="taken">
        <div className="ib-panel-head">
          <div>
            <h2>Taken en planning</h2>
            <p className="ib-proc-title">{titel}</p>
          </div>
          <Planning segment={segment} trekker={lead} />
        </div>
        {voltooid && (
          <p className="ib-ok" role="status">
            Taak voltooid: {voltooid}
          </p>
        )}
        {history.error && (
          <p className="ib-err" role="alert">
            De voortgang van deze deelfase kon niet worden opgehaald. Mogelijk ontbreken er taken.
          </p>
        )}
        {status === 'current' && !voorbeeld ? (
          <>
            <Stats {...telTaken(taken, vandaag)} />
            <Chips
              label="Filter taken"
              options={TAAK_FILTERS}
              value={filter}
              onChange={setFilter}
            />
            <TaskTable
              {...tabel}
              taken={taken.filter(inFilter(filter, vandaag))}
              leeg={history.loading ? 'Taken laden…' : 'Geen taken binnen dit filter.'}
            />
          </>
        ) : (
          <TaskTable
            {...tabel}
            taken={taken}
            leeg={run && history.loading ? 'Taken laden…' : zonderTaken}
          />
        )}
      </section>
      <ProcessPanel
        titel={titel}
        toelichting={toelichting}
        model={model.data}
        laden={model.loading}
        statusById={
          voorbeeld
            ? stappenVanVoorbeeld(model.data, status)
            : stappenVanRun(run ? (history.data ?? []) : [], taken, vandaag)
        }
        open={open}
        vandaag={vandaag}
        onOpenTaak={openTaak}
      />
      <DocumentsPanel
        key={run?.instanceId}
        instanceId={run?.instanceId ?? null}
        phaseCode={code}
        runs={project.runs}
        verwacht={uniek}
        leeg={
          voorbeeld && status !== 'todo'
            ? 'Dit is een voorbeeldproject. Het heeft geen documenten.'
            : !run && status === 'done'
              ? 'De documenten van deze deelfase zijn niet bekend in de IOU.'
              : 'Deze deelfase levert geen documenten op.'
        }
        openTaskKeys={new Set(mijnOpen.map((t) => t.nodeId))}
        onOpenTask={(key) => {
          const t = mijnOpen.find((x) => x.nodeId === key);
          if (t) openTaak(t.id);
        }}
        refreshKey={docsTick}
        gelezen={documenten}
      />
      {!voorbeeld && (
        <section className="ib-panel">
          <h2>Wijzigingen in dit project</h2>
          {log.data ? (
            <Logboek regels={log.data} namen={namen} />
          ) : (
            <p className="ib-empty">
              {log.loading
                ? 'Wijzigingen laden…'
                : 'De wijzigingen konden niet worden opgehaald. Probeer het later opnieuw.'}
            </p>
          )}
        </section>
      )}
    </>
  );
}
