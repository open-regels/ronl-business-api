import { useEffect, useMemo, useState } from 'react';
import {
  calendarDay,
  canEditStandardPlan,
  checkPlan,
  phaseDays,
  planTasks,
  totalDays,
  UNPLANNED_DAYS,
  type PlanContent,
  type PlanToepassing,
  type StandaardplanningVersie,
} from '@ronl/shared';
import { datum } from '../../pages/infra-board/datum';
import { shortCode } from '../../pages/infra-board/phases';
import { planWijzigingen, weken, type Modellen } from '../../pages/infra-board/plan-tekst';
import { RIP_PHASES } from '../../pages/infra-board/rip-phases.catalog';
import { businessApi } from '../../services/api';
import { usePhaseModels, usePlanVersies } from '../../services/infra.api';
import { useViewer } from '../process/useViewer';
import PlanStappen from './PlanStappen';
import PlanTaken from './PlanTaken';
import { useBordProjecten } from './useBordProjecten';

const FASEN = RIP_PHASES.map((p) => p.code);
const AANLEIDINGEN = [
  'Nieuw inzicht',
  'Wijziging in wet- of regelgeving',
  'Afspraak binnen Infra',
  'Correctie',
];
const MISLUKT = 'Publiceren is niet gelukt. Je concept staat er nog. Probeer het later opnieuw.';

/** What someone typed for the publication; kept when it is refused. */
interface Publicatie {
  aanleiding: string;
  toelichting: string;
  toepassenOp: PlanToepassing;
}
const LEEG: Publicatie = { aanleiding: AANLEIDINGEN[0], toelichting: '', toepassenOp: 'nieuw' };

function Publiceren({
  versie,
  wijzigingen,
  planFout,
  weigering,
  lopend,
  bezig,
  waarde,
  onWijzig,
  onPubliceer,
  onAnnuleer,
}: {
  versie: number;
  wijzigingen: string[];
  /** Why this plan cannot be published at all. */
  planFout: string | null;
  /** Why the last try was refused; trying again is allowed. */
  weigering: string | null;
  /** Running projects with sub-phases that have not started; null when not known. */
  lopend: number | null;
  bezig: boolean;
  waarde: Publicatie;
  onWijzig: (w: Publicatie) => void;
  onPubliceer: () => void;
  onAnnuleer: () => void;
}) {
  const kan = !planFout && wijzigingen.length > 0 && waarde.toelichting.trim().length >= 5;
  const bereik = (toepassenOp: PlanToepassing, label: string) => (
    <label className="ib-radio">
      <input
        type="radio"
        name="bereik"
        checked={waarde.toepassenOp === toepassenOp}
        onChange={() => onWijzig({ ...waarde, toepassenOp })}
      />{' '}
      {label}
    </label>
  );
  return (
    <section className="ib-panel">
      <h2>Publiceren als versie {versie}</h2>
      {wijzigingen.length === 0 ? (
        <p className="ib-empty">Je hebt nog niets gewijzigd.</p>
      ) : (
        <ul className="ib-changes">
          {wijzigingen.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <form
        className="ib-publish"
        onSubmit={(e) => {
          e.preventDefault();
          if (kan) onPubliceer();
        }}
      >
        <label className="ib-field">
          <span>Aanleiding</span>
          <select
            value={waarde.aanleiding}
            onChange={(e) => onWijzig({ ...waarde, aanleiding: e.target.value })}
          >
            {AANLEIDINGEN.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label className="ib-field">
          <span>Toelichting</span>
          <input
            required
            minLength={5}
            maxLength={500}
            value={waarde.toelichting}
            placeholder="Wat is er veranderd en waarom"
            onChange={(e) => onWijzig({ ...waarde, toelichting: e.target.value })}
          />
        </label>
        <fieldset className="ib-field">
          <legend>Geldt voor</legend>
          {bereik('nieuw', 'Alleen projecten die hierna starten')}
          {bereik(
            'lopend',
            `Ook ${lopend ?? 'de'} ${lopend === 1 ? 'lopend project' : 'lopende projecten'}, voor deelfasen die nog niet zijn gestart`
          )}
        </fieldset>
        {(planFout ?? weigering) && (
          <p className="ib-err" role="alert">
            {planFout ?? weigering}
          </p>
        )}
        <div className="ib-tools">
          <button type="submit" className="ib-btn" disabled={!kan || bezig}>
            Publiceren
          </button>
          <button type="button" className="ib-btn quiet" onClick={onAnnuleer}>
            Annuleren
          </button>
        </div>
      </form>
    </section>
  );
}

function Versies({
  versies,
  onTerug,
}: {
  versies: StandaardplanningVersie[];
  onTerug?: (v: StandaardplanningVersie) => void;
}) {
  return (
    <section className="ib-panel">
      <h2>Versies</h2>
      <div
        className="ib-scroll"
        tabIndex={0}
        role="region"
        aria-label="Versies van de standaardplanning"
      >
        <table className="ib-table">
          <thead>
            <tr>
              <th scope="col">Versie</th>
              <th scope="col">Gepubliceerd</th>
              <th scope="col">Aanleiding</th>
              <th scope="col">Toelichting</th>
              <th scope="col">Totale duur</th>
              {onTerug && (
                <th scope="col">
                  <span className="ib-sr">Terugzetten</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {versies.map((v, i) => (
              <tr key={v.versie}>
                <th scope="row">
                  {v.versie}
                  {i === 0 && ', geldt nu'}
                </th>
                <td>
                  {datum(calendarDay(v.createdAt))}
                  <small>{v.door}</small>
                </td>
                <td>{v.aanleiding}</td>
                <td>{v.toelichting}</td>
                <td>{weken(totalDays(v.inhoud.lines))}</td>
                {onTerug && (
                  <td>
                    {i > 0 && (
                      <button type="button" className="ib-link" onClick={() => onTerug(v)}>
                        Terugzetten <span className="ib-sr">naar versie {v.versie}</span>
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Planning({
  versies,
  modellen,
  onHerlaad,
  onUnsavedChange,
}: {
  versies: StandaardplanningVersie[];
  modellen: Modellen;
  onHerlaad: () => void;
  onUnsavedChange?: (unsaved: boolean) => void;
}) {
  const viewer = useViewer();
  const mag = canEditStandardPlan({ id: viewer.userId ?? '', roles: viewer.roles });
  const { live, rijen } = useBordProjecten();
  const [huidig] = versies;
  const [concept, setConcept] = useState<PlanContent | null>(null);
  const [publicatie, setPublicatie] = useState(LEEG);
  const [bezig, setBezig] = useState(false);
  const [weigering, setWeigering] = useState<string | null>(null);
  const [klaar, setKlaar] = useState<string | null>(null);

  const plan = concept ?? huidig.inhoud;
  const totaal = totalDays(plan.lines);
  const totaalNu = totalDays(huidig.inhoud.lines);
  const passing = useMemo(
    () =>
      new Map(
        [...modellen]
          .flatMap(([fase, model]) => planTasks(plan, fase, model).fit)
          .map((f) => [f.line.id, f])
      ),
    [plan, modellen]
  );
  const krap = [...passing.values()].filter((f) => f.need > f.have).length;
  const zonderStap = RIP_PHASES.filter((s) => phaseDays(plan.lines, s.code) === null);
  const wijzigingen = concept ? planWijzigingen(huidig.inhoud, concept, modellen) : [];
  const lopend = rijen
    ? live.filter((p) => p.pos.state !== 'afgerond' && p.pos.current !== FASEN.at(-1)).length
    : null;

  const onopgeslagen = wijzigingen.length > 0;
  useEffect(() => {
    onUnsavedChange?.(onopgeslagen);
    return () => onUnsavedChange?.(false);
  }, [onopgeslagen, onUnsavedChange]);

  const bewerk = (inhoud: PlanContent, over: Partial<Publicatie> = {}) => {
    setConcept(inhoud);
    setPublicatie({ ...LEEG, ...over });
    setWeigering(null);
    setKlaar(null);
    window.scrollTo(0, 0);
  };
  const stop = () => {
    setConcept(null);
    setWeigering(null);
  };

  const publiceer = async () => {
    setBezig(true);
    setWeigering(null);
    const res = await businessApi.rip
      .publiceerPlan({
        inhoud: plan,
        basisVersie: huidig.versie,
        aanleiding: publicatie.aanleiding,
        toelichting: publicatie.toelichting.trim(),
        toepassenOp: publicatie.toepassenOp,
      })
      .catch(() => null);
    setBezig(false);
    if (res?.success && res.data) {
      const { versie, bijgewerkteProjecten: n } = res.data;
      stop();
      setKlaar(
        `Versie ${versie} is gepubliceerd${
          publicatie.toepassenOp === 'lopend'
            ? ` en toegepast op ${n} ${n === 1 ? 'lopend project' : 'lopende projecten'}`
            : ''
        }.`
      );
      onHerlaad();
      window.scrollTo(0, 0);
    } else if (res?.error?.code === 'STANDAARDPLANNING_VEROUDERD') {
      // The draft stays. It is compared with the newest version from here on,
      // so what it would undo of that one is in the list before the next try.
      setWeigering(
        `${res.error.message} Jouw concept is niet gepubliceerd, maar staat er nog. De lijst hierboven laat zien wat jouw concept verandert aan die nieuwe versie. Klopt dat, publiceer dan opnieuw.`
      );
      onHerlaad();
    } else {
      const bekend = res?.error?.code === 'STANDAARDPLANNING_ONGELDIG' && res.error.message;
      setWeigering(bekend || MISLUKT);
    }
  };

  return (
    <>
      <section className="ib-panel">
        <div className="ib-panel-head ib-plan-title">
          <div>
            <h2>Standaardplanning</h2>
            <p className="ib-empty">
              Elk nieuw project krijgt een eigen kopie van deze planning. Daaruit berekent de IOU de
              deadline van elke taak, door terug te tellen vanaf het einde van de stap waar de taak
              bij hoort.
            </p>
          </div>
          {!concept && mag && (
            <button type="button" className="ib-btn" onClick={() => bewerk(huidig.inhoud)}>
              Planning bewerken
            </button>
          )}
        </div>
        <dl className="ib-facts">
          <div>
            <dt>Versie</dt>
            <dd>{concept ? `${huidig.versie + 1}, concept` : huidig.versie}</dd>
          </div>
          <div>
            <dt>Laatst gepubliceerd</dt>
            <dd>
              {datum(calendarDay(huidig.createdAt))} door {huidig.door}
            </dd>
          </div>
          <div>
            <dt>Totale duur</dt>
            <dd>
              {weken(totaal)}
              {totaal !== totaalNu && `, was ${weken(totaalNu)}`}
            </dd>
          </div>
        </dl>
        {!mag && (
          <p className="ib-note">
            Alleen wie de standaardplanning beheert, kan deze planning wijzigen.
          </p>
        )}
        {klaar && (
          <p className="ib-ok" role="status">
            {klaar}
          </p>
        )}
        {krap > 0 && (
          <div className="ib-warn">
            <b>
              In {krap} {krap === 1 ? 'stap' : 'stappen'} passen de taken niet binnen de geplande
              tijd.
            </b>
            <p>
              Daar verdeelt de IOU de deadlines over de dagen die er zijn, dus taken krijgen minder
              tijd dan hun doorlooptijd.
              {mag && ' Maak de stap langer of verkort de doorlooptijd van taken.'}
            </p>
          </div>
        )}
      </section>

      <section className="ib-panel flush">
        <PlanStappen
          lines={plan.lines}
          basis={huidig.inhoud.lines}
          passing={passing}
          bekend={new Set(modellen.keys())}
          onWijzig={
            concept ? (doe) => setConcept((c) => c && { ...c, lines: doe(c.lines) }) : undefined
          }
        />
        {zonderStap.length > 0 && (
          <p className="ib-note">
            Geen stap in deze planning:{' '}
            {zonderStap.map((s) => `${shortCode(s.code)} ${s.name}`).join(', ')}. Zolang zo’n
            deelfase loopt, rekent het board met {UNPLANNED_DAYS / 5} weken.
          </p>
        )}
      </section>

      <PlanTaken
        plan={plan}
        modellen={modellen}
        onWijzig={concept ? (doe) => setConcept((c) => c && doe(c)) : undefined}
      />

      {concept ? (
        <Publiceren
          versie={huidig.versie + 1}
          wijzigingen={wijzigingen}
          planFout={checkPlan(plan.lines, FASEN)}
          weigering={weigering}
          lopend={lopend}
          bezig={bezig}
          waarde={publicatie}
          onWijzig={setPublicatie}
          onPubliceer={() => void publiceer()}
          onAnnuleer={stop}
        />
      ) : (
        <Versies
          versies={versies}
          onTerug={
            mag
              ? (v) =>
                  bewerk(v.inhoud, {
                    aanleiding: 'Correctie',
                    toelichting: `Terug naar versie ${v.versie}`,
                  })
              : undefined
          }
        />
      )}
    </>
  );
}

/** Beheer → Standaardplanning: what every new project's deadlines are calculated from. */
export default function Standaardplanning({
  onUnsavedChange,
}: {
  onUnsavedChange?: (unsaved: boolean) => void;
}) {
  const versies = usePlanVersies();
  const modellen = usePhaseModels(FASEN);
  if (versies.data?.length && modellen.data)
    return (
      <Planning
        versies={versies.data}
        modellen={modellen.data}
        onHerlaad={versies.reload}
        onUnsavedChange={onUnsavedChange}
      />
    );
  const fout = versies.error || versies.data?.length === 0;
  return (
    <section className="ib-panel">
      <h2>Standaardplanning</h2>
      {fout ? (
        <p className="ib-err" role="alert">
          De standaardplanning kon niet worden opgehaald. Probeer het later opnieuw.
        </p>
      ) : (
        <p className="ib-empty">Standaardplanning laden…</p>
      )}
    </section>
  );
}
