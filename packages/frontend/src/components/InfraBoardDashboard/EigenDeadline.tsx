import { useId, useState } from 'react';
import { checkOwnDeadline, isoDay, parseDay } from '@ronl/shared';
import { datum } from '../../pages/infra-board/datum';
import type { BordTaak } from '../../pages/infra-board/taken';
import { businessApi } from '../../services/api';

/** Refusals the server words in Dutch, for the person who asked. */
const IN_HET_NEDERLANDS = new Set(['EIGEN_DEADLINE_ONGELDIG', 'NOT_CANDIDATE']);
const MISLUKT = 'Opslaan is niet gelukt. Probeer het later opnieuw.';

/** The calculated deadline of an open task and, before it, the action owner's own. */
export default function EigenDeadline({
  taak,
  vandaag,
  magWijzigen,
  onGewijzigd,
}: {
  taak: BordTaak;
  vandaag: Date;
  magWijzigen: boolean;
  onGewijzigd: () => void;
}) {
  const { deadline, eigen } = taak;
  const [waarde, setWaarde] = useState(eigen ? isoDay(eigen) : '');
  const [fout, setFout] = useState<string | null>(null);
  const [klaar, setKlaar] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const meldingId = useId();

  if (!deadline) return <p>Voor deze taak is geen deadline uit de planning bekend.</p>;

  const bewaar = async (dag: Date | null) => {
    setKlaar(null);
    const ongeldig = dag && checkOwnDeadline(dag, deadline, vandaag);
    setFout(ongeldig);
    if (ongeldig) return;
    setBezig(true);
    try {
      const res = await businessApi.task.eigenDeadline(taak.id, dag && isoDay(dag));
      if (res.success) {
        setKlaar(dag ? 'Eigen deadline opgeslagen.' : 'Eigen deadline gewist.');
        if (!dag) setWaarde('');
        onGewijzigd();
      } else {
        const bekend = IN_HET_NEDERLANDS.has(res.error?.code ?? '');
        setFout((bekend && res.error?.message) || MISLUKT);
      }
    } catch {
      setFout(MISLUKT);
    } finally {
      setBezig(false);
    }
  };

  return (
    <div className="ib-deadlines">
      <dl className="ib-facts small">
        <div>
          <dt>Deadline uit de planning</dt>
          <dd>{datum(deadline)}</dd>
        </div>
        {!magWijzigen && (
          <div>
            <dt>Eigen deadline</dt>
            <dd>{eigen ? datum(eigen) : 'Niet ingesteld'}</dd>
          </div>
        )}
      </dl>
      {magWijzigen && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const dag = parseDay(waarde);
            if (dag) void bewaar(dag);
            else setFout('Kies een datum.');
          }}
        >
          <label className="ib-field">
            <span>Eigen deadline</span>
            <input
              type="date"
              value={waarde}
              min={isoDay(vandaag)}
              max={isoDay(deadline)}
              aria-invalid={!!fout}
              aria-describedby={meldingId}
              onChange={(e) => {
                setWaarde(e.target.value);
                setFout(null);
                setKlaar(null);
              }}
            />
          </label>
          <button type="submit" className="ib-btn quiet" disabled={bezig}>
            Opslaan
          </button>
          {eigen && (
            <button
              type="button"
              className="ib-btn quiet"
              disabled={bezig}
              onClick={() => void bewaar(null)}
            >
              Wissen
            </button>
          )}
          <p id={meldingId} role="status" className={fout ? 'ib-err' : 'ib-hint'}>
            {fout ??
              klaar ??
              (deadline < vandaag
                ? 'De deadline uit de planning is voorbij.'
                : `Uiterlijk ${datum(deadline)}, zodat het project op schema blijft.`)}
          </p>
        </form>
      )}
    </div>
  );
}
