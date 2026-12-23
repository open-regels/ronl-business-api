import type { ZaakmapStructuur } from '@ronl/shared';

/**
 * Where a document made from eDOCS template `format` belongs in a case
 * folder: the folder codes from the first level under the case folder down
 * to the template's folder, e.g. ['63', '63-100', '63-100-010']. Null when
 * the structure has no such template, the template has no folder, it sits
 * in the case folder itself, or its folder does not lead back to the root.
 */
export function folderCodePath(
  structuur: ZaakmapStructuur | null | undefined,
  format: string
): string[] | null {
  if (!structuur) return null;
  const sjabloon = structuur.sjablonen.find((s) => s.edocsNummer === format);
  if (!sjabloon?.map) return null;
  const byId = new Map(structuur.mappen.map((m) => [m.id, m]));
  const codes: string[] = [];
  let map = byId.get(sjabloon.map);
  while (map && map.parent !== null) {
    if (codes.length >= structuur.mappen.length) return null; // a loop
    codes.unshift(map.code);
    map = byId.get(map.parent);
  }
  // `map` is the root here only when the chain reached it.
  return map && codes.length > 0 ? codes : null;
}

/**
 * Whether an eDOCS folder name carries folder code `code`: its first word
 * ends in "-<code>" ("28103-21 Management Rapportage" carries 21), or is the
 * code. Matched on the code and not the whole name, because in 28103 48 of
 * the 100 subfolder names start with 23108 instead of 28103.
 */
export function nameCarriesCode(name: string, code: string): boolean {
  if (!code) return false;
  const first = name.trim().split(/\s+/)[0];
  return first === code || first.endsWith(`-${code}`);
}
