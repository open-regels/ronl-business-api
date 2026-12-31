import { useRef, useState } from 'react';
import { calendarDay, phaseIndex, type BoardUser, type KeycloakUser } from '@ronl/shared';
import type { BoardPlek, ProjectRef } from '../../pages/infra-board/board-plek';
import {
  liveProjecten,
  vindProject,
  voorbeeldProjecten,
  type BordProject,
} from '../../pages/infra-board/bord-project';
import { defaultSubPhase, MAIN_PHASES } from '../../pages/infra-board/phases';
import { buildSchedule, projectStatus, type PlanStatus } from '../../pages/infra-board/planning';
import { RIP_PHASES, ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';
import { opEenRegel, taakStatus } from '../../pages/infra-board/taken';
import {
  useInstanceDocuments,
  useLogboek,
  useOpenTasks,
  usePlanning,
  useRipActiveAcrossPhases,
  useRipCompletedAcrossPhases,
  type RipPhaseCompletedRow,
  type RipPhaseInstanceRow,
} from '../../services/infra.api';
import { useViewer } from '../process/useViewer';
import { Badge } from './bord-ui';
import Deelfase from './Deelfase';
import PhaseBar from './PhaseBar';
import ProjectKiezer from './ProjectKiezer';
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
  fase,
  user,
  onFase,
  kiezer,
}: {
  project: BordProject;
  planning: ReturnType<typeof usePlanning>;
  fase?: string;
  user: KeycloakUser | null;
  onFase: (fase: string | undefined) => void;
  kiezer: React.ReactNode;
}) {
  const viewer = useViewer();
  const ik: BoardUser = { id: viewer.userId ?? '', roles: viewer.roles };
  const vandaag = calendarDay(new Date());
  const { pos, runs, plan } = project;
  const live = project.sleutel !== null;
  const { reload: reloadProjecten } = useRipActiveAcrossPhases();
  const { data: openTaken, reload: reloadTaken } = useOpenTasks();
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
  const { data: docs } = useInstanceDocuments(huidig.run?.instanceId ?? null, docsTick);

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
  const team = {
    projectleider: projectleider?.id ?? null,
    projectondersteuner: projectondersteuner?.id ?? null,
  };
  const namen = new Map<string, string>();
  for (const { door } of log.data ?? []) namen.set(door.id, door.naam);
  for (const p of planning.data?.projecten ?? []) {
    for (const lid of [p.projectleider, p.projectondersteuner])
      if (lid) namen.set(lid.id, lid.naam);
  }
  if (user?.name) namen.set(ik.id, user.name);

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
                <Zaakmap docs={docs} />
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
          team={team}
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
          }}
          docsTick={docsTick}
          log={log}
        />
      )}
    </>
  );
}

/** Tab "Mijn projecten". */
export default function MijnProjecten({ project: ref, fase, user, onGa }: Props) {
  const { userId } = useViewer();
  const planning = usePlanning();
  const active = useRipActiveAcrossPhases();
  const completed = useRipCompletedAcrossPhases();
  // The two lists are read again together. Between the two answers a project
  // that just moved on is in neither, or in the wrong place, so the page keeps
  // the last pair that belongs together.
  const lijsten = useRef<{ active: RipPhaseInstanceRow[]; completed: RipPhaseCompletedRow[] }>();
  if (active.data && completed.data && !active.loading && !completed.loading)
    lijsten.current = { active: active.data, completed: completed.data };
  const rijen = lijsten.current;

  const live = liveProjecten(rijen?.active ?? null, rijen?.completed ?? null, planning.data);
  const voorbeelden = voorbeeldProjecten(live);
  const project =
    ref &&
    vindProject(
      ref,
      [...live, ...voorbeelden],
      [...(rijen?.active ?? []), ...(rijen?.completed ?? [])]
    );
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
        fase={fase}
        user={user}
        onFase={(code) => onGa({ tab: 'project', project: ref, fase: code })}
        kiezer={kiezer}
      />
    );
  const laden = !rijen && !active.error && !completed.error;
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
