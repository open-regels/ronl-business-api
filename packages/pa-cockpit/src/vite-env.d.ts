/// <reference types="vite/client" />

/**
 * The env and `define` contract this package expects its hosts to satisfy.
 *
 * `packages/pa-cockpit` has no Vite config of its own — it ships raw source
 * for `packages/frontend` and `packages/pa-demo` to bundle with their own
 * Vite builds — so this file exists purely to give `tsc` declarations for
 * what those hosts are expected to provide, not to configure anything at
 * runtime.
 *
 * The API address is not here: hosts pass it to `configurePaCockpit` as
 * `apiUrl` (#552), so the frontend can take it from config.js at start-up.
 * `packages/pa-demo` is mock-only and passes none.
 *
 * If a key is ever added here, both hosts must supply it.
 */
interface ImportMetaEnv {
  readonly VITE_PA_DOSSIERS_MOCK?: string;
  readonly VITE_PA_SIGNALS_MOCK?: string;
  readonly VITE_PA_AGENDA_MOCK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Injected by each host's vite.config.ts via a Vite `define`. */
declare const __APP_VERSION__: string;
