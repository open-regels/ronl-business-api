import { useEffect, useRef, useState } from 'react';
import { calendarDay, phaseIndex, type BoardUser, type KeycloakUser } from '@ronl/shared';
import type { BoardPlek, ProjectRef } from '../../pages/infra-board/board-plek';
import {
  vindProject,
  voorbeeldProjecten,
  type BordProject,
} from '../../pages/infra-board/bord-project';
import { defaultSubPhase, MAIN_PHASES } from '../../pages/infra-board/phases';
import { buildSchedule, projectStatus, type PlanStatus } from '../../pages/infra-board/planning';
import { RIP_PHASES, ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';
import { opEenRegel, taakStatus } from '../../pages/infra-board/taken';
import { useInstanceDocuments, useLogboek, useOpenTasks } from '../../services/infra.api';
import { useViewer } from '../process/useViewer';
import { Badge } from './bord-ui';
import Deelfase from './Deelfase';
import PhaseBar from './PhaseBar';
import ProjectKiezer from './ProjectKiezer';
import { namenVan, useBordProjecten } from './useBordProjecten';
import { useDeelfase } from './useDeelfase';
import { useFollowAutomaticSteps } from './useFollowAutomaticSteps';

/** The main phase without sub-phases; it runs outside the IOU. */
const VERKENNING = MAIN_PHASES.find((m) => !m.inIou)!;

const nuIn = ({ current, state }: BordProject['pos']): string =>
  state === 'afgerond'
    ? 'RIP afgerond'
    : state === 'wachtend'
      ? `${current} afgerond, wacht op start van ${RIP_PHASES[phaseIndex(current) + 1].code}`
      : `${current} ${ripPhaseByCode(current)!.name}`;

/** The project's case folder in eDOCS, as the documents of its run report it. */
function Zaakmap({ docs }: { docs: ReturnType<typeof useInstanceDocuments>['data'] }) {
  if (!docs) return <dd>–</dd>;
  const id = docs.edocsWorkspaceId;
  const naam = docs.variables?.edocsWorkspaceName;
  if (!id) return <dd>Nog niet aangemaakt</dd>;
  if (id.startsWith('stub-')) return <dd>Gesimuleerd (eDOCS stub)</dd>;
  return (
    <dd>
      <span className="ib-num">{id}</span>
      {typeof naam === 'string' && <small>{naam}</small>}
    </dd>
  );
}

interface Props {
  /** The chosen project; none asks for one. */
  project?: ProjectRef;
  /** The chosen sub-phase, or Verkenning; none follows the project. */
  fase?: string;
  user: KeycloakUser | null;
  onGa: (plek: BoardPlek) => void;
}

/** The chosen project: where it is, and the tasks, process and documents of one sub-phase. */
function Project({
  project,
  planning,
  reloadProjecten,
  fase,
  user,
  onFase,
  onBeheer,
  kiezer,
}: {
  project: BordProject;
  planning: ReturnType<typeof useBordProjecten>['planning'];
  reloadProjecten: () => void;
  fase?: string;
  user: KeycloakUser | null;
  onFase: (fase: string | undefined) => void;
  onBeheer: (taskId: string) => void;
  kiezer: React.ReactNode;
}) {
  const viewer = useViewer();
  const ik: BoardUser = { id: viewer.userId ?? '', roles: viewer.roles };
  const vandaag = calendarDay(new Date());
  const { pos, runs, plan } = project;
  const live = project.sleutel !== null;
  const { data: openTaken, loading: takenLaden, reload: reloadTaken } = useOpenTasks();
  const log = useLogboek(project.sleutel);
  /** Bumped on every completion and when the automatic steps finish, so the documents are read again. */
  const [docsTick, setDocsTick] = useState(0);
  /** Last completed task, kept so the confirmation outlives the panel. */
  const [voltooid, setVoltooid] = useState<string | null>(null);

  const sub = fase === VERKENNING.code ? null : (fase ?? pos.current);
  const eigenDeadlines = planning.data?.eigenDeadlines ?? {};
  const huidig = useDeelfase(project, pos.current, openTaken ?? [], eigenDeadlines);
  // A finished sub-phase shows its OWN run, not the current instance: that one
  // has none of the other sub-phase's steps.
  const ander = useDeelfase(
    project,
    sub === pos.current ? null : sub,
    openTaken ?? [],
    eigenDeadlines
  );
  const documenten = useInstanceDocuments(huidig.run?.instanceId ?? null, docsTick);

  // The task list and the history are read side by side. A task the engine
  // creates in between is in the history only, and could not be claimed until
  // the page was refreshed. So the list is read once more for each such task;
  // once, because a task for another role never gets into it.
  const zonderTaak =
    takenLaden || huidig.history.loading
      ? ''
      : huidig.taken
          .filter((t) => !t.klaarOp && !t.task)
          .map((t) => t.id)
          .join();
  const nagelezen = useRef(new Set<string>());
  useEffect(() => {
    const nieuw = zonderTaak.split(',').filter((id) => id && !nagelezen.current.has(id));
    if (!nieuw.length) return;
    nieuw.forEach((id) => nagelezen.current.add(id));
    reloadTaken();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloadTaken is new on every render
  }, [zonderTaak]);

  // After a completion the engine's worker runs the next automatic steps on
  // its own time; follow them so the diagram and the next task catch up.
  const automatisch = useFollowAutomaticSteps(live ? huidig.history.data : null, {
    enabled: live,
    refresh: () => {
      huidig.history.reload();
      reloadTaken();
    },
    onSettled: () => {
      setDocsTick((t) => t + 1);
      reloadProjecten();
    },
  });

  const schema = plan && live ? buildSchedule(runs, pos, vandaag, plan.lines) : [];
  const open = huidig.taken
    .filter((t) => !t.klaarOp)
    .map((t) => taakStatus(t, vandaag))
    .filter((s): s is Exclude<PlanStatus, 'done'> => !!s && s !== 'done');
  // Only said once the deadlines behind it are known.
  const bekend =
    !!plan && (pos.state !== 'loopt' || (!!huidig.history.data && !!huidig.model.data));

  const { projectleider, projectondersteuner } = project.team;
  const namen = new Map<string, string>();
  for (const { door } of log.data ?? []) namen.set(door.id, door.naam);
  for (const [id, naam] of namenVan(planning.data, user)) namen.set(id, naam);

  const kiesSub = (code: string | null) =>
    onFase(code === null ? VERKENNING.code : code === pos.current ? undefined : code);

  return (
    <>
      <div className="ib-projhead">
        {kiezer}
        <dl className="ib-facts">
          <div>
            <dt>Nu in</dt>
            <dd>{nuIn(pos)}</dd>
          </div>
          {live ? (
            <>
              <div>
                <dt>Projectleider</dt>
                <dd>{projectleider?.naam ?? 'Niet ingevuld'}</dd>
              </div>
              <div>
                <dt>Projectondersteuner</dt>
                <dd>{projectondersteuner?.naam ?? 'Niet ingevuld'}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{bekend ? <Badge status={projectStatus(pos, schema, open)} /> : '–'}</dd>
              </div>
              <div>
                <dt>Zaakmap eDOCS</dt>
                <Zaakmap docs={documenten.data} />
              </div>
            </>
          ) : (
            <div>
              <dt>Status</dt>
              <dd>Voorbeeldproject</dd>
            </div>
          )}
        </dl>
      </div>

      <PhaseBar
        pos={pos}
        main={sub ? ripPhaseByCode(sub)!.stage : VERKENNING.code}
        sub={sub}
        onMain={(main) => kiesSub(defaultSubPhase(main, pos))}
        onSub={kiesSub}
      />

      {automatisch.busy.length > 0 && (
        <p className="ib-bezig" role="status">
          {automatisch.timedOut
            ? `${automatisch.busy.join(', ')} duurt langer dan verwacht. Vernieuw de pagina later om de voortgang te zien.`
            : `Automatische stap bezig: ${automatisch.busy.join(', ')}. De pagina werkt zichzelf bij.`}
        </p>
      )}
      {live && planning.error && (
        <p className="ib-err" role="alert">
          De planning kon niet worden opgehaald. Deadlines en het projectteam ontbreken.
        </p>
      )}

      {sub === null ? (
        <section className="ib-panel">
          <h2>{VERKENNING.name}</h2>
          <p className="ib-empty">
            Voor deze fase staan geen taken, processchema of documenten in de IOU. De IOU volgt een
            project vanaf 2.1 Projectplan planvoorbereiding.
          </p>
        </section>
      ) : (
        <Deelfase
          key={sub}
          project={project}
          code={sub}
          gegevens={sub === pos.current ? huidig : ander}
          segment={schema.find((s) => s.code === sub)}
          ik={ik}
          namen={namen}
          vandaag={vandaag}
          voltooid={voltooid}
          onOpen={() => setVoltooid(null)}
          acties={{
            onVoltooid: (task) => {
              setVoltooid(opEenRegel(task.name));
              setDocsTick((t) => t + 1);
              reloadTaken();
              huidig.history.reload();
              reloadProjecten();
              log.reload();
            },
            onGeclaimd: () => {
              reloadTaken();
              log.reload();
            },
            onDeadline: () => {
              planning.reload();
              log.reload();
            },
            onBeheer,
          }}
          docsTick={docsTick}
          documenten={sub === pos.current ? documenten : undefined}
          log={log}
        />
      )}
    </>
  );
}

/** Tab "Mijn projecten". */
export default function MijnProjecten({ project: ref, fase, user, onGa }: Props) {
  const { userId } = useViewer();
  const { planning, live, rijen, error, reload } = useBordProjecten();
  const voorbeelden = voorbeeldProjecten(live);
  const project = ref && vindProject(ref, [...live, ...voorbeelden], rijen ?? []);
  const kiezer = (
    <ProjectKiezer
      gekozen={project?.ref ?? ref}
      live={live}
      voorbeelden={voorbeelden}
      gebruikerId={userId}
      onKies={(gekozen) => onGa({ tab: 'project', project: gekozen })}
    />
  );
  if (project)
    return (
      <Project
        key={project.sleutel ?? project.ref.nr}
        project={project}
        planning={planning}
        reloadProjecten={reload}
        fase={fase}
        user={user}
        onFase={(code) => onGa({ tab: 'project', project: ref, fase: code })}
        onBeheer={(taak) => onGa({ tab: 'beheer', taak })}
        kiezer={kiezer}
      />
    );
  const laden = !rijen && !error;
  return (
    <>
      <div className="ib-projhead">{kiezer}</div>
      {(ref || !rijen) && (
        <section className="ib-panel">
          <p className="ib-empty">
            {laden
              ? 'Bezig met laden…'
              : rijen
                ? 'Dit project is niet gevonden. Kies een ander project.'
                : 'De projecten konden niet worden opgehaald. Probeer het later opnieuw.'}
          </p>
        </section>
      )}
    </>
  );
}
