import ArrowRight from './ArrowRight';
import BoardPreview from './BoardPreview';

/**
 * The CRM on the landing page. Not a board of this app but an application at an
 * address of its own that sends the user to the same Keycloak, so the card is a
 * plain link. The CRM passes login_hint on, which fills in the user name as the
 * boards do.
 */
const TEST_USER = 'test-caseworker-flevoland';

export default function CrmCard({ url }: { url: string }) {
  return (
    <article className="card">
      <BoardPreview kind="crm" />
      <div className="body">
        <p className="role">Relatiebeheer</p>
        <h3>CRM</h3>
        <p className="desc">
          Overzicht van partners, leveranciers en stakeholders: contacten, afspraken en opvolging op
          één plek.
        </p>
        <div className="meta">
          <span className="avail">
            <span className="led" />
            Beschikbaar
          </span>
          <a className="open-link" href={`${url}/?login_hint=${TEST_USER}`} aria-label="CRM openen">
            Openen
            <ArrowRight />
          </a>
        </div>
      </div>
    </article>
  );
}
