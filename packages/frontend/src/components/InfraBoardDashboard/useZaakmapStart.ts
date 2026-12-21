import { useEffect, useState } from 'react';
import type { ZaakmapKeuze, ZaakmapProject, ZaakmapSjabloonHuidig } from '@ronl/shared';
import { businessApi } from '../../services/api';
import { naarStructuur, type Concept } from '../../pages/infra-board/zaakmap-model';

const VASTLEGFOUT =
  'De zaakmap kon niet worden vastgelegd, dus R2.1 is niet gestart. Probeer het opnieuw of kies een andere zaakmap.';

/** What the start does next: go on, with the choice that counts, or stop and say why. */
export type Vastgelegd = { keuze?: ZaakmapKeuze } | { fout: string };

/**
 * The case folder choice of a project that is about to start R2.1. Kept here
 * until the start; `legVast` records it before the process begins.
 */
export function useZaakmapStart(aan: boolean) {
  const [sjabloon, setSjabloon] = useState<ZaakmapSjabloonHuidig | null>(null);
  const [laadfout, setLaadfout] = useState(false);
  const [soort, setSoort] = useState<'nieuw' | 'bestaand'>('nieuw');
  const [eigen, setEigen] = useState<Concept | null>(null);
  const [bestaandNr, setBestaandNr] = useState('');
  const [vast, setVast] = useState<ZaakmapProject | null>(null);

  useEffect(() => {
    if (!aan) return;
    let actief = true;
    businessApi.rip
      .zaakmapSjabloon()
      .then((res) => {
        if (!actief) return;
        if (res.success && res.data) setSjabloon(res.data);
        else setLaadfout(true);
      })
      .catch(() => actief && setLaadfout(true));
    return () => {
      actief = false;
    };
  }, [aan]);

  /** The project's folder, when it turned out to have one already. */
  const bestaandeVan = (nummer: string) => (vast?.projectNummer === nummer ? vast : null);

  async function legVast(nummer: string): Promise<Vastgelegd> {
    // Without a template there is nothing to choose; R2.1 starts as it always did.
    if (!sjabloon) return {};
    const al = bestaandeVan(nummer);
    if (al) return { keuze: al.keuze };

    const keuze: ZaakmapKeuze =
      soort === 'bestaand' ? 'bestaand' : eigen ? 'aangepast' : 'sjabloon';
    try {
      const res = await businessApi.rip.kiesZaakmap(nummer, {
        keuze,
        ...(keuze === 'aangepast' && eigen ? { structuur: naarStructuur(eigen) } : {}),
        ...(keuze === 'bestaand' ? { bestaandId: bestaandNr } : {}),
      });
      if (res.success) return { keuze };
      if (res.error?.code === 'ZAAKMAP_VASTGELEGD') {
        const huidig = await businessApi.rip.zaakmapProject(nummer);
        if (!huidig.success || !huidig.data) return { fout: VASTLEGFOUT };
        setVast(huidig.data);
        // The default asks for nothing in particular, so the folder it has will
        // do. Any other choice would be dropped, so that is said first.
        if (keuze === 'sjabloon') return { keuze: huidig.data.keuze };
        return {
          fout: `Project ${nummer} heeft al een zaakmap, dus je keuze kan niet meer worden gebruikt. Start opnieuw om met die zaakmap door te gaan.`,
        };
      }
      const uitleg = res.item !== undefined || res.error?.code === 'ZAAKMAP_BESTAAND_ONBEKEND';
      return { fout: (uitleg && res.error?.message) || VASTLEGFOUT };
    } catch {
      return { fout: VASTLEGFOUT };
    }
  }

  return {
    sjabloon,
    laadfout,
    soort,
    setSoort,
    eigen,
    setEigen,
    bestaandNr,
    setBestaandNr,
    bestaandeVan,
    legVast,
    /** Not before the template is there (or known to fail), and an existing folder needs its number. */
    klaar: laadfout || (sjabloon !== null && (soort === 'nieuw' || bestaandNr !== '')),
  };
}

export type ZaakmapStart = ReturnType<typeof useZaakmapStart>;
