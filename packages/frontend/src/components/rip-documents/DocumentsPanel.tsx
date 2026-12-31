/**
 * Projectdocumenten: every document a sub-phase of a project declares, or of
 * all its sub-phases together, with where it is kept, its eDOCS number and
 * version, and its status; under it, for a sub-phase with a kredietcheck, the
 * Beslispunt strip.
 */
import { useState } from 'react';
import { ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';
import { shortCode } from '../../pages/infra-board/phases';
import { flip, type SortState } from '../../pages/infra-board/sorteer';
import {
  useDocumentsOfRuns,
  useInstanceDocuments,
  type AsyncState,
} from '../../services/infra.api';
import type {
  DocKind,
  InstanceDocument,
  InstanceDocumentsData,
  KredietCheck,
} from '../../services/rip-documents.types';
import { Chips, SortTh } from '../InfraBoardDashboard/bord-ui';
import {
  euro,
  figureDef,
  kredietSuggestion,
  OPTIONAL_CONDITIONS,
  shortDate,
  STATUS,
} from './model';
import './rip-documents.css';

/** A document the process will ask for, before its sub-phase has started. */
export interface VerwachtDocument {
  naam: string;
  kind: DocKind;
}

interface Props {
  /** The run of the chosen sub-phase; null when it has none. */
  instanceId: string | null;
  phaseCode: string;
  /** Every run of the project, for "Alle deelfasen". */
  runs: readonly { code: string; instanceId: string }[];
  /** What the sub-phase will deliver, shown while it has no run. */
  verwacht: VerwachtDocument[];
  /** What to say when there is nothing to show. */
  leeg: string;
  /** Opens the task that produces a missing document, when it is open for this user. */
  onOpenTask?: (taskKey: string) => void;
  /** Task keys that are open for this user, so "Taak openen" is only offered where it works. */
  openTaskKeys?: Set<string>;
  /** Changes when the documents should be read again (a task was completed). */
  refreshKey?: number;
  /** The documents of this run, when the page already read them; else the panel does. */
  gelezen?: AsyncState<InstanceDocumentsData>;
}

/** Candidate groups as the people who hold them: rip-projectleider -> Projectleider. */
const roleLabel = (groups: string[]) =>
  groups
    .map((g) => g.replace(/^rip-/, '').replace(/-/g, ' '))
    .map((g) => g.charAt(0).toUpperCase() + g.slice(1))
    .join(', ');

const PLAATS: Record<DocKind, string> = {
  A: 'In de IOU gemaakt',
  B: 'In eDOCS, gekoppeld',
  BP: 'In eDOCS, met kerngetallen',
};
/** Where it is or, while it is not linked yet, where it has to come from. */
const plaats = (kind: DocKind, gekoppeld: boolean) =>
  kind === 'B' && !gekoppeld ? 'In eDOCS, te koppelen' : PLAATS[kind];

type K = 'fase' | 'naam' | 'status';
interface Rij extends Record<K, string> {
  id: string;
  kind: DocKind;
  /** Absent for a document that is only expected. */
  d?: InstanceDocument;
  /** This user can open the task that waits on it. */
  taakOpen?: boolean;
}

function edocsText({
  version,
  modified,
  uploadedVia,
  inWorkspace,
}: NonNullable<InstanceDocument['edocs']>) {
  const versie = [version && `versie ${version}`, shortDate(modified)].filter(Boolean).join(' · ');
  return (
    versie ||
    (uploadedVia === 'ronl' && inWorkspace === false
      ? 'geüpload naar eDOCS, niet in de projectmap'
      : '')
  );
}

function DocRow({
  rij: { fase, naam, status, kind, d, taakOpen },
  onOpenTask,
}: {
  rij: Rij;
  onOpenTask?: (taskKey: string) => void;
}) {
  const present = d?.checklist?.filter((c) => c.present).length ?? 0;
  return (
    <tr>
      <td>{fase}</td>
      <td>
        <span className="nm">{naam}</span>
        {d?.format && <small>format {d.format}</small>}
        {d?.optional && (
          <small>{OPTIONAL_CONDITIONS[d.slug]?.note ?? 'Alleen nodig onder voorwaarden'}</small>
        )}
        {d && (
          <small>
            Taak: {d.taskName}
            {d.candidateGroups.length > 0 && ` (${roleLabel(d.candidateGroups)})`}
          </small>
        )}
      </td>
      <td>
        {plaats(kind, !!d?.edocs)}
        {d?.edocs && (
          <small>
            <span className="ib-num">{d.edocs.documentNumber}</span> {edocsText(d.edocs)}
          </small>
        )}
      </td>
      <td>
        <span className={`ripdoc-docst ${d ? STATUS[d.status].cls : 'nil'}`}>{status}</span>
        {d?.map && d.status === 'linked' && d.checklist && (
          <small>
            Map · {present}/{d.checklist.length} verplichte documenten aanwezig
          </small>
        )}
        {d?.figures && d.status === 'linked' && (
          <dl className="ripdoc-figs">
            {Object.entries(d.figures).map(([k, v]) => {
              const def = figureDef(d.slug, k);
              return (
                <div key={k}>
                  <dt>{def.label}</dt>
                  <dd>{v === null ? '–' : def.unit === 'eur' ? euro(v) : v}</dd>
                </div>
              );
            })}
          </dl>
        )}
        {taakOpen && d && (
          <button type="button" className="ib-link" onClick={() => onOpenTask?.(d.taskKey)}>
            Taak openen
          </button>
        )}
      </td>
    </tr>
  );
}

function Beslispunt({
  kc,
  onOpenTask,
  openTaskKeys,
}: {
  kc: KredietCheck;
  onOpenTask?: (taskKey: string) => void;
  openTaskKeys?: Set<string>;
}) {
  const voorstel = kredietSuggestion(kc.raming, kc.krediet);
  const meaning = (value: string | null) =>
    value === kc.values.binnen ? 'binnen' : value === kc.values.buiten ? 'buiten' : null;
  const answer = meaning(kc.answer);
  return (
    <div className="ripdoc-kcstrip">
      <div className="q">
        <span className="lbl">Beslispunt</span>
        <b>Raming binnen of buiten projectkrediet?</b>
        <span className="role">{kc.taskName}</span>
      </div>
      {kc.raming === null ? (
        <p className="msg">Wacht op de kerngetallen van de raming.</p>
      ) : (
        <div className="body">
          <dl className="ripdoc-kc-nums">
            <div>
              <dt>Raming</dt>
              <dd>{euro(kc.raming)}</dd>
            </div>
            <div>
              <dt>Projectkrediet</dt>
              <dd>{kc.krediet === null ? '–' : euro(kc.krediet)}</dd>
            </div>
            {kc.krediet !== null && (
              <div>
                <dt>Verschil</dt>
                <dd className={kc.raming > kc.krediet ? 'over' : 'under'}>
                  {kc.raming > kc.krediet ? '+ ' : '− '}
                  {euro(Math.abs(kc.raming - kc.krediet))}
                </dd>
              </div>
            )}
          </dl>
          {answer ? (
            <div className="act">
              <span>
                Bevestigd: <b>{answer} projectkrediet</b>
                {voorstel && answer !== voorstel && (
                  <span className="dev"> · afwijkend van voorstel</span>
                )}
              </span>
              {kc.afwijking && <span className="reason">Reden: {kc.afwijking}</span>}
            </div>
          ) : (
            <div className="act">
              {voorstel ? (
                <span>
                  Voorstel IOU: <b>{voorstel} projectkrediet</b>
                </span>
              ) : (
                <span>Het projectkrediet wordt bij de taak ingevuld.</span>
              )}
              {onOpenTask && openTaskKeys?.has(kc.taskKey) && (
                <button type="button" className="ib-btn" onClick={() => onOpenTask(kc.taskKey)}>
                  Taak openen
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const faseNaam = (code: string) => `${code} ${ripPhaseByCode(code)?.name ?? ''}`;

export default function DocumentsPanel({
  instanceId,
  phaseCode,
  runs,
  verwacht,
  leeg,
  onOpenTask,
  openTaskKeys,
  refreshKey = 0,
  gelezen,
}: Props) {
  const [scope, setScope] = useState<'deel' | 'alle'>('deel');
  const [sort, setSort] = useState<SortState<K>>({ key: 'fase', asc: true });
  const eigen = useInstanceDocuments(gelezen ? null : instanceId, refreshKey);
  const deel = gelezen ?? eigen;
  const alle = useDocumentsOfRuns(scope === 'alle' ? runs : null, refreshKey);
  const { loading, error } = scope === 'alle' ? alle : deel;

  const rij = (code: string, d: InstanceDocument): Rij => ({
    id: `${code}/${d.slug}`,
    fase: faseNaam(code),
    naam: d.label,
    status: STATUS[d.status].text,
    kind: d.kind,
    d,
    taakOpen:
      code === phaseCode &&
      d.status === 'missing' &&
      !!onOpenTask &&
      !!openTaskKeys?.has(d.taskKey),
  });
  const rijen: Rij[] =
    scope === 'alle'
      ? (alle.data ?? []).flatMap(({ code, documents }) =>
          documents
            .filter((d) => d.status !== 'later' && d.status !== 'not-needed')
            .map((d) => rij(code, d))
        )
      : instanceId
        ? (deel.data?.documents ?? []).map((d) => rij(phaseCode, d))
        : verwacht.map(({ naam, kind }) => ({
            id: naam,
            fase: faseNaam(phaseCode),
            naam,
            status: 'Nog niet gemaakt',
            kind,
          }));
  rijen.sort((a, b) => (sort.asc ? 1 : -1) * a[sort.key].localeCompare(b[sort.key], 'nl'));
  const on = (k: K) => setSort((s) => flip(s, k));
  const checks = scope === 'deel' && instanceId ? (deel.data?.kredietChecks ?? []) : [];

  return (
    <section className="ib-panel">
      <div className="ib-panel-head">
        <h2>Projectdocumenten</h2>
        {runs.length > 0 && (
          <Chips
            label="Welke documenten"
            value={scope}
            onChange={setScope}
            options={[
              ['deel', `Deelfase ${shortCode(phaseCode)}`],
              ['alle', 'Alle deelfasen'],
            ]}
          />
        )}
      </div>
      {rijen.length > 0 ? (
        <div className="ib-scroll" tabIndex={0} role="region" aria-label="Projectdocumenten">
          <table className="ib-table ripdoc-table">
            <thead>
              <tr>
                <SortTh k="fase" sort={sort} onSort={on}>
                  Procesfase
                </SortTh>
                <SortTh k="naam" sort={sort} onSort={on}>
                  Naam
                </SortTh>
                <th scope="col">Plaats</th>
                <SortTh k="status" sort={sort} onSort={on}>
                  Status
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {rijen.map((r) => (
                <DocRow key={r.id} rij={r} onOpenTask={onOpenTask} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ib-empty">
          {loading
            ? 'Documenten laden…'
            : error
              ? 'De documenten konden niet worden opgehaald. Probeer het later opnieuw.'
              : scope === 'alle'
                ? 'Dit project heeft nog geen documenten.'
                : leeg}
        </p>
      )}
      {checks.map((kc) => (
        <Beslispunt key={kc.taskKey} kc={kc} onOpenTask={onOpenTask} openTaskKeys={openTaskKeys} />
      ))}
    </section>
  );
}
