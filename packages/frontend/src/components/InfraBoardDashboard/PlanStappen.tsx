import { lineDays, PLAN_MAIN, totalDays, type PhaseTasks, type PlanLine } from '@ronl/shared';
import { shortCode, subPhasesOf } from '../../pages/infra-board/phases';
import {
  duur,
  metNieuweStap,
  stapGewijzigd,
  weken,
  werkdagen,
} from '../../pages/infra-board/plan-tekst';
import { RIP_PHASES, ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';

type Passing = PhaseTasks['fit'][number];

function Tijd({ passing, bekend }: { passing?: Passing; bekend: boolean }) {
  if (!bekend) return <span className="ib-soft">Niet bekend: het procesmodel ontbreekt</span>;
  if (!passing) return <span className="ib-soft">Telt mee in de volgende stap</span>;
  const { need, have } = passing;
  if (need > have)
    return (
      <span className="ib-tight">
        {need} dagen nodig, {have} beschikbaar
      </span>
    );
  return (
    <>
      Past: {need} van {have} dagen
    </>
  );
}

/** The cells of one step that can be edited. */
function Invoer({
  l,
  lagInvullen,
  onWijzig,
}: {
  l: PlanLine;
  lagInvullen: boolean;
  onWijzig: (deel: Partial<PlanLine>) => void;
}) {
  return (
    <>
      <th scope="row">
        <div className="step">
          <span className="ib-num nr">{l.nr}</span>
          <span>
            <input
              aria-label={`Omschrijving stap ${l.nr}`}
              maxLength={120}
              value={l.name}
              onChange={(e) => onWijzig({ name: e.target.value })}
            />
            <input
              aria-label={`Opmerking bij stap ${l.nr}`}
              placeholder="Opmerking"
              maxLength={300}
              value={l.note ?? ''}
              onChange={(e) => onWijzig({ note: e.target.value || undefined })}
            />
          </span>
        </div>
      </th>
      <td className="ib-nowrap">
        <span className="dur">
          <input
            type="number"
            min={1}
            max={520}
            aria-label={`Duur stap ${l.nr}`}
            value={l.amount || ''}
            onChange={(e) => onWijzig({ amount: Number(e.target.value) })}
          />
          <select
            aria-label={`Eenheid stap ${l.nr}`}
            value={l.unit}
            onChange={(e) => onWijzig({ unit: e.target.value as PlanLine['unit'] })}
          >
            <option value="w">weken</option>
            <option value="d">werkdagen</option>
          </select>
        </span>
        {lagInvullen && (
          <label className="lag">
            Vrij ervoor{' '}
            <input
              type="number"
              min={0}
              max={99}
              value={l.lag}
              onChange={(e) => onWijzig({ lag: Math.max(0, Math.floor(Number(e.target.value))) })}
            />{' '}
            werkdag(en)
          </label>
        )}
      </td>
      <td>
        <select
          aria-label={`Deelfase stap ${l.nr}`}
          value={l.phase}
          onChange={(e) => onWijzig({ phase: e.target.value })}
        >
          {RIP_PHASES.map((s) => (
            <option key={s.code} value={s.code}>
              {shortCode(s.code)} {s.name}
            </option>
          ))}
        </select>
      </td>
    </>
  );
}

/** The steps of the standard plan, per main phase; with `onWijzig` they can be edited. */
export default function PlanStappen({
  lines,
  basis,
  passing,
  bekend,
  onWijzig,
}: {
  lines: PlanLine[];
  /** The version the draft is compared with. */
  basis: PlanLine[];
  passing: ReadonlyMap<string, Passing>;
  /** Sub-phases whose process model is known. */
  bekend: ReadonlySet<string>;
  onWijzig?: (stappen: (oud: PlanLine[]) => PlanLine[]) => void;
}) {
  const totaal = totalDays(lines);
  let voor = 0;
  const begin = new Map(
    lines.map((l) => {
      const van = voor + l.lag;
      voor = van + lineDays(l);
      return [l.id, van];
    })
  );
  return (
    <div
      className="ib-scroll"
      tabIndex={0}
      role="region"
      aria-label="Stappen van de standaardplanning"
    >
      <table className={`ib-table ib-stdplan ${onWijzig ? 'edit' : ''}`}>
        <thead>
          <tr>
            <th scope="col">Stap</th>
            <th scope="col">Duur</th>
            <th scope="col">Deelfase op het board</th>
            <th scope="col">Tijd voor taken</th>
            {onWijzig ? (
              <th scope="col">
                <span className="ib-sr">Verwijderen</span>
              </th>
            ) : (
              <th scope="col" className="tl">
                Verloop, {weken(totaal)}
              </th>
            )}
          </tr>
        </thead>
        {Object.entries(PLAN_MAIN).map(([main, titel]) => {
          const eigen = lines.filter((l) => l.nr[0] === main);
          return (
            <tbody key={main}>
              <tr className="group">
                <th scope="rowgroup" colSpan={5}>
                  {main}. {titel}
                  <span>{weken(totalDays(eigen))}</span>
                </th>
              </tr>
              {eigen.map((l) => {
                const oud = basis.find((o) => o.id === l.id);
                const tijd = (
                  <td>
                    <Tijd passing={passing.get(l.id)} bekend={bekend.has(l.phase)} />
                  </td>
                );
                if (onWijzig)
                  return (
                    <tr key={l.id} className={stapGewijzigd(oud, l) ? 'changed' : ''}>
                      <Invoer
                        l={l}
                        lagInvullen={(oud?.lag ?? 0) > 0 || l.lag > 0}
                        onWijzig={(deel) =>
                          onWijzig((alle) =>
                            alle.map((x) => (x.id === l.id ? { ...x, ...deel } : x))
                          )
                        }
                      />
                      {tijd}
                      <td>
                        <button
                          type="button"
                          className="ib-btn quiet"
                          aria-label={`Stap ${l.nr} verwijderen`}
                          disabled={eigen.length === 1}
                          onClick={() => onWijzig((alle) => alle.filter((x) => x.id !== l.id))}
                        >
                          Verwijderen
                        </button>
                      </td>
                    </tr>
                  );
                return (
                  <tr key={l.id}>
                    <th scope="row">
                      <div className="step">
                        <span className="ib-num nr">{l.nr}</span>
                        <span>
                          {l.name}
                          {l.note && <small>{l.note}</small>}
                        </span>
                      </div>
                    </th>
                    <td className="ib-nowrap">
                      {duur(l)}
                      {l.lag > 0 && <small>{werkdagen(l.lag)} vrij ervoor</small>}
                    </td>
                    <td>
                      {shortCode(l.phase)} {ripPhaseByCode(l.phase)?.name}
                    </td>
                    {tijd}
                    <td className="tl">
                      <span
                        className="bar"
                        style={{
                          left: `${(begin.get(l.id)! / totaal) * 100}%`,
                          width: `${(lineDays(l) / totaal) * 100}%`,
                        }}
                      />
                    </td>
                  </tr>
                );
              })}
              {onWijzig && (
                <tr className="add">
                  <td colSpan={5}>
                    <button
                      type="button"
                      className="ib-link"
                      onClick={() =>
                        onWijzig((alle) =>
                          metNieuweStap(
                            alle,
                            main,
                            subPhasesOf(`R${main}`)[0].code,
                            Date.now().toString(36)
                          )
                        )
                      }
                    >
                      Stap toevoegen aan {main}. {titel}
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
