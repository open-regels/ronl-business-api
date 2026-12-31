import { useEffect, useMemo, useRef, useState } from 'react';
import { liveProjecten } from '../../pages/infra-board/bord-project';
import { getMockPortfolio } from '../../pages/infra-board/infra-board.data';
import {
  useOpenTasks,
  useRipActiveAcrossPhases,
  useRipCompletedAcrossPhases,
} from '../../services/infra.api';
import { BEHEER_ONDERDELEN, BOARD_TABS } from '../../pages/infra-board/board.config';
import type { BoardPlek, ProjectRef } from '../../pages/infra-board/board-plek';

interface Props {
  onClose: () => void;
  onGa: (plek: BoardPlek) => void;
}

interface Hit {
  plek: BoardPlek;
  label: string;
  tag: string;
}

/** Search across views, projects and open tasks. Rendered while it is open. */
export default function InfraCommandPalette({ onClose, onGa }: Props) {
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const { data: live } = useRipActiveAcrossPhases();
  const { data: tasks } = useOpenTasks();
  // Finished instances too, so projects waiting between phases are found (#382).
  // Both come from RipActiveAcrossPhasesProvider: no request of its own.
  const { data: completed } = useRipCompletedAcrossPhases();

  const items: Hit[] = useMemo(() => {
    const project = (ref: ProjectRef): BoardPlek => ({ tab: 'project', project: ref });
    const views: Hit[] = [
      ...BOARD_TABS.map((t) => ({ plek: { tab: t.id }, label: t.label, tag: 'weergave' })),
      ...BEHEER_ONDERDELEN.map((o) => ({
        plek: { tab: 'beheer' as const, onderdeel: o.id },
        label: `Beheer · ${o.label}`,
        tag: 'weergave',
      })),
    ];
    // The same rows the overview shows, running and waiting alike, opened the
    // same way: by number and instance.
    const rows = liveProjecten(live, completed, null);
    const liveRows: Hit[] = rows.map((p) => ({
      plek: project(p.ref),
      label: `${p.ref.nr} · ${p.naam}`,
      tag: 'live',
    }));
    const taskRows: Hit[] = (tasks ?? []).flatMap((t) => {
      const p = rows.find((r) => r.runs.some((run) => run.instanceId === t.processInstanceId));
      return p
        ? [
            {
              plek: project(p.ref),
              label: t.name,
              tag: `taak · ${p.ref.nr}`,
            },
          ]
        : [];
    });
    const mockRows: Hit[] = getMockPortfolio().map((p) => ({
      plek: project({ nr: p.nr }),
      label: `${p.nr} · ${p.naam}`,
      tag: 'voorbeeld',
    }));
    return [...views, ...liveRows, ...taskRows, ...mockRows];
  }, [live, completed, tasks]);

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return items;
    return items.filter((it) => it.label.toLowerCase().includes(s) || it.tag.includes(s));
  }, [items, q]);

  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    if (hi >= hits.length) setHi(0);
  }, [hits.length, hi]);
  const choose = (h: Hit) => {
    onGa(h.plek);
    onClose();
  };

  return (
    <div
      className="cwd-v2-palette-overlay ib-palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cwd-v2-palette"
        role="dialog"
        aria-label="Zoeken"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHi((h) => Math.min(h + 1, hits.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (hits[hi]) choose(hits[hi]);
          }
        }}
      >
        <input
          ref={ref}
          value={q}
          aria-label="Zoek project of taak"
          placeholder="Zoek project of taak"
          onChange={(e) => setQ(e.target.value)}
        />
        {hits.length === 0 ? (
          <div className="pal-empty">Niets gevonden voor "{q}"</div>
        ) : (
          <ul>
            {hits.slice(0, 40).map((h, i) => (
              <li
                key={i}
                className={i === hi ? 'active' : ''}
                onMouseEnter={() => setHi(i)}
                onClick={() => choose(h)}
              >
                <span className="label">{h.label}</span>
                <span className="mode">{h.tag}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="pal-hint">
          <span>↑↓ navigeren</span>
          <span>↵ openen</span>
          <span>Esc sluiten</span>
        </div>
      </div>
    </div>
  );
}
