import { useCallback, useEffect, useState } from 'react';
import type { KeycloakUser } from '@ronl/shared';
import { businessApi } from '../../services/api';
import {
  aantalWijzigingen,
  naarConcept,
  naarStructuur,
  type Concept,
  type Selectie,
} from '../../pages/infra-board/zaakmap-model';
import ZaakmapEditor from './ZaakmapEditor';
import ZaakmapProjectDialog from './ZaakmapProjectDialog';

/** Editing the template takes a role of its own; the project team can read it. */
export const ZAAKMAP_BEHEER_ROLE = 'infra-zaakmap-beheer';

const LAADFOUT = 'Het zaakmap-sjabloon kon niet worden geladen.';
const BEWAARFOUT = 'Het sjabloon kon niet worden opgeslagen. Je wijzigingen staan er nog.';

interface Stand {
  versie: number;
  basis: Concept;
  concept: Concept;
}

/** Beheer → Zaakmap-sjabloon: the case folder every new RIP project starts from. */
export default function ZaakmapSjabloonPagina({
  user,
  onUnsavedChange,
}: {
  user: KeycloakUser | null;
  /** Tells the shell whether leaving this page would lose changes. */
  onUnsavedChange?: (unsaved: boolean) => void;
}) {
  const [stand, setStand] = useState<Stand | null>(null);
  const [sel, setSel] = useState<Selectie>(null);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<{ tekst: string; verouderd?: boolean } | null>(null);
  const [melding, setMelding] = useState('');
  const [voorbeeld, setVoorbeeld] = useState(false);
  /** A new structure from the server starts the editor afresh. */
  const [ronde, setRonde] = useState(0);

  const magBeheren = (user?.roles ?? []).includes(ZAAKMAP_BEHEER_ROLE);
  const wijzigingen = stand ? aantalWijzigingen(stand.basis, stand.concept) : 0;
  const onopgeslagen = wijzigingen > 0;

  const laad = useCallback(async () => {
    setFout(null);
    try {
      const res = await businessApi.rip.zaakmapSjabloon();
      if (!res.success || !res.data) {
        const onbekend = res.error?.code === 'ZAAKMAP_SJABLOON_ONBEKEND';
        setFout({
          tekst: onbekend ? 'Jouw organisatie heeft nog geen zaakmap-sjabloon.' : LAADFOUT,
        });
        return;
      }
      const basis = naarConcept(res.data.structuur);
      setStand({ versie: res.data.versie, basis, concept: basis });
      setSel(null);
      setRonde((r) => r + 1);
    } catch {
      setFout({ tekst: LAADFOUT });
    }
  }, []);
  useEffect(() => void laad(), [laad]);

  useEffect(() => {
    onUnsavedChange?.(onopgeslagen);
    if (!onopgeslagen) return;
    const waarschuw = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', waarschuw);
    return () => {
      window.removeEventListener('beforeunload', waarschuw);
      onUnsavedChange?.(false);
    };
  }, [onopgeslagen, onUnsavedChange]);

  useEffect(() => {
    if (!melding) return;
    const klok = setTimeout(() => setMelding(''), 6000);
    return () => clearTimeout(klok);
  }, [melding]);

  const wijzig = (concept: Concept) => {
    setFout(null);
    setStand((s) => s && { ...s, concept });
  };

  const opslaan = async () => {
    if (!stand) return;
    setBezig(true);
    setFout(null);
    try {
      const res = await businessApi.rip.bewaarZaakmapSjabloon(
        naarStructuur(stand.concept),
        stand.versie
      );
      if (res.success && res.data) {
        const basis = naarConcept(res.data.structuur);
        setStand({ versie: res.data.versie, basis, concept: basis });
        setMelding(
          `Sjabloon v${res.data.versie} opgeslagen. Het geldt voor nieuwe R2.1-starts; lopende projecten houden hun zaakmap.`
        );
        return;
      }
      // Show what the server refused: a folder by its id, a template by its number.
      const { item } = res;
      const map = stand.concept.mappen.find((m) => m.id === item);
      const sjabloon = stand.concept.sjablonen.find((d) => d.edocsNummer === item);
      if (map) setSel({ soort: 'map', id: map.id });
      else if (sjabloon) setSel({ soort: 'sjabloon', id: sjabloon.key });
      const verouderd = res.error?.code === 'ZAAKMAP_VERSIE_VEROUDERD';
      const getoond = verouderd || item !== undefined;
      setFout({ tekst: (getoond && res.error?.message) || BEWAARFOUT, verouderd });
    } catch {
      setFout({ tekst: BEWAARFOUT });
    } finally {
      setBezig(false);
    }
  };

  const terugzetten = async () => {
    if (
      onopgeslagen &&
      !window.confirm(
        'Terugzetten naar 28103? Je wijzigingen die nog niet zijn opgeslagen vervallen.'
      )
    ) {
      return;
    }
    setBezig(true);
    try {
      const res = await businessApi.rip.zaakmapSjabloon(1);
      if (!res.success || !res.data) throw new Error('no version 1');
      wijzig(naarConcept(res.data.structuur));
      setSel(null);
      setRonde((r) => r + 1);
    } catch {
      setFout({ tekst: 'De structuur van 28103 kon niet worden geladen.' });
    } finally {
      setBezig(false);
    }
  };

  const laadNieuwste = () => {
    if (window.confirm('De nieuwste versie laden? Je eigen wijzigingen vervallen.')) void laad();
  };

  return (
    <div className="pb-view zm-view">
      <p className="pb-eyebrow">Beheer · Zaakmap</p>
      <h1 className="pb-h1">Zaakmap-sjabloon</h1>
      <p className="pb-lead">
        De mapstructuur die IOU in eDOCS aanmaakt bij de start van R2.1, met de eDOCS-sjablonen per
        map. Gebaseerd op zaakmap 28103 Houtribweg E-A6 (eDOCS-test, map 3317829). Per project pas
        je de zaakmap aan bij het starten.
      </p>

      {stand && (
        <div className="zm-versionbar">
          <span className="zm-ver">Sjabloon v{stand.versie}</span>
          <span className="zm-muted" role="status">
            {!magBeheren
              ? 'Je kunt het sjabloon bekijken. Aanpassen kan met de rol Zaakmap-sjabloon beheren.'
              : onopgeslagen
                ? `${wijzigingen} ${wijzigingen === 1 ? 'wijziging' : 'wijzigingen'} niet opgeslagen`
                : 'Alle wijzigingen opgeslagen'}
          </span>
          <span className="zm-spacer" />
          {magBeheren && (
            <button
              type="button"
              className="zm-linkbtn muted"
              disabled={bezig}
              onClick={() => void terugzetten()}
            >
              Terugzetten naar 28103
            </button>
          )}
          <button type="button" className="zm-linkbtn" onClick={() => setVoorbeeld(true)}>
            Bekijk als R2.1-start →
          </button>
          {magBeheren && (
            <button
              type="button"
              className="v2-btn"
              disabled={!onopgeslagen || bezig}
              onClick={() => void opslaan()}
            >
              Opslaan als v{stand.versie + 1}
            </button>
          )}
        </div>
      )}

      {fout && (
        <p className="zm-fout" role="alert">
          {fout.tekst}{' '}
          {fout.verouderd && (
            <button type="button" className="zm-linkbtn" onClick={laadNieuwste}>
              Nieuwste versie laden
            </button>
          )}
          {!stand && (
            <button type="button" className="zm-linkbtn" onClick={() => void laad()}>
              Opnieuw proberen
            </button>
          )}
        </p>
      )}

      {stand ? (
        <ZaakmapEditor
          key={ronde}
          concept={stand.concept}
          basis={stand.basis}
          onChange={wijzig}
          sel={sel}
          onSel={setSel}
          kanBewerken={magBeheren && !bezig}
          prefix="[projectnr]"
          rootLabel="[projectnr] Zaakmap"
        />
      ) : (
        !fout && <p className="zm-muted">Zaakmap-sjabloon laden…</p>
      )}

      {voorbeeld && stand && (
        <ZaakmapProjectDialog
          nummer="28103"
          naam="Houtribweg E-A6 Oostelijk kruispunt"
          concept={stand.concept}
          toelichting={
            onopgeslagen
              ? `sjabloon v${stand.versie} en je wijzigingen die nog niet zijn opgeslagen`
              : `sjabloon v${stand.versie}`
          }
          onClose={() => setVoorbeeld(false)}
        />
      )}
      <div className="zm-toast" role="status" hidden={!melding}>
        {melding}
      </div>
    </div>
  );
}
