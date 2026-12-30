import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The CRM's theme (crm/client/iou/css) takes its colours from a copy of
 * Flevoland's token file, as the Keycloak login theme does: EspoCRM serves it
 * outside our build. `npm run sync:keycloak-tokens` writes both copies.
 */
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CLIENT = join(REPO, 'crm/client/iou');
const METADATA = join(REPO, 'crm/module/Iou/Resources/metadata');

const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const names = (css: string, pattern: RegExp) => [
  ...new Set([...css.matchAll(pattern)].map((m) => m[1])),
];

/** From EspoCRM's web root to this repository. */
const local = (path: string) => join(CLIENT, path.replace('client/custom/modules/iou/', ''));

describe('CRM theme', () => {
  const theme = read(join(CLIENT, 'css/iou.css'));
  const copy = read(join(CLIENT, 'css/flevoland-tokens.css'));

  it('carries an unchanged copy of the Flevoland token file', () => {
    expect(
      copy === read(join(REPO, 'packages/shared/styles/flevoland/tokens.css')),
      'crm/client/iou/css/flevoland-tokens.css differs from its source: ' +
        'run `npm run sync:keycloak-tokens`'
    ).toBe(true);
  });

  it('uses only Flevoland and IOU tokens that are defined', () => {
    const defined = names(copy + theme, /(--(?:flevoland|iou)-[\w-]+)\s*:/g);
    const used = names(theme, /var\(\s*(--(?:flevoland|iou)-[\w-]+)/g);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((name) => !defined.includes(name))).toEqual([]);
  });

  it('loads the token copy before the theme, from files that exist', () => {
    const { cssList, favicon } = JSON.parse(read(join(METADATA, 'app/client.json')));
    const files = (cssList as string[]).filter((file) => file !== '__APPEND__');
    expect(files.map((file) => file.split('/').pop())).toEqual(['flevoland-tokens.css', 'iou.css']);
    for (const file of [...files, favicon]) expect(existsSync(local(file)), file).toBe(true);
  });

  it("logs out with the pink square, as the boards' v2-avatar does", () => {
    type View = { events: Record<string, () => void>; getRouter: () => { logout: () => void } };
    let UserView: (new () => View) | undefined;
    const define = (_name: string, _deps: string[], factory: (base: unknown) => new () => View) => {
      UserView = factory(class {});
    };
    new Function('define', read(join(CLIENT, 'src/views/navbar/user.js')))(define);

    const logout = vi.fn();
    const view = new UserView!();
    view.getRouter = () => ({ logout });
    view.events['click .iou-logout']();
    expect(logout).toHaveBeenCalledOnce();
    expect(read(join(CLIENT, 'res/templates/navbar/user.tpl'))).toMatch(
      /<button [^>]*class="iou-logout" title="\{\{translate 'Log Out'\}\}"[^>]*>U</
    );
  });

  it('refers to fonts and images that exist', () => {
    for (const url of names(theme, /url\(["']?([^"')]+)/g)) {
      expect(existsSync(join(CLIENT, 'css', url.replace(/[?#].*$/, ''))), url).toBe(true);
    }
  });
});
