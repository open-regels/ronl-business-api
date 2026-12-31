import { subPhaseStatus, type PhaseStatus, type Position } from '@ronl/shared';
import {
  MAIN_PHASES,
  mainPhaseStatus,
  shortCode,
  subPhasesOf,
} from '../../pages/infra-board/phases';

const TEXT: Record<PhaseStatus, string> = {
  done: 'Afgerond',
  current: 'Hier is het project',
  todo: 'Nog niet gestart',
};

function State({ status, text }: { status: PhaseStatus; text?: string }) {
  return (
    <span className="ib-ph-state">
      {status === 'done' && (
        <span className="tick" aria-hidden="true">
          ✓
        </span>
      )}
      {status === 'current' && <span className="dot" aria-hidden="true" />}
      {text ?? TEXT[status]}
    </span>
  );
}

/**
 * The six main phases and, under them, the sub-phases of the selected one.
 *
 * Three facts, three separate signals, on both rows:
 *   finished  → green top border and a tick   (class 'done')
 *   project is here → orange dot              (class 'current')
 *   selected  → blue fill                     (aria-pressed)
 * Selecting never changes the first two: they come from the project's position.
 */
export default function PhaseBar({
  pos,
  main,
  sub,
  onMain,
  onSub,
}: {
  pos: Position;
  main: string;
  sub: string | null;
  onMain: (code: string) => void;
  onSub: (code: string) => void;
}) {
  const sel = MAIN_PHASES.findIndex((m) => m.code === main);
  const { nr, name } = MAIN_PHASES[sel];
  const subs = subPhasesOf(main);
  const waitingAfter = pos.state === 'wachtend' ? pos.current : null;
  return (
    <div className="ib-phases">
      <div className="ib-mainphases" role="group" aria-label="Hoofdfasen">
        {MAIN_PHASES.map((m) => {
          const st = mainPhaseStatus(m.code, pos);
          const all = subPhasesOf(m.code);
          const ready = all.filter((s) => subPhaseStatus(s.code, pos) === 'done').length;
          return (
            <button
              key={m.code}
              type="button"
              className={`ib-ph ${st}`}
              aria-pressed={m.code === main}
              onClick={() => onMain(m.code)}
            >
              <span className="nr">{m.nr}</span> <span className="nm">{m.name}</span>{' '}
              <State
                status={st}
                text={
                  st === 'current' && all.length > 1
                    ? `${ready} van ${all.length} afgerond`
                    : undefined
                }
              />
            </button>
          );
        })}
      </div>

      <div className="ib-subbar" style={{ ['--sel' as string]: sel }}>
        <h2 className="ib-subbar-h">
          Deelfasen van {nr}. {name}
        </h2>
        {subs.length === 0 ? (
          <p>De verkenning verloopt buiten de IOU en heeft hier geen deelfasen.</p>
        ) : (
          <div className="ib-subphases" role="group" aria-label={`Deelfasen van ${name}`}>
            {subs.map((s) => (
              <button
                key={s.code}
                type="button"
                className={`ib-ph sub ${subPhaseStatus(s.code, pos)}`}
                aria-pressed={s.code === sub}
                onClick={() => onSub(s.code)}
              >
                <span className="nr">{shortCode(s.code)}</span> <span className="nm">{s.name}</span>{' '}
                <State
                  status={subPhaseStatus(s.code, pos)}
                  text={waitingAfter === s.code ? 'Afgerond, volgende nog niet gestart' : undefined}
                />
              </button>
            ))}
          </div>
        )}
        <ul className="ib-phlegend" aria-label="Legenda">
          <li>
            <i className="g" />
            Afgerond
          </li>
          <li>
            <i className="o" />
            Hier is het project
          </li>
          <li>
            <i className="b" />
            Geselecteerd
          </li>
        </ul>
      </div>
    </div>
  );
}
