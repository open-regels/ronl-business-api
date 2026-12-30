/**
 * The sign-in of the CRM: straight to Keycloak and back, in the same window. It
 * replaces EspoCRM's own page, with its button and popup window.
 *
 *   <CRM_URL>/                    Keycloak's sign-in page
 *   <CRM_URL>/?login_hint=<user>  the same, with the user name filled in
 *   <CRM_URL>/?local              EspoCRM's own page, for the account crmadmin
 *
 * Keycloak returns to oauth-callback.php (EntryPoints/OauthCallback.php), which
 * sends the browser here with the code. The base view exchanges the code for a
 * session (proceed); its hooks for a failure are overridden below.
 */
define('iou:views/login', ['views/login'], (LoginView) => {
  const STORE = 'iou-sign-in';
  const REFUSED = 'iou-refused';

  const random = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');

  return class extends LoginView {
    setup() {
      super.setup();

      this.isStandard =
        !!this.anotherUser || new URLSearchParams(window.location.search).has('local');

      if (!this.isStandard) {
        this.template = 'iou:login';
      }
    }

    data() {
      return { ...super.data(), homeUrl: this.getConfig().get('iouCrmHomeUrl') };
    }

    afterRender() {
      super.afterRender();

      if (this.isStandard) {
        return;
      }

      if (window.sessionStorage.getItem(REFUSED)) {
        window.sessionStorage.removeItem(REFUSED);
        this.show('refused');

        return;
      }

      const query = new URLSearchParams(window.location.search);

      if (query.has('state')) {
        this.finish(query);

        return;
      }

      this.start(query.get('login_hint'));
    }

    /** Go to Keycloak. */
    start(loginHint) {
      Espo.Ajax.getRequest('Oidc/authorizationData')
        .then((data) => {
          const attempt = {
            state: 'iou-' + random(),
            nonce: random(),
            hash: window.location.hash,
          };

          window.sessionStorage.setItem(STORE, JSON.stringify(attempt));

          // The endpoint may have a query of its own (CRM_IDP_HINT).
          const url = new URL(data.endpoint);
          const set = (name, value) => value && url.searchParams.set(name, value);

          set('client_id', data.clientId);
          set('redirect_uri', data.redirectUri);
          set('response_type', 'code');
          set('scope', data.scopes.join(' '));
          set('state', attempt.state);
          set('nonce', attempt.nonce);
          set('code_challenge', data.codeChallenge);
          set('code_challenge_method', data.codeChallengeMethod);
          set('claims', data.claims);

          if (!url.searchParams.has('kc_idp_hint')) {
            set('login_hint', loginHint);
          }

          this.leave(url.toString());
        })
        .catch(() => this.show('failed'));
    }

    /**
     * Only once the page has loaded: before that, the browser leaves this page out of
     * its history, and "Terug naar inlogkeuze" in Keycloak goes back two pages.
     */
    leave(url) {
      const go = () => setTimeout(() => window.location.assign(url), 0);

      if (document.readyState === 'complete') {
        go();
      } else {
        window.addEventListener('load', go, { once: true });
      }
    }

    /** Back from Keycloak. */
    finish(query) {
      const attempt = JSON.parse(window.sessionStorage.getItem(STORE) || '{}');
      window.sessionStorage.removeItem(STORE);

      // The code leaves the address, and the page the user asked for comes back.
      // Not the sign-out: that would end the new session at once.
      const hash = /^#(login|logout)/i.test(attempt.hash || '') ? '' : attempt.hash || '';
      window.history.replaceState(null, '', window.location.pathname + hash);

      if (!query.get('code') || query.get('state') !== attempt.state) {
        this.show('failed');

        return;
      }

      const credentials = window.btoa('**oidc:' + query.get('code'));

      this.proceed({
        Authorization: 'Basic ' + credentials,
        'Espo-Authorization': credentials,
        'X-Oidc-Authorization-Nonce': attempt.nonce,
      });
    }

    /** Shows one part of the page: busy, failed or refused. */
    show(state) {
      Espo.Ui.notify(false);

      this.element.querySelectorAll('[data-state]').forEach((part) => {
        part.classList.toggle('hidden', part.dataset.state !== state);
      });
    }

    /** The base view calls this first after any failure. */
    undisableForm() {
      if (this.isStandard) {
        super.undisableForm();

        return;
      }

      this.show('failed');
    }

    /**
     * Keycloak said yes and the CRM no: the user has no CRM role. The session in
     * Keycloak ends at once (EntryPoints/IouSignOut.php), or the other apps would let
     * this user in. Keycloak then returns here, and the page says why.
     */
    onWrongCredentials() {
      if (this.isStandard) {
        super.onWrongCredentials();

        return;
      }

      this.show('busy');
      window.sessionStorage.setItem(REFUSED, '1');
      this.leave('./?entryPoint=iouSignOut');
    }

    onError() {
      if (this.isStandard) {
        super.onError();
      }
    }
  };
});
