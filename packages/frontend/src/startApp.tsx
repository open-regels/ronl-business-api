import ReactDOM from 'react-dom/client';
import { ConfigMissingError, getConfig, notConfiguredMessage } from './config';

/**
 * Starts the werkomgeving in `rootElement`, or, when it is not configured (no
 * /config.js, or a required setting missing), shows one sentence saying so
 * instead: no sign-in, and no app pointed nowhere (#552).
 *
 * The app is imported only after the check. Modules under App read the
 * settings when they load (services/api.ts creates its axios instance with
 * the API address, services/keycloak.ts its Keycloak instance), which is safe
 * exactly because nothing imports them before this point.
 */
export async function startApp(rootElement: HTMLElement): Promise<void> {
  const root = ReactDOM.createRoot(rootElement);
  try {
    getConfig();
  } catch (error) {
    if (!(error instanceof ConfigMissingError)) throw error;
    root.render(<p role="alert">{notConfiguredMessage(error)}</p>);
    return;
  }
  const { default: App } = await import('./appEntry');
  root.render(<App />);
}
