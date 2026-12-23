/**
 * The eDOCS case folder (zaakmap) of a RIP project: Infra's default structure,
 * its versions, and what one project uses. Checked on the server
 * (packages/backend/src/infra-zaakmap/structuur.ts).
 */

export interface ZaakmapMap {
  id: string;
  /** Null for the root only. */
  parent: string | null;
  /** eDOCS folder code: `00`, `11`, `63-100-010`. Empty for the root. */
  code: string;
  naam: string;
}

/** `infra`: Infra named the folder itself. `voorstel`: still to be confirmed. */
export type ZaakmapBron = 'infra' | 'voorstel';

/** An eDOCS template, and the one folder a document made from it is filed in. */
export interface ZaakmapSjabloon {
  edocsNummer: string;
  naam: string;
  /** Phase and task it is used in, free text. */
  gebruik: string;
  /** Folder id, or null while it has no folder. */
  map: string | null;
  bron: ZaakmapBron;
}

export interface ZaakmapStructuur {
  mappen: ZaakmapMap[];
  sjablonen: ZaakmapSjabloon[];
}

export interface ZaakmapSjabloonVersie {
  versie: number;
  door: string;
  opmerking: string;
  createdAt: string;
}

export interface ZaakmapSjabloonHuidig extends ZaakmapSjabloonVersie {
  structuur: ZaakmapStructuur;
  /** On the current template: eDOCS is in stub mode here, so nothing in it is real. */
  gesimuleerd?: boolean;
  /** On the current template: R2.1 creates a case folder eDOCS does not have. */
  aanmaken?: boolean;
}

/** How a project gets its case folder. */
export type ZaakmapKeuze = 'sjabloon' | 'aangepast' | 'bestaand';

/**
 * `gekozen`: recorded, eDOCS not asked yet. `gekoppeld`: the existing folder
 * the project named. `gevonden`: found by project number. `aangemaakt`:
 * created from the structure. `aanmaken`: being created, or stopped halfway
 * (`edocsMapId` is then the case folder so far). `zonder-map`: the project
 * goes on without one.
 */
export type ZaakmapStatus =
  'gekozen' | 'gekoppeld' | 'gevonden' | 'aanmaken' | 'aangemaakt' | 'zonder-map';

export interface ZaakmapProject {
  projectNummer: string;
  keuze: ZaakmapKeuze;
  /** The template version it was based on; null for an existing folder. */
  sjabloonVersie: number | null;
  /** The exact structure used, also for an unchanged template; null for an existing folder. */
  structuur: ZaakmapStructuur | null;
  /** The eDOCS number of the existing folder, for `bestaand`. */
  bestaandId: string | null;
  edocsMapId: string | null;
  status: ZaakmapStatus;
  melding: string | null;
  createdAt: string;
  updatedAt: string;
}
