import { useRef, useState } from 'react';
import { useModalFocus } from '../../hooks/useModalFocus';
import type { Concept, Selectie } from '../../pages/infra-board/zaakmap-model';
import ZaakmapEditor from './ZaakmapEditor';

/**
 * The case folder as one project gets it at the start of R2.1, opened from
 * the template as a preview: what is tried out here is kept nowhere.
 */
export default function ZaakmapProjectDialog({
  nummer,
  naam,
  concept,
  toelichting,
  onClose,
}: {
  nummer: string;
  naam: string;
  concept: Concept;
  /** Which template is shown, for the banner. */
  toelichting: string;
  onClose: () => void;
}) {
  const [eigen, setEigen] = useState(concept);
  const [sel, setSel] = useState<Selectie>(null);
  const paneel = useRef<HTMLDivElement>(null);
  const sluitKnop = useRef<HTMLButtonElement>(null);
  useModalFocus(paneel, sluitKnop, onClose);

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
            aria-label="Voorbeeld sluiten"
            ref={sluitKnop}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p className="zm-banner">
          <b>Voorbeeld.</b> Zo krijgt een nieuw project de zaakmap bij de start van R2.1, met{' '}
          {toelichting}. Je kunt hier uitproberen wat je per project kunt aanpassen; er wordt niets
          bewaard en het sjabloon blijft ongewijzigd.
        </p>
        <ZaakmapEditor
          concept={eigen}
          basis={concept}
          onChange={setEigen}
          sel={sel}
          onSel={setSel}
          kanBewerken
          prefix={nummer}
          rootLabel={`${nummer} ${naam}`}
        />
        <div className="zm-modal-foot">
          <button type="button" className="v2-btn" onClick={onClose}>
            Voorbeeld sluiten
          </button>
        </div>
      </div>
    </div>
  );
}
