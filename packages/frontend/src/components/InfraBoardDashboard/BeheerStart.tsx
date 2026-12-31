import { BEHEER_ONDERDELEN } from '../../pages/infra-board/board.config';

/** Beheer's start page: every section, with what it is for. */
export default function BeheerStart({ onOpen }: { onOpen: (id: string) => void }) {
  return (
    <section className="ib-panel" aria-labelledby="ib-beheer-h">
      <h2 id="ib-beheer-h">Beheer</h2>
      <ul className="ib-more">
        {BEHEER_ONDERDELEN.map((o) => (
          <li key={o.id}>
            <button type="button" className="ib-link" onClick={() => onOpen(o.id)}>
              {o.label}
            </button>
            <small>{o.uitleg}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
