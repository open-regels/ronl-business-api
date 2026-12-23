import { useRef, useState } from 'react';
import { useModalFocus } from '../../hooks/useModalFocus';
import {
  aantalWijzigingen,
  type Concept,
  type Selectie,
} from '../../pages/infra-board/zaakmap-model';
import ZaakmapEditor from './ZaakmapEditor';

/**
 * The case folder as one project gets it at the start of R2.1. With
 * `onOpslaan` the changes are kept for that project. Without it this is a
 * preview, opened from the template: what is tried out is kept nowhere.
 */
export default function ZaakmapProjectDialog({
  nummer,
  naam,
  concept,
  basis = concept,
  toelichting,
  onOpslaan,
  onClose,
}: {
  nummer: string;
  naam: string;
  concept: Concept;
  /** The template itself, when `concept` is a project's changed copy. */
  basis?: Concept;
  /** Which template is shown, for the banner and the count of changes. */
  toelichting: string;
  onOpslaan?: (concept: Concept) => void;
  onClose: () => void;
}) {
  const [eigen, setEigen] = useState(concept);
  const [sel, setSel] = useState<Selectie>(null);
  const paneel = useRef<HTMLDivElement>(null);
  const sluitKnop = useRef<HTMLButtonElement>(null);
  const n = aantalWijzigingen(basis, eigen);
  const sluit = () => {
    if (
      onOpslaan &&
      aantalWijzigingen(concept, eigen) > 0 &&
      !window.confirm(`Sluiten zonder op te slaan? Je wijzigingen voor ${nummer} vervallen.`)
    ) {
      return;
    }
    onClose();
  };
  useModalFocus(paneel, sluitKnop, sluit);

  return (
    <div className="zm-modal-wrap">
      <div
        className="zm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="zm-modal-title"
        ref={paneel}
      >
        <div className="zm-modal-head">
          <div>
            <p className="pb-eyebrow">R2.1 starten · Zaakmap</p>
            <h2 id="zm-modal-title" className="zm-modal-title">
              {nummer} · {naam}
            </h2>
          </div>
          <button
            type="button"
            className="zm-close"
            aria-label={onOpslaan ? 'Sluiten zonder opslaan' : 'Voorbeeld sluiten'}
            ref={sluitKnop}
            onClick={sluit}
          >
            ×
          </button>
        </div>
        {onOpslaan ? (
          <p className="zm-banner">
            Je past alleen de zaakmap van <b>{nummer}</b> aan; {toelichting} blijft ongewijzigd. IOU
            bewaart deze indeling bij het project zodra R2.1 start.
          </p>
        ) : (
          <p className="zm-banner">
            <b>Voorbeeld.</b> Zo krijgt een nieuw project de zaakmap bij de start van R2.1, met{' '}
            {toelichting}. Je kunt hier uitproberen wat je per project kunt aanpassen; er wordt
            niets bewaard en het sjabloon blijft ongewijzigd.
          </p>
        )}
        <ZaakmapEditor
          concept={eigen}
          basis={basis}
          onChange={setEigen}
          sel={sel}
          onSel={setSel}
          kanBewerken
          prefix={nummer}
          rootLabel={`${nummer} ${naam}`}
        />
        <div className="zm-modal-foot">
          {onOpslaan ? (
            <>
              <span className="zm-muted" role="status">
                {n
                  ? `${n} ${n === 1 ? 'wijziging' : 'wijzigingen'} ten opzichte van ${toelichting}`
                  : `Gelijk aan ${toelichting}`}
              </span>
              {n > 0 && (
                <button
                  type="button"
                  className="zm-linkbtn muted"
                  onClick={() => {
                    setEigen(basis);
                    setSel(null);
                  }}
                >
                  Terug naar het sjabloon
                </button>
              )}
              <button type="button" className="zm-linkbtn" onClick={sluit}>
                Annuleren
              </button>
              <button type="button" className="v2-btn" onClick={() => onOpslaan(eigen)}>
                Opslaan voor {nummer}
              </button>
            </>
          ) : (
            <button type="button" className="v2-btn" onClick={onClose}>
              Voorbeeld sluiten
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
