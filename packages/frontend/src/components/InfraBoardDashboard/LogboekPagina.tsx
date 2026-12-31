import { useCallback, useEffect, useState } from 'react';
import type { KeycloakUser, LogRegel } from '@ronl/shared';
import { businessApi } from '../../services/api';
import { usePlanning } from '../../services/infra.api';
import Logboek from './Logboek';
import { namenVan } from './useBordProjecten';

/** What the server sends at a time. */
const PER_KEER = 100;

/** Beheer → Logboek: every change on the board, newest first. */
export default function LogboekPagina({ user }: { user: KeycloakUser | null }) {
  const planning = usePlanning();
  const [regels, setRegels] = useState<LogRegel[]>([]);
  const [stand, setStand] = useState<'laden' | 'meer' | 'alles' | 'fout'>('laden');

  const haal = useCallback((voor?: number) => {
    setStand('laden');
    return businessApi.rip
      .logboek(undefined, voor)
      .then(({ success, data }) => {
        if (!success || !data) return setStand('fout');
        setRegels((r) => (voor === undefined ? data : [...r, ...data]));
        setStand(data.length < PER_KEER ? 'alles' : 'meer');
      })
      .catch(() => setStand('fout'));
  }, []);
  useEffect(() => {
    void haal();
  }, [haal]);

  return (
    <section className="ib-panel">
      <h2>Logboek</h2>
      <p>
        Alle wijzigingen in taken, deadlines, projecten en de standaardplanning. Regels kunnen niet
        worden aangepast of verwijderd.
      </p>
      {(regels.length > 0 || stand === 'alles') && (
        <Logboek regels={regels} namen={namenVan(planning.data, user)} metProject />
      )}
      {stand === 'laden' && <p className="ib-empty">Wijzigingen laden…</p>}
      {stand === 'fout' && (
        <p className="ib-err" role="alert">
          De wijzigingen konden niet worden opgehaald. Probeer het later opnieuw.
        </p>
      )}
      {stand === 'meer' && (
        <button
          type="button"
          className="ib-btn quiet ib-meer"
          onClick={() => void haal(regels.at(-1)!.id)}
        >
          Oudere wijzigingen laden
        </button>
      )}
    </section>
  );
}
