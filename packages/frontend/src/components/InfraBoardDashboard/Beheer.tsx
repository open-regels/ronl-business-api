import { totalDays, type BoardUser } from '@ronl/shared';
import type { BoardPlek } from '../../pages/infra-board/board-plek';
import {
  BEHEER_ONDERDELEN,
  EIGEN_PANEEL,
  PLANNING_SECTION_ID,
  ZAAKMAP_SECTION_ID,
} from '../../pages/infra-board/board.config';
import { weken } from '../../pages/infra-board/plan-tekst';
import { usePlanVersies, useRipOpenTasks } from '../../services/infra.api';
import { useViewer } from '../process/useViewer';
import ProjectStarten from './ProjectStarten';
import TakenBeheren from './TakenBeheren';
import { useBordProjecten } from './useBordProjecten';

/** Beheer's start page: start a project, manage tasks, and the way to everything else. */
export default function Beheer({
  taak,
  onGa,
}: {
  /** Opened from a task: that one is chosen. */
  taak?: string;
  onGa: (plek: BoardPlek) => void;
}) {
  const viewer = useViewer();
  const ik: BoardUser = { id: viewer.userId ?? '', roles: viewer.roles };
  const { planning, live, rijen, error, reload } = useBordProjecten();
  const taken = useRipOpenTasks();
  const plan = usePlanVersies().data?.[0];
  const personen = planning.data?.personen ?? [];
  const opnieuw = () => {
    taken.reload();
    planning.reload();
    reload();
  };
  const open = (onderdeel: string) => onGa({ tab: 'beheer', onderdeel });
  return (
    <>
      <h2 className="ib-sr">Beheer</h2>
      <div className="ib-manage">
        <ProjectStarten
          ik={ik}
          personen={personen}
          live={rijen && live}
          planVersie={plan?.versie}
          onGestart={opnieuw}
          onOpenProject={(project) => onGa({ tab: 'project', project })}
        />
        <TakenBeheren
          key={taak ?? ''}
          ik={ik}
          live={live}
          // A person's rights in a project come with the planning.
          taken={rijen && planning.data ? taken.data : null}
          mislukt={error || planning.error || taken.error}
          personen={personen}
          gekozen={taak}
          onGewijzigd={opnieuw}
        />
        <div className="ib-stack">
          <section className="ib-panel">
            <h2>3. Zaakmap-sjabloon</h2>
            <p>
              De mapstructuur die elk nieuw project in eDOCS krijgt, met de sjablonen per map. Een
              nieuwe versie geldt alleen voor projecten die daarna starten.
            </p>
            <button type="button" className="ib-btn" onClick={() => open(ZAAKMAP_SECTION_ID)}>
              Zaakmap-sjabloon openen
            </button>
          </section>
          <section className="ib-panel">
            <h2>4. Standaardplanning</h2>
            <p>
              De stappen en doorlooptijden waarmee elk nieuw project begint en waaruit de IOU de
              deadlines berekent.
              {plan &&
                ` Nu versie ${plan.versie}, ${weken(totalDays(plan.inhoud.lines))} in totaal.`}
            </p>
            <button type="button" className="ib-btn" onClick={() => open(PLANNING_SECTION_ID)}>
              Standaardplanning openen
            </button>
          </section>
        </div>
        <section className="ib-panel wide">
          <h2>Meer beheer</h2>
          <ul className="ib-more">
            {BEHEER_ONDERDELEN.filter((o) => !EIGEN_PANEEL.includes(o.id)).map((o) => (
              <li key={o.id}>
                <button type="button" className="ib-link" onClick={() => open(o.id)}>
                  {o.label}
                </button>
                <small>{o.uitleg}</small>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
