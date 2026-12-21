import { useState } from 'react';
import type { ZaakmapBron, ZaakmapMap } from '@ronl/shared';
import {
  sjablonenIn,
  submappen,
  type Concept,
  type ConceptSjabloon,
} from '../../pages/infra-board/zaakmap-model';

/** The changes the detail panel can make; ZaakmapEditor carries them out. */
export interface ZaakmapActies {
  kiesMap: (id: string) => void;
  kiesSjabloon: (key: string) => void;
  sluit: () => void;
  submapToevoegen: (ouderId: string) => void;
  mapVerwijderen: (id: string) => void;
  mapWijzigen: (id: string, deel: Partial<Pick<ZaakmapMap, 'code' | 'naam'>>) => void;
  sjabloonWijzigen: (key: string, deel: Partial<ConceptSjabloon>) => void;
  sjabloonVerwijderen: (key: string) => void;
  sjabloonToevoegen: (map: string, edocsNummer: string, naam: string) => void;
}

const BRON: Record<ZaakmapBron, { label: string; kort: string }> = {
  infra: { label: 'map door Infra genoemd', kort: 'Infra' },
  voorstel: { label: 'voorstel, nog te bevestigen', kort: 'voorstel' },
};

const alleenCijfers = (v: string) => v.replace(/\D/g, '');

function Kop({ tekst, onSluit }: { tekst: string; onSluit: () => void }) {
  return (
    <div className="zm-panel-head">
      <p className="zm-eyebrow">{tekst}</p>
      <button type="button" className="zm-close" aria-label="Details sluiten" onClick={onSluit}>
        ×
      </button>
    </div>
  );
}

function SjabloonKnop({
  sjabloon: d,
  metBron,
  onKies,
}: {
  sjabloon: ConceptSjabloon;
  metBron?: boolean;
  onKies: (key: string) => void;
}) {
  return (
    <button type="button" className="zm-docref" onClick={() => onKies(d.key)}>
      <span className="nr">{d.edocsNummer}</span> {d.naam}{' '}
      <span className="s">
        {d.gebruik}
        {metBron && ` · ${BRON[d.bron].kort}`}
      </span>
    </button>
  );
}

export function Overzicht({ concept, acties }: { concept: Concept; acties: ZaakmapActies }) {
  const root = concept.mappen.find((m) => m.parent === null)!;
  const hoofdmappen = submappen(concept, root.id).length;
  const los = concept.sjablonen.filter((d) => d.map === null);
  const infra = concept.sjablonen.filter((d) => d.map !== null && d.bron === 'infra').length;
  const cijfers: Array<[number, string]> = [
    [hoofdmappen, 'hoofdmappen'],
    [concept.mappen.length - hoofdmappen - 1, 'submappen'],
    [concept.sjablonen.length - los.length, 'sjablonen gekoppeld'],
    [infra, 'map door Infra genoemd'],
  ];
  return (
    <div>
      <p className="zm-eyebrow">Overzicht</p>
      <div className="zm-stats">
        {cijfers.map(([n, label]) => (
          <div key={label}>
            <b>{n}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className="zm-legend">
        <span>
          <i className="sw" />
          Map
        </span>
        <span>
          <i className="sw doc" />
          Sjabloon, map door Infra genoemd
        </span>
        <span>
          <i className="sw doc voorstel" />
          Sjabloon, voorstel
        </span>
      </div>
      <h2 className="zm-h3">
        Sjablonen zonder map <span className="c">{los.length}</span>
      </h2>
      {los.length === 0 ? (
        <p className="zm-muted">Elk sjabloon heeft een map.</p>
      ) : (
        <ul className="zm-doclist">
          {los.map((d) => (
            <li key={d.key}>
              <SjabloonKnop sjabloon={d} onKies={acties.kiesSjabloon} />
            </li>
          ))}
        </ul>
      )}
      {!concept.mappen.some((m) => m.code === '40') && (
        <p className="zm-muted zm-los">Er is geen map 40; zo is de zaakmap in eDOCS ingericht.</p>
      )}
    </div>
  );
}

function SjabloonKoppelen({
  map,
  concept,
  acties,
}: {
  map: ZaakmapMap;
  concept: Concept;
  acties: ZaakmapActies;
}) {
  const [keuze, setKeuze] = useState('');
  const [nummer, setNummer] = useState('');
  const [naam, setNaam] = useState('');
  const bestaat = concept.sjablonen.some((d) => d.edocsNummer === nummer);
  return (
    <div className="zm-linkbox">
      <label htmlFor="zm-kies">Sjabloon koppelen</label>
      <div className="zm-row">
        <select id="zm-kies" value={keuze} onChange={(e) => setKeuze(e.target.value)}>
          <option value="">Kies een sjabloon…</option>
          {concept.sjablonen
            .filter((d) => d.map !== map.id)
            .map((d) => (
              <option key={d.key} value={d.key}>
                {d.edocsNummer} · {d.naam}
                {d.map === null ? ' (zonder map)' : ''}
              </option>
            ))}
        </select>
        <button
          type="button"
          className="v2-btn v2-btn-sm"
          disabled={!keuze}
          onClick={() => {
            acties.sjabloonWijzigen(keuze, { map: map.id });
            setKeuze('');
          }}
        >
          Koppelen
        </button>
      </div>
      <p className="zm-muted">Een sjabloon staat in één map: koppelen verplaatst het hierheen.</p>
      <label htmlFor="zm-nummer">Ander eDOCS-sjabloon</label>
      <div className="zm-row three">
        <input
          id="zm-nummer"
          placeholder="eDOCS-nummer"
          inputMode="numeric"
          maxLength={20}
          value={nummer}
          onChange={(e) => setNummer(alleenCijfers(e.target.value))}
        />
        <input
          aria-label="Naam sjabloon"
          placeholder="Naam"
          maxLength={200}
          value={naam}
          onChange={(e) => setNaam(e.target.value)}
        />
        <button
          type="button"
          className="v2-btn v2-btn-sm"
          disabled={!nummer || bestaat || !naam.trim()}
          onClick={() => {
            acties.sjabloonToevoegen(map.id, nummer, naam.trim());
            setNummer('');
            setNaam('');
          }}
        >
          Toevoegen
        </button>
      </div>
      {bestaat && (
        <p className="zm-muted" role="status">
          Sjabloon {nummer} staat al in de lijst; koppel het hierboven.
        </p>
      )}
    </div>
  );
}

export function MapPaneel({
  map,
  concept,
  bewerken,
  kanBewerken,
  edocsNaam,
  acties,
}: {
  map: ZaakmapMap;
  concept: Concept;
  bewerken: boolean;
  kanBewerken: boolean;
  /** Its name in eDOCS: `28103-11 Projectplan`, or the root's own. */
  edocsNaam: string;
  acties: ZaakmapActies;
}) {
  const isRoot = map.parent === null;
  const kinderen = submappen(concept, map.id).length;
  const sjablonen = sjablonenIn(concept, map.id);
  return (
    <div>
      <Kop tekst={isRoot ? 'Zaakmap' : 'Map'} onSluit={acties.sluit} />
      {isRoot ? (
        <h2 className="zm-title">{edocsNaam}</h2>
      ) : bewerken ? (
        <div className="zm-fields">
          <label>
            Code
            <input
              value={map.code}
              onChange={(e) => acties.mapWijzigen(map.id, { code: e.target.value })}
            />
          </label>
          <label>
            Naam
            <input
              value={map.naam}
              maxLength={200}
              onChange={(e) => acties.mapWijzigen(map.id, { naam: e.target.value })}
            />
          </label>
        </div>
      ) : (
        <h2 className="zm-title">
          <span className="code">{map.code}</span>
          {map.naam}
        </h2>
      )}
      {!isRoot && (
        <p className="zm-path">
          Naam in eDOCS: <code>{edocsNaam}</code>
        </p>
      )}
      <div className="zm-meta-row">
        <span>Submappen</span>
        <b>{kinderen}</b>
      </div>

      <h2 className="zm-h3">
        Gekoppelde sjablonen <span className="c">{sjablonen.length}</span>
      </h2>
      {sjablonen.length === 0 ? (
        <p className="zm-muted">Nog geen sjabloon in deze map.</p>
      ) : (
        <ul className="zm-doclist">
          {sjablonen.map((d) => (
            <li key={d.key}>
              <SjabloonKnop sjabloon={d} metBron onKies={acties.kiesSjabloon} />
              {bewerken && (
                <span className="zm-docacts">
                  <button
                    type="button"
                    className="zm-linkbtn muted"
                    aria-label={`Ontkoppelen: sjabloon ${d.edocsNummer} ${d.naam}`}
                    onClick={() => acties.sjabloonWijzigen(d.key, { map: null })}
                  >
                    Ontkoppelen
                  </button>
                  <button
                    type="button"
                    className="zm-linkbtn danger"
                    aria-label={`Verwijderen: sjabloon ${d.edocsNummer} ${d.naam}`}
                    onClick={() => acties.sjabloonVerwijderen(d.key)}
                  >
                    Verwijderen
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {bewerken && !isRoot && (
        <SjabloonKoppelen key={map.id} map={map} concept={concept} acties={acties} />
      )}
      {bewerken && (
        <div className="zm-actions">
          <button
            type="button"
            className="zm-linkbtn"
            onClick={() => acties.submapToevoegen(map.id)}
          >
            + Submap toevoegen
          </button>
          {!isRoot && (
            <button
              type="button"
              className="zm-linkbtn danger"
              onClick={() => acties.mapVerwijderen(map.id)}
            >
              Map verwijderen
              {kinderen > 0 && ` (met ${kinderen} ${kinderen === 1 ? 'submap' : 'submappen'})`}
            </button>
          )}
        </div>
      )}
      {!bewerken && kanBewerken && (
        <p className="zm-muted zm-los">
          Kies ✎ Structuur bewerken om deze map te wijzigen of sjablonen te koppelen.
        </p>
      )}
    </div>
  );
}

export function SjabloonPaneel({
  sjabloon: d,
  concept,
  bewerken,
  kanBewerken,
  prefix,
  acties,
}: {
  sjabloon: ConceptSjabloon;
  concept: Concept;
  bewerken: boolean;
  kanBewerken: boolean;
  prefix: string;
  acties: ZaakmapActies;
}) {
  const map = concept.mappen.find((m) => m.id === d.map);
  const wijzig = (deel: Partial<ConceptSjabloon>) => acties.sjabloonWijzigen(d.key, deel);
  return (
    <div>
      <Kop tekst="eDOCS-sjabloon" onSluit={acties.sluit} />
      {bewerken ? (
        <div className="zm-fields">
          <label>
            eDOCS-nummer
            <input
              inputMode="numeric"
              maxLength={20}
              value={d.edocsNummer}
              onChange={(e) => wijzig({ edocsNummer: alleenCijfers(e.target.value) })}
            />
          </label>
          <label>
            Naam
            <input
              maxLength={200}
              value={d.naam}
              onChange={(e) => wijzig({ naam: e.target.value })}
            />
          </label>
          <label>
            Gebruikt in (fase · taak)
            <input
              maxLength={200}
              value={d.gebruik}
              onChange={(e) => wijzig({ gebruik: e.target.value })}
            />
          </label>
          <label>
            Map
            <select value={d.map ?? ''} onChange={(e) => wijzig({ map: e.target.value || null })}>
              <option value="">Geen map</option>
              {concept.mappen
                .filter((m) => m.parent !== null)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} {m.naam}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Status van de map
            <select
              value={d.bron}
              onChange={(e) => wijzig({ bron: e.target.value as ZaakmapBron })}
            >
              <option value="voorstel">Voorstel, nog te bevestigen</option>
              <option value="infra">Door Infra genoemd</option>
            </select>
          </label>
        </div>
      ) : (
        <>
          <h2 className="zm-title">
            <span className="code">{d.edocsNummer}</span>
            {d.naam}
          </h2>
          <div className="zm-meta-row">
            <span>Gebruikt in</span>
            <b>{d.gebruik}</b>
          </div>
          <div className="zm-meta-row">
            <span>Map</span>
            <b>
              {map ? (
                <button type="button" className="zm-linkbtn" onClick={() => acties.kiesMap(map.id)}>
                  {prefix}-{map.code} {map.naam}
                </button>
              ) : (
                'Geen map'
              )}
            </b>
          </div>
          <div className="zm-meta-row">
            <span>Status van de map</span>
            <b>{BRON[d.bron].label}</b>
          </div>
        </>
      )}
      <p className="zm-muted">
        Een nieuw document uit dit sjabloon wordt in deze map opgeslagen. Het sjabloon zelf blijft
        in eDOCS ongewijzigd.
      </p>
      {bewerken && (
        <div className="zm-actions">
          <button
            type="button"
            className="zm-linkbtn danger"
            onClick={() => acties.sjabloonVerwijderen(d.key)}
          >
            Sjabloon verwijderen uit de zaakmap
          </button>
          <p className="zm-muted">Het document in eDOCS blijft bestaan.</p>
        </div>
      )}
      {!bewerken && kanBewerken && (
        <p className="zm-muted zm-los">
          Kies ✎ Structuur bewerken om dit sjabloon te wijzigen of te verwijderen.
        </p>
      )}
    </div>
  );
}
