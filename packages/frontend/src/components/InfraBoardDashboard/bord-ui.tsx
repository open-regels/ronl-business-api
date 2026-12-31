import type { ReactNode } from 'react';
import {
  PLAN_LABEL,
  PROJECT_LABEL,
  type PlanStatus,
  type ProjectStatus,
} from '../../pages/infra-board/planning';
import type { SortState } from '../../pages/infra-board/sorteer';

/** Status as word plus shape, never colour alone. */
const GLYPH: Record<PlanStatus | ProjectStatus, string> = {
  late: 'M6 1.5v6M6 9.6v.9',
  own: 'M3 11V1.5h6L7.6 4 9 6.5H3',
  soon: 'M6 1.2a4.8 4.8 0 1 0 0 9.6a4.8 4.8 0 1 0 0-9.6M6 3.4V6l1.8 1.1',
  ok: 'M1.8 6.4 4.7 9.2 10.2 3',
  done: 'M1.8 6.4 4.7 9.2 10.2 3',
  waiting: 'M4 2.5v7M8 2.5v7',
};

export function Badge({ status }: { status: PlanStatus | ProjectStatus }) {
  return (
    <span className={`ib-badge ${status}`}>
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        <path d={GLYPH[status]} />
      </svg>
      {{ ...PLAN_LABEL, ...PROJECT_LABEL }[status]}
    </span>
  );
}

export function Stats({ open, soon, late }: { open: number; soon: number; late: number }) {
  return (
    <dl className="ib-stats">
      <div>
        <dt>Openstaande taken</dt>
        <dd>{open}</dd>
      </div>
      <div>
        <dt>Deadline &lt; 2 dagen</dt>
        <dd>{soon}</dd>
      </div>
      <div className={late ? 'late' : ''}>
        <dt>Te laat</dt>
        <dd>{late}</dd>
      </div>
    </dl>
  );
}

/** One choice out of a few. */
export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly [T, ReactNode][];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="ib-chips" role="group" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function SortTh<K extends string>({
  k,
  sort,
  onSort,
  children,
}: {
  k: K;
  sort: SortState<K>;
  onSort: (k: K) => void;
  children: ReactNode;
}) {
  const on = sort.key === k;
  return (
    <th scope="col" aria-sort={on ? (sort.asc ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="ib-sort" onClick={() => onSort(k)}>
        {children} <span aria-hidden="true">{on ? (sort.asc ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  );
}
