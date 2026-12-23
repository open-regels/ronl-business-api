import { useMemo, useState } from 'react';
import { aantalWijzigingen, naarConcept } from '../../pages/infra-board/zaakmap-model';
import type { ZaakmapStart } from './useZaakmapStart';
import ZaakmapProjectDialog from './ZaakmapProjectDialog';

/** "Zaakmap in eDOCS", under the new-project form of R2.1. */
export default function ZaakmapStartBlok({
  nummer,
  naam,
  start,
}: {
  nummer: string;
  naam: string;
  start: ZaakmapStart;
}) {
  const { sjabloon, laadfout, soort, eigen, bestaandNr } = start;
  const [open, setOpen] = useState(false);
  const basis = useMemo(() => sjabloon && naarConcept(sjabloon.structuur), [sjabloon]);
  const vast = start.bestaandeVan(nummer);
  const n = basis && eigen ? aantalWijzigingen(basis, eigen) : 0;

  const chip = vast
    ? 'Heeft al een zaakmap'
    : soort === 'bestaand'
      ? 'Bestaande zaakmap'
      : n
        ? `Aangepast · ${n} ${n === 1 ? 'wijziging' : 'wijzigingen'}`
        : 'Standaardsjabloon';

  let inhoud;
  if (laadfout) {
    inhoud = (
      <p className="zm-muted" role="alert">
        Het zaakmap-sjabloon kon niet worden geladen. Je kunt R2.1 wel starten; er wordt dan geen
        zaakmapkeuze vastgelegd.
      </p>
    );
  } else if (!sjabloon || !basis) {
    inhoud = <p className="zm-muted">Sjabloon laden…</p>;
  } else if (!nummer || !naam) {
    inhoud = (
      <p className="zm-muted">
        Vul projectnummer en projectnaam in om de zaakmap te bekijken of aan te passen.
      </p>
    );
  } else {
    inhoud = (
      <div className="zm-startkeuze">
        <div className="zm-startrow">
          <span className="pb-proj-nr">{nummer}</span>
          <span className="t">{naam}</span>
          <span className={`zm-chip ${n || vast ? 'eigen' : ''}`}>{chip}</span>
        </div>
        {vast ? (
          <p className="zm-muted">
            Dit project heeft al zaakmap {vast.edocsMapId}. R2.1 start met die zaakmap.
          </p>
        ) : (
          <>
            <fieldset className="zm-radio">
              <legend className="zm-sr">Zaakmap voor {nummer}</legend>
              <label>
                <input
                  type="radio"
                  name="zm-start"
                  checked={soort === 'nieuw'}
                  onChange={() => start.setSoort('nieuw')}
                />{' '}
                Nieuwe zaakmap uit het sjabloon
              </label>
              <label>
                <input
                  type="radio"
                  name="zm-start"
                  checked={soort === 'bestaand'}
                  onChange={() => start.setSoort('bestaand')}
                />{' '}
                Bestaande zaakmap koppelen
              </label>
            </fieldset>
            {soort === 'nieuw' ? (
              <button type="button" className="zm-linkbtn" onClick={() => setOpen(true)}>
                Zaakmap bekijken en aanpassen →
              </button>
            ) : (
              <div className="zm-fields">
                <label>
                  eDOCS-nummer van de map
                  <input
                    inputMode="numeric"
                    maxLength={20}
                    placeholder="bijv. 3317829"
                    value={bestaandNr}
                    onChange={(e) => start.setBestaandNr(e.target.value.replace(/\D/g, ''))}
                  />
                </label>
              </div>
            )}
            <p className="zm-muted">
              {sjabloon.gesimuleerd
                ? 'eDOCS is hier gesimuleerd: er worden geen echte mappen aangemaakt en een eDOCS-nummer wordt niet gecontroleerd.'
                : soort === 'bestaand'
                  ? 'IOU controleert bij de start of je deze map in eDOCS kunt openen.'
                  : sjabloon.aanmaken
                    ? 'IOU zoekt bij de start de zaakmap van dit project in eDOCS. Is die er niet, dan maakt IOU hem aan met deze indeling.'
                    : 'IOU zoekt bij de start de zaakmap van dit project in eDOCS. Is die er niet, dan start R2.1 zonder zaakmap: mappen aanmaken in eDOCS staat uit. Deze indeling blijft bij het project bewaard.'}
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <section className="zm-startblock" aria-labelledby="zm-start-titel">
      <h3 className="zm-h3" id="zm-start-titel">
        Zaakmap in eDOCS {sjabloon && <span className="c">sjabloon v{sjabloon.versie}</span>}
      </h3>
      {inhoud}
      {open && sjabloon && basis && (
        <ZaakmapProjectDialog
          nummer={nummer}
          naam={naam}
          concept={eigen ?? basis}
          basis={basis}
          toelichting={`sjabloon v${sjabloon.versie}`}
          onOpslaan={(concept) => {
            start.setEigen(aantalWijzigingen(basis, concept) ? concept : null);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}
