import { useEffect, useRef, useState } from 'react';
import type { KeycloakUser } from '@ronl/shared';
import { rolTekst } from '../../pages/infra-board/board.config';

/** The person's name in the header, with the changelog and log out under it. */
export default function GebruikerMenu({
  user,
  onChangelog,
  onLogout,
}: {
  user: KeycloakUser;
  onChangelog: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const knop = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const buiten = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const toets = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      knop.current?.focus();
    };
    document.addEventListener('mousedown', buiten);
    document.addEventListener('focusin', buiten);
    document.addEventListener('keydown', toets);
    return () => {
      document.removeEventListener('mousedown', buiten);
      document.removeEventListener('focusin', buiten);
      document.removeEventListener('keydown', toets);
    };
  }, [open]);

  return (
    <div className="ib-user" ref={box}>
      <button type="button" ref={knop} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <strong>{user.name ?? user.preferred_username ?? 'Medewerker'}</strong>{' '}
        <span>{rolTekst(user.roles ?? [])}</span>
      </button>
      {open && (
        <div className="ib-usermenu">
          {user.loa && <p>LOA {user.loa}</p>}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onChangelog();
            }}
          >
            Changelog
          </button>
          <button type="button" onClick={onLogout}>
            Uitloggen
          </button>
        </div>
      )}
    </div>
  );
}
