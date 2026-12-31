import { useState } from 'react';
import {
  isRework,
  milestoneOf,
  taskDays,
  taskKind,
  type PlanContent,
  type TaskKind,
  type TaskRule,
} from '@ronl/shared';
import { shortCode } from '../../pages/infra-board/phases';
import { TAAKSOORTEN, werkdagen, type Modellen } from '../../pages/infra-board/plan-tekst';
import { RIP_PHASES } from '../../pages/infra-board/rip-phases.catalog';
import { opEenRegel } from '../../pages/infra-board/taken';

const minstensEen = (tekst: string): number => Math.max(1, Math.floor(Number(tekst)));

/** Lead times per kind of task, and per task; with `onWijzig` they can be edited. */
export default function PlanTaken({
  plan,
  modellen,
  onWijzig,
}: {
  plan: PlanContent;
  modellen: Modellen;
  onWijzig?: (wijzig: (oud: PlanContent) => PlanContent) => void;
}) {
  const [fase, setFase] = useState(RIP_PHASES[0].code);
  const model = modellen.get(fase);
  const taken = (model?.nodes ?? []).filter((n) => taskKind(n)).sort((a, b) => a.col - b.col);
  const zetRegel = (key: string, regel: TaskRule | null) =>
    onWijzig?.((oud) => {
      const rules = { ...oud.rules };
      if (regel) rules[key] = regel;
      else delete rules[key];
      return { ...oud, rules };
    });

  return (
    <section className="ib-panel">
      <h2>Doorlooptijd van taken</h2>
      <div className="ib-leads">
        {TAAKSOORTEN.map(({ soort, label }) =>
          onWijzig ? (
            <label className="ib-field" key={soort}>
              <span>{label}</span>
              <span className="dur">
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={plan.leadTimes[soort]}
                  onChange={(e) => {
                    const dagen = minstensEen(e.target.value);
                    onWijzig((oud) => ({
                      ...oud,
                      leadTimes: { ...oud.leadTimes, [soort]: dagen },
                    }));
                  }}
                />{' '}
                werkdagen
              </span>
            </label>
          ) : (
            <div className="ib-field" key={soort}>
              <span>{label}</span>
              <b>{werkdagen(plan.leadTimes[soort])}</b>
            </div>
          )
        )}
      </div>
      <label className="ib-pick ib-taskrules">
        <span>Taken per deelfase</span>
        <select value={fase} onChange={(e) => setFase(e.target.value)}>
          {RIP_PHASES.map((s) => (
            <option key={s.code} value={s.code}>
              {shortCode(s.code)} {s.name}
            </option>
          ))}
        </select>
      </label>
      {!model ? (
        <p className="ib-empty">Het procesmodel van deze deelfase kon niet worden opgehaald.</p>
      ) : (
        <div className="ib-scroll" tabIndex={0} role="region" aria-label="Doorlooptijd per taak">
          <table className="ib-table">
            <thead>
              <tr>
                <th scope="col">Taak</th>
                <th scope="col">Soort</th>
                <th scope="col">Doorlooptijd</th>
                <th scope="col">Telt terug vanaf</th>
              </tr>
            </thead>
            <tbody>
              {taken.map((n) => {
                const key = `${fase}/${n.id}`;
                const regel = plan.rules[key];
                const soort = regel?.kind ?? taskKind(n)!;
                const dagen = taskDays(plan, fase, n);
                const mijlpaal = milestoneOf(plan.lines, fase, n.id);
                const naam = opEenRegel(n.label);
                return (
                  <tr key={n.id} className={regel ? 'changed' : ''}>
                    <th scope="row">{naam}</th>
                    <td>
                      {onWijzig ? (
                        <select
                          aria-label={`Soort: ${naam}`}
                          value={soort}
                          onChange={(e) => zetRegel(key, { kind: e.target.value as TaskKind })}
                        >
                          {TAAKSOORTEN.map((k) => (
                            <option key={k.soort} value={k.soort}>
                              {k.kort}
                            </option>
                          ))}
                        </select>
                      ) : (
                        TAAKSOORTEN.find((k) => k.soort === soort)!.kort
                      )}
                    </td>
                    <td>
                      {onWijzig ? (
                        <span className="dur">
                          <input
                            type="number"
                            min={1}
                            max={99}
                            aria-label={`Doorlooptijd: ${naam}`}
                            value={dagen}
                            onChange={(e) =>
                              zetRegel(key, { kind: soort, days: minstensEen(e.target.value) })
                            }
                          />{' '}
                          werkdagen
                          {regel && (
                            <button
                              type="button"
                              className="ib-link"
                              onClick={() => zetRegel(key, null)}
                            >
                              Standaard <span className="ib-sr">voor {naam}</span>
                            </button>
                          )}
                        </span>
                      ) : (
                        `${werkdagen(dagen)}${regel ? ', afwijkend' : ''}`
                      )}
                    </td>
                    <td>
                      {isRework(model, n.id)
                        ? 'Vanaf de start van de taak zelf'
                        : mijlpaal
                          ? `Einde ${mijlpaal.nr} ${mijlpaal.name}`
                          : 'Start van de deelfase'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
