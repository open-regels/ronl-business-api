import { useEffect, useRef, useState } from 'react';
import type { PhaseSwimlaneModel, SwimNode } from '@ronl/shared';
import { datum } from '../../pages/infra-board/datum';
import {
  geldend,
  opEenRegel,
  rolVan,
  taakStatus,
  type BordTaak,
} from '../../pages/infra-board/taken';
import ProcessView from '../process/ProcessView';
import type { StatusKey } from '../process/status';
import { Badge } from './bord-ui';

const AUTOMATISCH = new Set<SwimNode['kind']>(['service', 'script', 'rule']);
/** Column and lane widths of the drawing (PhaseSwimlane, and the skin in werkoverzicht.css). */
const KOLOM = 240;
const ROLLEN = 176;

/** "Waar bevindt het proces zich?": the process of the SELECTED sub-phase, never another's. */
export default function ProcessPanel({
  titel,
  toelichting,
  model,
  laden,
  statusById,
  open,
  vandaag,
  onOpenTaak,
}: {
  titel: string;
  /** What the diagram shows when no task is open. */
  toelichting: string | null;
  model: PhaseSwimlaneModel | null;
  laden: boolean;
  statusById: Record<string, StatusKey>;
  open: BordTaak[];
  vandaag: Date;
  onOpenTaak: (id: string) => void;
}) {
  const [gekozen, setGekozen] = useState<string | null>(null);
  const [overzicht, setOverzicht] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [passend, setPassend] = useState(1);
  const vak = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!model) return;
    const breedte = (Math.max(0, ...model.nodes.map((n) => n.col)) + 1) * KOLOM + ROLLEN;
    const meet = () => {
      if (vak.current) setPassend(Math.min(1, Math.max(0.3, vak.current.clientWidth / breedte)));
    };
    meet();
    window.addEventListener('resize', meet);
    return () => window.removeEventListener('resize', meet);
  }, [model]);

  const volgorde = [...open].sort(
    (a, b) => (geldend(a)?.getTime() ?? Infinity) - (geldend(b)?.getTime() ?? Infinity) || 0
  );
  const node = model?.nodes.find((n) => n.id === gekozen);
  const taak = volgorde.find((t) => t.nodeId === gekozen);
  const taakDag = taak && geldend(taak);
  const documenten = [...(node?.docs ?? []), ...(node?.linkedDocs ?? [])];

  return (
    <section className="ib-panel" aria-labelledby="ib-proces-h">
      <div className="ib-panel-head">
        <div>
          <h2 id="ib-proces-h">Waar bevindt het proces zich?</h2>
          <p className="ib-proc-title">{titel}</p>
        </div>
        {model && (
          <div className="ib-tools">
            {volgorde.length > 0 && !overzicht && (
              <button type="button" className="ib-btn quiet" onClick={() => setNonce((n) => n + 1)}>
                Naar huidige stap
              </button>
            )}
            <button type="button" className="ib-btn quiet" onClick={() => setOverzicht((o) => !o)}>
              {overzicht ? 'Leesbaar formaat' : 'Hele proces in beeld'}
            </button>
          </div>
        )}
      </div>

      <div className="ib-where">
        {toelichting && <p>{toelichting}</p>}
        {volgorde.map((t) => {
          const dag = geldend(t);
          const status = taakStatus(t, vandaag);
          return (
            <p key={t.id}>
              <span className="dot" aria-hidden="true" />
              <span>
                Nu: <b>{t.naam}</b>
                {t.rol && ` (${t.rol})`}
                {dag && `, deadline ${datum(dag)}`}
              </span>
              {status && <Badge status={status} />}
            </p>
          );
        })}
      </div>

      {model ? (
        <div ref={vak} className={`ib-swimbox${overzicht ? ' overview' : ''}`}>
          <ProcessView
            key={nonce}
            model={model}
            statusById={statusById}
            tasks={open.map((t) => ({
              taskDefinitionKey: t.nodeId,
              assignee: t.assignee ?? undefined,
            }))}
            activeLabel="Huidige stap"
            scrollToNodeId={volgorde[0]?.nodeId ?? null}
            onSelectNode={(n) => setGekozen((g) => (g === n.id ? null : n.id))}
            selectedNodeId={gekozen}
            zoom={overzicht ? passend : 1}
            greyUntakenLines
          />
        </div>
      ) : (
        <p className="ib-empty">
          {laden
            ? 'Bezig met laden…'
            : 'Het processchema van deze deelfase kon niet worden opgehaald. Probeer het later opnieuw.'}
        </p>
      )}

      {node && (
        <div className="ib-detail" role="region" aria-label="Gekozen stap">
          <div>
            <h3>{opEenRegel(node.label)}</h3>
            <p>
              {AUTOMATISCH.has(node.kind)
                ? 'Automatische stap'
                : `Rol: ${rolVan(model, node.id) || 'niet bekend'}`}
              .{' '}
              {taak
                ? taakDag && `Deadline ${datum(taakDag)}.`
                : statusById[node.id] === 'done'
                  ? 'Deze stap is afgerond.'
                  : statusById[node.id] === 'active'
                    ? 'Deze stap loopt nu.'
                    : 'Deze stap is nog niet aan de beurt of is niet nodig geweest.'}
            </p>
            {documenten.length > 0 && <p>Documenten: {documenten.join(', ')}.</p>}
          </div>
          <div className="ib-detail-act">
            {taak && (
              <button type="button" className="ib-btn" onClick={() => onOpenTaak(taak.id)}>
                Taak openen
              </button>
            )}
            <button type="button" className="ib-btn quiet" onClick={() => setGekozen(null)}>
              Sluiten
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
