import { useState } from 'react';
import { phaseIndex, subPhaseStatus, type Position } from '@ronl/shared';
import { datum, maandJaar } from '../../pages/infra-board/datum';
import { gereed, type OverzichtRij } from '../../pages/infra-board/overzicht';
import { MAIN_PHASES, shortCode, subPhasesOf } from '../../pages/infra-board/phases';
import type { ProjectStatus } from '../../pages/infra-board/planning';
import { RIP_PHASES, ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';
import { flip, type SortState } from '../../pages/infra-board/sorteer';
import { Badge, SortTh } from './bord-ui';

type K = 'nr' | 'fase' | 'leider' | 'acties' | 'deadline' | 'gereed' | 'status';
const KOPPEN: [K, string][] = [
  ['nr', 'Project'],
  ['fase', 'Huidige fase'],
  ['leider', 'Projectleider'],
  ['acties', 'Open acties'],
  ['deadline', 'Eerste deadline'],
  ['gereed', 'Project gereed'],
  ['status', 'Status'],
];
const RANG: Record<ProjectStatus, number> = { late: 0, soon: 1, waiting: 2, ok: 3, done: 4 };
/** Sorts what is not known last. */
const ONBEKEND = Number.MAX_SAFE_INTEGER;

const waarde = (r: OverzichtRij, k: K): number | string => {
  const { ref, pos, team } = r.project;
  return {
    nr: ref.nr,
    fase: phaseIndex(pos.current) + (pos.state === 'loopt' ? 0 : 0.5),
    leider: team.projectleider?.naam ?? '\uffff',
    acties: r.open?.aantal ?? ONBEKEND,
    deadline: r.open?.eerste?.getTime() ?? ONBEKEND,
    gereed: gereed(r)?.getTime() ?? ONBEKEND,
    status: r.status ? RANG[r.status] : ONBEKEND,
  }[k];
};

/** Twelve cells, one per sub-phase, grouped by main phase. */
function Ladder({ pos }: { pos: Position }) {
  const klaar = RIP_PHASES.filter((s) => subPhaseStatus(s.code, pos) === 'done').length;
  return (
    <span
      className="ib-ladder"
      role="img"
      aria-label={`${klaar} van ${RIP_PHASES.length} deelfasen afgerond`}
    >
      {MAIN_PHASES.filter((m) => m.inIou).map((m) => (
        <span key={m.code}>
          {subPhasesOf(m.code).map((s) => (
            <i key={s.code} className={subPhaseStatus(s.code, pos)} />
          ))}
        </span>
      ))}
    </span>
  );
}

export default function ProjectTabel({
  rijen,
  onOpen,
}: {
  rijen: readonly OverzichtRij[];
  onOpen: (r: OverzichtRij) => void;
}) {
  const [sort, setSort] = useState<SortState<K>>({ key: 'status', asc: true });
  const gesorteerd = [...rijen].sort((a, b) => {
    const x = waarde(a, sort.key);
    const y = waarde(b, sort.key);
    const c = typeof x === 'number' ? x - (y as number) : x.localeCompare(y as string, 'nl');
    // Among equals the live projects come before the examples.
    return (
      (sort.asc ? 1 : -1) * c ||
      Number(a.voorbeeld) - Number(b.voorbeeld) ||
      a.project.ref.nr.localeCompare(b.project.ref.nr, 'nl')
    );
  });
  return (
    <div className="ib-scroll" tabIndex={0} role="region" aria-label="Projecten in tabelvorm">
      <table className="ib-table projects">
        <thead>
          <tr>
            {KOPPEN.map(([k, label]) => (
              <SortTh key={k} k={k} sort={sort} onSort={(key) => setSort((s) => flip(s, key))}>
                {label}
              </SortTh>
            ))}
          </tr>
        </thead>
        <tbody>
          {gesorteerd.map((r) => {
            const { ref, naam, pos, team } = r.project;
            const klaar = gereed(r);
            return (
              <tr key={r.sleutel}>
                <th scope="row">
                  <button type="button" className="ib-link" onClick={() => onOpen(r)}>
                    <span className="ib-num">{ref.nr}</span> {naam}
                  </button>
                  {r.voorbeeld && <small>voorbeeld</small>}
                </th>
                <td>
                  {pos.state === 'afgerond'
                    ? 'RIP afgerond'
                    : `${shortCode(pos.current)} ${ripPhaseByCode(pos.current)!.name}${pos.state === 'wachtend' ? ' (afgerond)' : ''}`}
                  <Ladder pos={pos} />
                </td>
                <td>{team.projectleider?.naam ?? 'Niet ingevuld'}</td>
                <td>
                  <span className="ib-num">{r.open?.aantal ?? '–'}</span>
                  {!!r.open?.teLaat && <small className="late">{r.open.teLaat} te laat</small>}
                </td>
                <td className="ib-nowrap ib-num">{r.open?.eerste ? datum(r.open.eerste) : '–'}</td>
                <td className="ib-nowrap">
                  {klaar ? `${pos.state === 'afgerond' ? '' : '± '}${maandJaar(klaar)}` : '–'}
                </td>
                <td>{r.status ? <Badge status={r.status} /> : '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
