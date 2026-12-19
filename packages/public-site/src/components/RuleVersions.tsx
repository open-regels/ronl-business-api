// The published versions of a service's rules (#570). The marks are text in a
// StatusTag-style label, so neither rests on colour alone.
import type { Translations } from '../i18n';
import type { CatalogVersion } from '../lib/api';

function ExampleMark({ t }: { t: Translations }) {
  return <span className="pub-status s-example">{t.versionExample}</span>;
}

/** Number and date of the current version; nothing when there is none. */
export function CurrentVersion({ t, versies }: { t: Translations; versies?: CatalogVersion[] }) {
  const current = versies?.find((v) => v.huidig);
  if (!current) return null;
  return (
    <div className="pub-meta" style={{ marginBottom: 12 }}>
      <span>{`${t.version} ${current.nummer}`}</span>
      {current.datum && (
        <>
          <span className="pub-sep">·</span>
          <span>{current.datum}</span>
        </>
      )}
      {current.voorbeeld && <ExampleMark t={t} />}
    </div>
  );
}

export function VersionsTable({ t, versies }: { t: Translations; versies: CatalogVersion[] }) {
  return (
    <>
      <h2>
        {t.versions} ({versies.length})
      </h2>
      <table className="pub-kv">
        <thead>
          <tr>
            <th scope="col">{t.version}</th>
            <th scope="col" style={{ width: '7rem' }}>
              {t.versionDate}
            </th>
            <th scope="col" style={{ width: 'auto' }}>
              {t.versionNotes}
            </th>
          </tr>
        </thead>
        <tbody>
          {versies.map((v) => (
            <tr key={v.nummer}>
              <th scope="row">
                {v.nummer}
                {v.huidig && (
                  <>
                    {' '}
                    <span className="pub-status s-other">{t.versionCurrent}</span>
                  </>
                )}
                {v.voorbeeld && (
                  <>
                    {' '}
                    <ExampleMark t={t} />
                  </>
                )}
              </th>
              <td>{v.datum ?? '—'}</td>
              {/* The editor publishes the notes in Dutch only. */}
              <td style={{ fontFamily: 'var(--pub-font)' }} lang={v.toelichting ? 'nl' : undefined}>
                {v.toelichting ?? '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
