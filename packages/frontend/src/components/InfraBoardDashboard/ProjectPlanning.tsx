import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { datum, MAANDEN } from '../../pages/infra-board/datum';
import { gereed, type OverzichtRij } from '../../pages/infra-board/overzicht';
import { shortCode } from '../../pages/infra-board/phases';
import { axisPosition, monthAxis } from '../../pages/infra-board/planning';
import { ripPhaseByCode } from '../../pages/infra-board/rip-phases.catalog';
import { Badge, Chips } from './bord-ui';

type Periode = '12' | '24' | '60';

/** One bar per project along the months, opened at today. */
export default function ProjectPlanning({
  rijen,
  alle,
  vandaag,
  onOpen,
}: {
  rijen: readonly OverzichtRij[];
  /** Every project: the axis covers them all, so it stays put when the filters change. */
  alle: readonly OverzichtRij[];
  vandaag: Date;
  onOpen: (r: OverzichtRij, fase?: string) => void;
}) {
  const [periode, setPeriode] = useState<Periode>('24');
  const [breedte, setBreedte] = useState(900);
  const box = useRef<HTMLDivElement>(null);
  const naamBreedte = breedte < 640 ? 150 : 268;
  const as = monthAxis([
    ...alle.map((r) => r.schema),
    [{ code: '', state: 'planned', from: vandaag, to: vandaag }],
  ]);
  const maand = Math.max(18, (breedte - naamBreedte) / Number(periode));
  const x = (d: Date) => axisPosition(d, as) * maand;
  const nu = x(vandaag);
  const jaren = [...new Set(as.map((m) => m.year))].map((jaar) => ({
    jaar,
    n: as.filter((m) => m.year === jaar).length,
  }));

  useEffect(() => {
    const meet = () => box.current && setBreedte(box.current.clientWidth || 900);
    meet();
    window.addEventListener('resize', meet);
    return () => window.removeEventListener('resize', meet);
  }, []);
  const naarVandaag = () => {
    if (box.current) box.current.scrollLeft = Math.max(0, nu - (breedte - naamBreedte) * 0.35);
  };
  // Only when the scale changes: a reload must not scroll back under someone's hands.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(naarVandaag, [maand]);
  const schuif = (kant: 1 | -1) => {
    if (box.current) box.current.scrollLeft += kant * (breedte - naamBreedte) * 0.5;
  };

  return (
    <>
      <div className="ib-planbar">
        <Chips
          label="Periode"
          value={periode}
          onChange={setPeriode}
          options={[
            ['12', '12 maanden'],
            ['24', '24 maanden'],
            ['60', '5 jaar'],
          ]}
        />
        <div className="ib-tools">
          <button
            type="button"
            className="ib-btn quiet"
            aria-label="Eerder"
            onClick={() => schuif(-1)}
          >
            ‹
          </button>
          <button type="button" className="ib-btn quiet" onClick={naarVandaag}>
            Vandaag
          </button>
          <button
            type="button"
            className="ib-btn quiet"
            aria-label="Later"
            onClick={() => schuif(1)}
          >
            ›
          </button>
        </div>
        <ul className="ib-planlegend" aria-label="Legenda">
          <li>
            <i className="done" />
            Afgerond
          </li>
          <li>
            <i className="current" />
            Huidige deelfase
          </li>
          <li>
            <i className="over" />
            Uitloop, te laat
          </li>
          <li>
            <i className="planned" />
            Verwacht
          </li>
        </ul>
      </div>
      <div
        className="ib-plan"
        ref={box}
        tabIndex={0}
        role="region"
        aria-label="Planning per project, met maanden op de horizontale as"
      >
        <div
          className="ib-plan-in"
          style={
            {
              width: naamBreedte + as.length * maand,
              '--name': `${naamBreedte}px`,
              '--mw': `${maand}px`,
            } as CSSProperties
          }
        >
          <div className="ib-plan-head">
            <div className="nm">Project</div>
            <div className="ax">
              <div className="yrs">
                {jaren.map(({ jaar, n }) => (
                  <span key={jaar} style={{ width: n * maand }}>
                    <b>{jaar}</b>
                  </span>
                ))}
              </div>
              <div className="mns">
                {as.map((m) => (
                  <span
                    key={m.key}
                    className={m.month === 0 ? 'jan' : undefined}
                    style={{ width: maand }}
                  >
                    {maand < 30 ? MAANDEN[m.month][0] : MAANDEN[m.month]}
                  </span>
                ))}
              </div>
              <span className="today" style={{ left: nu }}>
                vandaag
              </span>
            </div>
          </div>
          {rijen.map((r) => {
            const { ref, naam, pos } = r.project;
            const huidig = r.schema.find((s) => s.state === 'current');
            const eind = gereed(r);
            return (
              <div className="ib-plan-row" key={r.sleutel}>
                <div className="nm">
                  <button type="button" className="ib-link" onClick={() => onOpen(r)}>
                    <span className="ib-num">{ref.nr}</span> {naam}
                  </button>
                  <span className="st">
                    {r.status && <Badge status={r.status} />}
                    {r.voorbeeld && <small>voorbeeld</small>}
                  </span>
                </div>
                <div className="tr">
                  <span className="todayline" style={{ left: nu }} />
                  {eind ? (
                    <span className="ib-sr">
                      {huidig && `Nu in ${huidig.code} ${ripPhaseByCode(huidig.code)!.name}, `}
                      gestart {datum(r.schema[0].from)},{' '}
                      {pos.state === 'afgerond' ? 'afgerond' : 'verwacht gereed'} {datum(eind)}.
                    </span>
                  ) : (
                    <span className="geen" style={{ left: nu }}>
                      Planning niet bekend
                    </span>
                  )}
                  {r.schema.map((s) => {
                    const { name } = ripPhaseByCode(s.code)!;
                    const left = x(s.from);
                    const width = Math.max(3, x(s.to) - left);
                    const over = s.overdueFrom ? Math.min(width, x(s.to) - x(s.overdueFrom)) : 0;
                    const vrij = width - over;
                    return (
                      // For the mouse only: the project's own button and its
                      // phase bar do the same for keyboard and screen reader.
                      <button
                        key={s.code}
                        type="button"
                        tabIndex={-1}
                        aria-hidden="true"
                        className={`seg ${s.state}${s.state === 'current' && r.status ? ` ${r.status}` : ''}`}
                        style={{ left, width }}
                        onClick={() => onOpen(r, s.code)}
                        title={[
                          `${s.code} ${name}`,
                          `${s.state === 'planned' ? 'Verwacht: ' : ''}${datum(s.from)} t/m ${datum(s.to)}`,
                          ...(s.overdueFrom
                            ? [`Had klaar moeten zijn op ${datum(s.overdueFrom)}`]
                            : []),
                        ].join('\n')}
                      >
                        {vrij > 24 && (
                          <span className="lb" style={{ maxWidth: vrij }}>
                            {shortCode(s.code)}
                            {vrij > name.length * 7.4 + 38 && ` ${name}`}
                          </span>
                        )}
                        {over > 0 && <span className="over" style={{ width: over }} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <p className="ib-note">
        Afgeronde deelfasen tonen de werkelijke data. De verwachting rekent met de planning van het
        project, die begint als kopie van de standaardplanning. Bij voorbeeldprojecten zijn alle
        data verzonnen.
      </p>
    </>
  );
}
