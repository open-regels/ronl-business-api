import { useEffect, useRef, useState } from 'react';
import {
  canManageTasks,
  inTeam,
  isTaskOwner,
  managesAll,
  type BoardUser,
  type BordPersoon,
  type RipOpenTask,
  type Task,
} from '@ronl/shared';
import { rolTekst } from '../../pages/infra-board/board.config';
import { teamIds, type BordProject } from '../../pages/infra-board/bord-project';
import { shortCode } from '../../pages/infra-board/phases';
import { opEenRegel } from '../../pages/infra-board/taken';
import { businessApi } from '../../services/api';
import { useOverzettenNaar } from '../../services/infra.api';
import TaskWorkPanel from './TaskWorkPanel';

type Bewerking = 'overzetten' | 'afhandelen';
const BEWERKINGEN: Record<Bewerking, { label: string; uitleg: string }> = {
  overzetten: {
    label: 'Overzetten op andere naam',
    uitleg: 'De nieuwe actiehouder ziet de taak onder Mijn taken. De deadline blijft gelijk.',
  },
  afhandelen: {
    label: 'Afhandelen',
    uitleg:
      'Je opent het taakformulier en rondt de taak af. Verplichte documenten blijven verplicht.',
  },
};
const MISLUKT = 'De taak is niet overgezet. Probeer het later opnieuw.';
const IN_HET_NEDERLANDS = new Set(['ACTIEHOUDER_ONGELDIG', 'NOT_CANDIDATE']);

const rechten = (ik: BoardUser, live: readonly BordProject[]): string => {
  if (managesAll(ik)) return 'Je beheert de taken in alle projecten.';
  if (live.some((p) => canManageTasks(ik, teamIds(p.team))))
    return 'Je beheert de taken in je eigen projecten.';
  return live.some((p) => inTeam(ik, teamIds(p.team)))
    ? 'Je staat in een projectteam, maar je account heeft de rol die daarbij hoort niet. Je kunt alleen je eigen taken afhandelen.'
    : 'Je kunt je eigen taken afhandelen. Overzetten doen de projectleider, de projectondersteuner, de manager projectbeheersing of een beheerder.';
};

/** Beheer, 2: puts a task on another name, or finishes it. */
export default function TakenBeheren({
  ik,
  live,
  taken,
  mislukt,
  personen,
  gekozen,
  onGewijzigd,
}: {
  ik: BoardUser;
  live: readonly BordProject[];
  /** Every open task of every project; null while they are not known. */
  taken: readonly RipOpenTask[] | null;
  mislukt: boolean;
  personen: readonly BordPersoon[];
  /** Opened from a task: that one is chosen. */
  gekozen?: string;
  onGewijzigd: () => void;
}) {
  const [bewerking, setBewerking] = useState<Bewerking>('overzetten');
  const [taakId, setTaakId] = useState(gekozen ?? '');
  const [persoon, setPersoon] = useState('');
  const [reden, setReden] = useState('');
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ fout: boolean; tekst: string } | null>(null);
  const [open, setOpen] = useState<Task | null>(null);
  const kop = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open) kop.current?.focus();
  }, [open]);

  const lijst = (taken ?? []).flatMap((t) => {
    const project = live.find((p) => p.runs.some((r) => r.instanceId === t.processInstanceId));
    if (!project) return [];
    const beheert = canManageTasks(ik, teamIds(project.team));
    const eigen = isTaskOwner(ik, { ...t, candidateGroups: [] });
    if (!beheert && !(bewerking === 'afhandelen' && eigen)) return [];
    const { code } = project.runs.find((r) => r.instanceId === t.processInstanceId)!;
    const naam = opEenRegel(t.name);
    return [{ ...t, naam, eigen, label: `${project.ref.nr} · ${shortCode(code)} · ${naam}` }];
  });
  lijst.sort((a, b) => a.label.localeCompare(b.label, 'nl'));
  const taak = lijst.find((t) => t.id === taakId);
  const overzetten = bewerking === 'overzetten';
  const naar = useOverzettenNaar(overzetten && taak ? taak.id : null);
  const keuzes = (naar.data ?? []).filter((p) => p.id !== taak?.assignee);

  const kies = (id: string) => {
    setTaakId(id);
    setPersoon('');
    setMelding(null);
    setOpen(null);
  };
  const klaar = (tekst: string) => {
    kies('');
    setReden('');
    setMelding({ fout: false, tekst });
    onGewijzigd();
  };

  const voerUit = async () => {
    if (!taak) return;
    setBezig(true);
    setMelding(null);
    if (overzetten) {
      const res = await businessApi.task.zetOver(taak.id, persoon, reden.trim()).catch(() => null);
      if (res?.success) {
        klaar(`“${taak.naam}” staat nu op naam van ${keuzes.find((p) => p.id === persoon)!.naam}.`);
      } else {
        const bekend = IN_HET_NEDERLANDS.has(res?.error?.code ?? '') && res?.error?.message;
        setMelding({ fout: true, tekst: bekend || MISLUKT });
      }
    } else {
      const res = await businessApi.task.get(taak.id).catch(() => null);
      if (res?.success && res.data) setOpen(res.data);
      else
        setMelding({
          fout: true,
          tekst: 'De taak kon niet worden geopend. Misschien is die al afgerond.',
        });
    }
    setBezig(false);
  };

  return (
    <>
      <section className="ib-panel">
        <h2>2. Taken beheren</h2>
        <p className="ib-hint">{rechten(ik, live)}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void voerUit();
          }}
        >
          <label className="ib-field">
            <span>Bewerking</span>
            <select
              value={bewerking}
              onChange={(e) => {
                setBewerking(e.target.value as Bewerking);
                setMelding(null);
                setOpen(null);
              }}
            >
              {Object.entries(BEWERKINGEN).map(([k, { label }]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p className="ib-hint">{BEWERKINGEN[bewerking].uitleg}</p>
          <label className="ib-field">
            <span>Openstaande taak</span>
            <select required value={taak?.id ?? ''} onChange={(e) => kies(e.target.value)}>
              <option value="">
                {mislukt
                  ? 'De taken konden niet worden opgehaald'
                  : !taken
                    ? 'Taken laden…'
                    : lijst.length
                      ? 'Kies een taak'
                      : 'Geen taken die je hiervoor mag kiezen'}
              </option>
              {lijst.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          {taken && taakId && !taak && (
            <p className="ib-hint">
              De taak waar je vandaan komt, is al afgerond of mag je hiervoor niet kiezen.
            </p>
          )}
          {overzetten && (
            <>
              <label className="ib-field">
                <span>Nieuwe actiehouder</span>
                <select
                  required
                  value={persoon}
                  disabled={!taak}
                  onChange={(e) => setPersoon(e.target.value)}
                >
                  <option value="">Kies een persoon</option>
                  {keuzes.map((p) => {
                    const rollen = personen.find((x) => x.id === p.id)?.rollen;
                    return (
                      <option key={p.id} value={p.id}>
                        {p.naam}
                        {rollen && `, ${rolTekst(rollen).toLowerCase()}`}
                      </option>
                    );
                  })}
                </select>
              </label>
              {taak && naar.error && (
                <p className="ib-err" role="alert">
                  De namen konden niet worden opgehaald. Probeer het later opnieuw.
                </p>
              )}
              {taak && naar.data && (
                <p className="ib-hint">
                  {keuzes.length
                    ? 'Je ziet mensen met een rol voor deze taak die het Infra-board al eens hebben geopend.'
                    : 'Er is nog niemand anders met een rol voor deze taak die het Infra-board heeft geopend.'}
                </p>
              )}
              <label className="ib-field">
                <span>Reden</span>
                <input
                  required
                  minLength={4}
                  maxLength={500}
                  value={reden}
                  onChange={(e) => setReden(e.target.value)}
                />
              </label>
            </>
          )}
          <button
            type="submit"
            className="ib-btn"
            disabled={bezig || !taak || (overzetten && (!persoon || reden.trim().length < 4))}
          >
            {BEWERKINGEN[bewerking].label}
          </button>
        </form>
        {melding && (
          <p className={melding.fout ? 'ib-err' : 'ib-ok'} role={melding.fout ? 'alert' : 'status'}>
            {melding.tekst}
          </p>
        )}
      </section>
      {open && taak && (
        <section className="ib-panel wide">
          <div className="ib-panel-head">
            <h2 ref={kop} tabIndex={-1}>
              Taak afhandelen: {taak.label}
            </h2>
            <button type="button" className="ib-btn quiet" onClick={() => setOpen(null)}>
              Sluiten
            </button>
          </div>
          <div className="ib-detail">
            <div>
              <TaskWorkPanel
                key={open.id}
                task={open}
                zonderClaim={!taak.eigen}
                onDone={() => klaar(`“${taak.naam}” is afgehandeld.`)}
                onClaimed={onGewijzigd}
              />
            </div>
          </div>
        </section>
      )}
    </>
  );
}
