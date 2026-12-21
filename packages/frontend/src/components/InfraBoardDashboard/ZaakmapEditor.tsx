import { useEffect, useMemo, useRef, useState } from 'react';
import {
  beginOpen,
  deelIn,
  sjablonenIn,
  sjablonenInTak,
  submappen,
  verwijderMap,
  verwijderSjabloon,
  voegMapToe,
  voegSjabloonToe,
  wijzigMap,
  wijzigSjabloon,
  type Concept,
  type Richting,
  type Selectie,
} from '../../pages/infra-board/zaakmap-model';
import { MapPaneel, Overzicht, SjabloonPaneel, type ZaakmapActies } from './ZaakmapPaneel';

interface Props {
  concept: Concept;
  /** The saved structure: a folder that is not in it yet gets a dashed edge. */
  basis: Concept;
  onChange: (concept: Concept) => void;
  sel: Selectie;
  onSel: (sel: Selectie) => void;
  kanBewerken: boolean;
  /** The project number in front of every folder code. */
  prefix: string;
  rootLabel: string;
}

const telling = (n: number, een: string, meer: string) => (n ? `${n} ${n === 1 ? een : meer}` : '');

/**
 * The case folder as a branch diagram with a detail panel: the template
 * (Beheer) and one project's copy of it use the same editor. Everything but
 * the root can change; RBA finds a case folder by the root's name.
 */
export default function ZaakmapEditor({
  concept,
  basis,
  onChange,
  sel,
  onSel,
  kanBewerken,
  prefix,
  rootLabel,
}: Props) {
  const [richting, setRichting] = useState<Richting>('lr');
  const [bewerkStand, setBewerkStand] = useState(false);
  const [toonSjablonen, setToonSjablonen] = useState(true);
  const [open, setOpen] = useState(() => beginOpen(concept));
  const [focusMap, setFocusMap] = useState<string | null>(null);
  const paneelRef = useRef<HTMLElement>(null);
  const kaartenRef = useRef<HTMLDivElement>(null);

  const bewerken = bewerkStand && kanBewerken;
  const td = richting === 'td';
  const indeling = useMemo(
    () => deelIn(concept, open, richting, toonSjablonen),
    [concept, open, richting, toonSjablonen]
  );
  const { kaartBreedte: B, kaartHoogte: H } = indeling;
  const opgeslagen = useMemo(() => new Set(basis.mappen.map((m) => m.id)), [basis]);

  const selMap = sel?.soort === 'map' ? concept.mappen.find((m) => m.id === sel.id) : undefined;
  const selSjabloon =
    sel?.soort === 'sjabloon' ? concept.sjablonen.find((d) => d.key === sel.id) : undefined;

  // A new folder is there to be named: put the cursor in its name.
  useEffect(() => {
    if (!focusMap) return;
    const invoer = kaartenRef.current?.querySelector<HTMLInputElement>(
      `[data-map="${focusMap}"] input`
    );
    invoer?.focus();
    invoer?.select();
    setFocusMap(null);
  }, [focusMap]);

  const openMap = (id: string) => setOpen((o) => new Set(o).add(id));
  /** The button someone used is gone, so focus moves to the panel. */
  const sluit = () => {
    onSel(null);
    paneelRef.current?.focus();
  };

  const acties: ZaakmapActies = {
    kiesMap: (id) => onSel({ soort: 'map', id }),
    kiesSjabloon: (key) => onSel({ soort: 'sjabloon', id: key }),
    sluit,
    submapToevoegen: (ouderId) => {
      const nieuw = voegMapToe(concept, ouderId);
      onChange(nieuw.concept);
      openMap(ouderId);
      onSel({ soort: 'map', id: nieuw.id });
      setFocusMap(nieuw.id);
    },
    mapVerwijderen: (id) => {
      const map = concept.mappen.find((m) => m.id === id)!;
      const n = sjablonenInTak(concept, id).length;
      const vraag =
        `Map ${map.code} ${map.naam} verwijderen, met alles eronder? ` +
        (n === 1
          ? 'Het gekoppelde sjabloon komt bij Sjablonen zonder map.'
          : `De ${n} gekoppelde sjablonen komen bij Sjablonen zonder map.`);
      if (n > 0 && !window.confirm(vraag)) return;
      onChange(verwijderMap(concept, id));
      sluit();
    },
    mapWijzigen: (id, deel) => onChange(wijzigMap(concept, id, deel)),
    sjabloonWijzigen: (key, deel) => {
      onChange(wijzigSjabloon(concept, key, deel));
      if (deel.map) openMap(deel.map);
    },
    sjabloonVerwijderen: (key) => {
      onChange(verwijderSjabloon(concept, key));
      if (selSjabloon?.key === key) onSel(null);
      paneelRef.current?.focus();
    },
    sjabloonToevoegen: (map, nummer, naam) => {
      onChange(voegSjabloonToe(concept, map, nummer, naam));
      openMap(map);
    },
  };

  const vouw = (id: string) =>
    setOpen((o) => {
      const nieuw = new Set(o);
      if (!nieuw.delete(id)) nieuw.add(id);
      return nieuw;
    });
  const vouwAlles = (uit: boolean) =>
    setOpen(new Set(concept.mappen.filter((m) => uit || m.parent === null).map((m) => m.id)));

  return (
    <div className="zm-editor">
      <div className="zm-bar">
        <span className="zm-seg" role="group" aria-label="Richting">
          {(
            [
              ['lr', 'Links → rechts'],
              ['td', 'Boven → onder'],
            ] as const
          ).map(([r, label]) => (
            <button
              key={r}
              type="button"
              className={richting === r ? 'active' : ''}
              aria-pressed={richting === r}
              onClick={() => setRichting(r)}
            >
              {label}
            </button>
          ))}
        </span>
        {kanBewerken && (
          <button
            type="button"
            className={`zm-linkbtn ${bewerken ? 'on' : ''}`}
            onClick={() => setBewerkStand(!bewerken)}
          >
            {bewerken ? '✓ Klaar met bewerken' : '✎ Structuur bewerken'}
          </button>
        )}
        <label className="zm-check">
          <input
            type="checkbox"
            checked={toonSjablonen}
            onChange={(e) => setToonSjablonen(e.target.checked)}
          />{' '}
          Sjablonen tonen
        </label>
        <button type="button" className="zm-linkbtn muted" onClick={() => vouwAlles(true)}>
          Alles uitklappen
        </button>
        <button type="button" className="zm-linkbtn muted" onClick={() => vouwAlles(false)}>
          Alles inklappen
        </button>
        <span className="zm-hint">
          {bewerken
            ? 'Namen bewerk je in de kaart; + voegt een submap toe, × verwijdert een map met alles eronder.'
            : 'Klik op een map of sjabloon voor details.'}
        </span>
      </div>

      <div className="zm-work">
        <div className="zm-canvas" role="group" aria-label="Takkendiagram van de zaakmap">
          <div
            className="zm-chart"
            ref={kaartenRef}
            style={{ width: indeling.breedte, height: indeling.hoogte }}
          >
            {indeling.lijnen.map((l, i) => (
              <div
                key={i}
                className={`zm-line ${l.sjabloon ? 'doc' : ''}`}
                style={{ left: l.x, top: l.y, width: l.breedte, height: l.hoogte }}
              />
            ))}
            {indeling.kaarten.map((k) => {
              const plek = { left: k.x, top: k.y, width: B, height: H };
              if (k.soort === 'sjabloon') {
                const d = k.sjabloon;
                const gekozen = selSjabloon?.key === d.key;
                return (
                  <div
                    key={d.key}
                    className={`zm-doc ${d.bron} ${gekozen ? 'sel' : ''} ${bewerken ? 'editing' : ''}`}
                    style={plek}
                  >
                    <button
                      type="button"
                      className="zm-docopen"
                      aria-current={gekozen || undefined}
                      onClick={() => acties.kiesSjabloon(d.key)}
                    >
                      <span className="t">
                        <span className="nr">{d.edocsNummer}</span> {d.naam}
                      </span>{' '}
                      <span className="meta">{d.gebruik}</span>
                    </button>
                    {bewerken && (
                      <button
                        type="button"
                        className="zm-x"
                        title="Sjabloon verwijderen"
                        aria-label={`Verwijder sjabloon ${d.edocsNummer} ${d.naam}`}
                        onClick={() => acties.sjabloonVerwijderen(d.key)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              }

              const { map } = k;
              const isRoot = map.parent === null;
              const gekozen = selMap?.id === map.id;
              const kinderen = submappen(concept, map.id).length;
              const sjablonen = sjablonenIn(concept, map.id).length;
              const naam = isRoot ? rootLabel : map.naam;
              const isOpen = open.has(map.id);
              return (
                <div
                  key={map.id}
                  data-map={map.id}
                  className={`zm-card ${isRoot ? 'root' : ''} ${gekozen ? 'sel' : ''} ${
                    opgeslagen.has(map.id) ? '' : 'nieuw'
                  } ${bewerken ? 'editing' : ''}`}
                  style={plek}
                >
                  {bewerken && !isRoot ? (
                    <input
                      aria-label={`Naam map ${map.code}`}
                      value={map.naam}
                      maxLength={200}
                      onChange={(e) => acties.mapWijzigen(map.id, { naam: e.target.value })}
                      onFocus={() => acties.kiesMap(map.id)}
                    />
                  ) : (
                    <button
                      type="button"
                      className="zm-open"
                      aria-current={gekozen || undefined}
                      onClick={() => acties.kiesMap(map.id)}
                    >
                      {!isRoot && <span className="code">{map.code}</span>} {naam}
                    </button>
                  )}
                  <span className="meta">
                    {[
                      isRoot ? '' : `${prefix}-${map.code}`,
                      telling(kinderen, 'sub', 'sub'),
                      telling(sjablonen, 'sjabloon', 'sjablonen'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {!isRoot && kinderen + sjablonen > 0 && (
                    <button
                      type="button"
                      className="zm-fold"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? 'Inklappen' : 'Uitklappen'}: ${naam}`}
                      onClick={() => vouw(map.id)}
                    >
                      {isOpen ? '–' : '+'}
                    </button>
                  )}
                  {bewerken && !isRoot && (
                    <button
                      type="button"
                      className="zm-x"
                      title="Map verwijderen"
                      aria-label={`Verwijder map ${map.code} ${naam}`}
                      onClick={() => acties.mapVerwijderen(map.id)}
                    >
                      ×
                    </button>
                  )}
                  {bewerken && (
                    <button
                      type="button"
                      className="zm-add"
                      style={
                        td ? { left: B / 2 - 12, top: H - 12 } : { left: B - 12, top: H / 2 - 12 }
                      }
                      title="Submap toevoegen"
                      aria-label={`Submap toevoegen onder ${naam}`}
                      onClick={() => acties.submapToevoegen(map.id)}
                    >
                      +
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <aside className="zm-panel" aria-label="Details" tabIndex={-1} ref={paneelRef}>
          {selMap ? (
            <MapPaneel
              map={selMap}
              concept={concept}
              bewerken={bewerken}
              kanBewerken={kanBewerken}
              edocsNaam={
                selMap.parent === null ? rootLabel : `${prefix}-${selMap.code} ${selMap.naam}`
              }
              acties={acties}
            />
          ) : selSjabloon ? (
            <SjabloonPaneel
              sjabloon={selSjabloon}
              concept={concept}
              bewerken={bewerken}
              kanBewerken={kanBewerken}
              prefix={prefix}
              acties={acties}
            />
          ) : (
            <Overzicht concept={concept} acties={acties} />
          )}
        </aside>
      </div>
    </div>
  );
}
