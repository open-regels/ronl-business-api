import type { BordPersoon, Persoon } from '@ronl/shared';

/** One place in a project team: the people the board knows with that role. */
export default function PersoonKeuze({
  label,
  rol,
  personen,
  waarde,
  onKies,
  verborgenLabel = false,
}: {
  label: string;
  rol: string;
  personen: readonly BordPersoon[];
  waarde: Persoon | null;
  onKies: (p: Persoon | null) => void;
  verborgenLabel?: boolean;
}) {
  const keuzes: Persoon[] = personen.filter((p) => p.rollen.includes(rol));
  // Who has the place now keeps it, also without the role or when not seen lately.
  if (waarde && !keuzes.some((p) => p.id === waarde.id)) keuzes.unshift(waarde);
  return (
    <label className="ib-field">
      <span className={verborgenLabel ? 'ib-sr' : undefined}>{label}</span>
      <select
        value={waarde?.id ?? ''}
        onChange={(e) => {
          const p = keuzes.find((k) => k.id === e.target.value);
          onKies(p ? { id: p.id, naam: p.naam } : null);
        }}
      >
        <option value="">Nog niet ingevuld</option>
        {keuzes.map((p) => (
          <option key={p.id} value={p.id}>
            {p.naam}
          </option>
        ))}
      </select>
    </label>
  );
}
