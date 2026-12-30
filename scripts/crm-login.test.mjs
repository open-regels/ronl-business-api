/**
 * The CRM's sign-in in the browser (crm/client/iou/src/views/login.js),
 * with a stand-in for EspoCRM's own login view and for the browser. It proves where
 * the user is sent and what becomes of the answer; not that EspoCRM loads the view,
 * which scripts/smoke-crm.sh checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(
  new URL('../crm/client/iou/src/views/login.js', import.meta.url),
  'utf8'
);

const DATA = {
  endpoint: 'https://kc.example.org/auth',
  clientId: 'crm',
  redirectUri: 'https://crm.example.org/oauth-callback.php',
  scopes: ['openid'],
  codeChallenge: 'challenge',
  codeChallengeMethod: 'S256',
  prompt: 'select_account',
};

/** Opens the login view at `address`; returns everything it did. */
async function open(address, { data = DATA, stored = {}, onProceed = () => {} } = {}) {
  const url = new URL(address, 'https://crm.example.org');
  const did = {
    left: null,
    proceeded: null,
    shown: null,
    replaced: null,
    stored,
  };

  class Base {
    template = 'login';
    options = {};
    setup() {
      this.anotherUser = null;
    }
    data() {
      return {};
    }
    afterRender() {}
    undisableForm() {}
    onWrongCredentials() {}
    onError() {}
    getConfig() {
      return { get: () => 'https://home.example.org' };
    }
    proceed(headers) {
      did.proceeded = headers;
      onProceed(this);
    }
  }

  const parts = ['busy', 'refused', 'failed'].map((state) => ({
    dataset: { state },
    classList: { toggle: (_, hidden) => !hidden && (did.shown = state) },
  }));
  const window = {
    location: {
      search: url.search,
      hash: url.hash,
      pathname: url.pathname,
      assign: (to) => (did.left = new URL(to, url)),
    },
    history: { replaceState: (_, __, to) => (did.replaced = to) },
    sessionStorage: {
      getItem: (key) => stored[key] ?? null,
      setItem: (key, value) => (stored[key] = value),
      removeItem: (key) => delete stored[key],
    },
    btoa,
  };
  const Espo = {
    Ui: { notify() {} },
    Ajax: {
      getRequest: () => (data ? Promise.resolve(data) : Promise.reject(new Error())),
    },
  };

  let View;
  vm.runInNewContext(source, {
    window,
    Espo,
    crypto: webcrypto,
    document: { readyState: 'complete' },
    URL,
    URLSearchParams,
    // At once: a clock would make the outcome depend on how busy the machine is.
    setTimeout: (run) => run(),
    define: (_, __, factory) => (View = factory(Base)),
  });

  const view = new View();
  view.element = { querySelectorAll: () => parts };
  view.setup();
  view.afterRender();
  // Every promise above is settled before the event loop's next turn.
  await new Promise((resolve) => setImmediate(resolve));

  return { ...did, template: view.template };
}

let count = 0;
async function check(name, test) {
  await test();
  count += 1;
  console.log(`PASS ${name}`);
}

await check('goes to Keycloak in the same window, with the user filled in', async () => {
  const { left, stored, template } = await open('/?login_hint=someone');
  const query = left.searchParams;
  const attempt = JSON.parse(stored['iou-sign-in']);

  assert.equal(template, 'iou:login');
  assert.equal(left.origin + left.pathname, DATA.endpoint);
  assert.equal(query.get('login_hint'), 'someone');
  assert.equal(query.get('redirect_uri'), DATA.redirectUri);
  assert.equal(query.get('code_challenge'), 'challenge');
  assert.equal(query.get('state'), attempt.state);
  assert.match(attempt.state, /^iou-[0-9a-f]{32}$/);
  assert.equal(query.get('nonce'), attempt.nonce);
});

await check('an identity provider in the endpoint stays, and gets no user name', async () => {
  const endpoint = DATA.endpoint + '?client_id=crm&kc_idp_hint=entra&_=';
  const { left } = await open('/?login_hint=someone', {
    data: { ...DATA, endpoint },
  });

  assert.equal(left.searchParams.get('kc_idp_hint'), 'entra');
  assert.deepEqual(left.searchParams.getAll('client_id'), ['crm']);
  assert.equal(left.searchParams.has('login_hint'), false);
});

const attempt = (hash = '') => ({
  'iou-sign-in': JSON.stringify({ state: 'iou-1', nonce: 'n', hash }),
});

await check('exchanges the code, and returns to the page asked for', async () => {
  const { proceeded, replaced, stored, left } = await open('/?code=c&state=iou-1', {
    stored: attempt('#Account/view/1'),
  });

  assert.equal(atob(proceeded['Espo-Authorization']), '**oidc:c');
  assert.equal(proceeded['X-Oidc-Authorization-Nonce'], 'n');
  assert.equal(replaced, '/#Account/view/1');
  assert.deepEqual(stored, {});
  assert.equal(left, null);
});

await check('does not return to the sign-out', async () => {
  const { replaced } = await open('/?code=c&state=iou-1', {
    stored: attempt('#Logout'),
  });

  assert.equal(replaced, '/');
});

await check('refuses an answer it did not ask for, and an error', async () => {
  for (const [address, stored] of [
    ['/?code=c&state=iou-2', attempt()],
    ['/?code=c&state=iou-1', {}],
    ['/?error=access_denied&state=iou-1', attempt()],
  ]) {
    const { proceeded, shown, left } = await open(address, { stored });

    assert.equal(proceeded, null);
    assert.equal(shown, 'failed');
    assert.equal(left, null);
  }
});

await check('tells a user without a role apart from a failure, and never loops', async () => {
  const address = '/?code=c&state=iou-1';
  const refused = await open(address, {
    stored: attempt(),
    onProceed: (view) => (view.undisableForm(), view.onWrongCredentials()),
  });
  const failed = await open(address, {
    stored: attempt(),
    onProceed: (view) => (view.undisableForm(), view.onError()),
  });
  const down = await open('/', { data: null });

  // Signed out of Keycloak first; back from there, the page says why, once.
  assert.equal(refused.left.search, '?entryPoint=iouSignOut');
  const told = await open('/', { stored: refused.stored });
  assert.equal(told.shown, 'refused');
  assert.equal(told.left, null);
  assert.deepEqual(told.stored, {});

  assert.equal(failed.shown, 'failed');
  assert.equal(down.shown, 'failed');
  assert.deepEqual([failed.left, down.left], [null, null]);
});

await check('?local keeps the page of EspoCRM itself', async () => {
  const { template, left } = await open('/?local');

  assert.equal(template, 'login');
  assert.equal(left, null);
});

console.log(`crm-login: ${count} PASS`);
