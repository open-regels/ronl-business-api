/**
 * Storage for the Infra case folder template and each project's choice.
 *
 *   infra_zaakmap_sjabloon_versies — one row per saved version, never changed;
 *                                    the current template is the highest one
 *   infra_zaakmap_project          — what one project uses, with its own copy
 *                                    of the structure, so a later version of
 *                                    the template never reaches it
 *
 * Tables are created at start-up, like the PA ones (pa-dossiers.db.ts).
 * Callers validate a structure first (structuur.ts).
 */
import type {
  ZaakmapKeuze,
  ZaakmapProject,
  ZaakmapSjabloonHuidig,
  ZaakmapSjabloonVersie,
  ZaakmapStatus,
  ZaakmapStructuur,
} from '@ronl/shared';
import { db } from '@services/audit.service';
import { createLogger } from '@utils/logger';
import standaard28103 from './zaakmap-sjabloon-28103.json';

const logger = createLogger('infra-zaakmap-db');

/** The only tenant with RIP projects; another one starts without a template. */
const SEED_TENANT = 'flevoland';

export async function initZaakmapDb(): Promise<void> {
  try {
    await db.none(`
      CREATE TABLE IF NOT EXISTS infra_zaakmap_sjabloon_versies (
        id          BIGSERIAL PRIMARY KEY,
        tenant_id   TEXT NOT NULL,
        versie      INTEGER NOT NULL,
        structuur   JSONB NOT NULL,
        door        TEXT NOT NULL DEFAULT '',
        opmerking   TEXT NOT NULL DEFAULT '',
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (tenant_id, versie)
      );

      CREATE TABLE IF NOT EXISTS infra_zaakmap_project (
        id               BIGSERIAL PRIMARY KEY,
        tenant_id        TEXT NOT NULL,
        project_nummer   TEXT NOT NULL,
        keuze            TEXT NOT NULL CHECK (keuze IN ('sjabloon', 'aangepast', 'bestaand')),
        sjabloon_versie  INTEGER,
        structuur        JSONB,
        bestaand_id      TEXT,
        edocs_map_id     TEXT,
        status           TEXT NOT NULL DEFAULT 'gekozen',
        melding          TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (tenant_id, project_nummer)
      );
    `);
    // Versions are never removed, so version 1 is there from the first start on.
    await db.none(
      `INSERT INTO infra_zaakmap_sjabloon_versies (tenant_id, versie, structuur, door, opmerking)
       VALUES ($1, 1, $2, 'RONL', 'Overgenomen uit zaakmap 28103 Houtribweg E-A6')
       ON CONFLICT (tenant_id, versie) DO NOTHING`,
      [SEED_TENANT, JSON.stringify(standaard28103)]
    );
    logger.info('Infra zaakmap tables ready');
  } catch (err) {
    logger.warn('Infra zaakmap DB init failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// ── Template ────────────────────────────────────────────────────────

interface VersieRij {
  versie: number;
  door: string;
  opmerking: string;
  created_at: Date;
}
type SjabloonRij = VersieRij & { structuur: ZaakmapStructuur };

const naarVersie = (r: VersieRij): ZaakmapSjabloonVersie => ({
  versie: r.versie,
  door: r.door,
  opmerking: r.opmerking,
  createdAt: r.created_at.toISOString(),
});
const naarSjabloon = (r: SjabloonRij | null): ZaakmapSjabloonHuidig | null =>
  r && { ...naarVersie(r), structuur: r.structuur };

export async function huidigSjabloon(tenantId: string): Promise<ZaakmapSjabloonHuidig | null> {
  return naarSjabloon(
    await db.oneOrNone<SjabloonRij>(
      `SELECT versie, structuur, door, opmerking, created_at
         FROM infra_zaakmap_sjabloon_versies
        WHERE tenant_id = $1 ORDER BY versie DESC LIMIT 1`,
      [tenantId]
    )
  );
}

/** One saved version; version 1 is the structure the template started from. */
export async function sjabloonVersie(
  tenantId: string,
  versie: number
): Promise<ZaakmapSjabloonHuidig | null> {
  return naarSjabloon(
    await db.oneOrNone<SjabloonRij>(
      `SELECT versie, structuur, door, opmerking, created_at
         FROM infra_zaakmap_sjabloon_versies
        WHERE tenant_id = $1 AND versie = $2`,
      [tenantId, versie]
    )
  );
}

/** Newest first. */
export async function sjabloonVersies(tenantId: string): Promise<ZaakmapSjabloonVersie[]> {
  const rijen = await db.any<VersieRij>(
    `SELECT versie, door, opmerking, created_at
       FROM infra_zaakmap_sjabloon_versies
      WHERE tenant_id = $1 ORDER BY versie DESC`,
    [tenantId]
  );
  return rijen.map(naarVersie);
}

/**
 * Saves the version after `basisVersie`. Null when that is no longer the
 * current version: two people edited at once, and the second save would
 * silently undo the first.
 */
export async function bewaarSjabloon(invoer: {
  tenantId: string;
  basisVersie: number;
  structuur: ZaakmapStructuur;
  door: string;
  opmerking: string;
}): Promise<ZaakmapSjabloonHuidig | null> {
  return naarSjabloon(
    await db.oneOrNone<SjabloonRij>(
      `INSERT INTO infra_zaakmap_sjabloon_versies (tenant_id, versie, structuur, door, opmerking)
       SELECT $1, $2::int + 1, $3::jsonb, $4, $5
        WHERE $2::int = (SELECT COALESCE(MAX(versie), 0)
                           FROM infra_zaakmap_sjabloon_versies WHERE tenant_id = $1)
       ON CONFLICT (tenant_id, versie) DO NOTHING
       RETURNING versie, structuur, door, opmerking, created_at`,
      [
        invoer.tenantId,
        invoer.basisVersie,
        JSON.stringify(invoer.structuur),
        invoer.door,
        invoer.opmerking,
      ]
    )
  );
}

// ── Project ─────────────────────────────────────────────────────────

interface ProjectRij {
  project_nummer: string;
  keuze: ZaakmapKeuze;
  sjabloon_versie: number | null;
  structuur: ZaakmapStructuur | null;
  bestaand_id: string | null;
  edocs_map_id: string | null;
  status: ZaakmapStatus;
  melding: string | null;
  created_at: Date;
  updated_at: Date;
}

const naarProject = (r: ProjectRij | null): ZaakmapProject | null =>
  r && {
    projectNummer: r.project_nummer,
    keuze: r.keuze,
    sjabloonVersie: r.sjabloon_versie,
    structuur: r.structuur,
    bestaandId: r.bestaand_id,
    edocsMapId: r.edocs_map_id,
    status: r.status,
    melding: r.melding,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };

export async function leesProject(
  tenantId: string,
  projectNummer: string
): Promise<ZaakmapProject | null> {
  return naarProject(
    await db.oneOrNone<ProjectRij>(
      `SELECT * FROM infra_zaakmap_project WHERE tenant_id = $1 AND project_nummer = $2`,
      [tenantId, projectNummer]
    )
  );
}

/** Null when the project already has its case folder: the choice is then final. */
export async function bewaarProjectKeuze(invoer: {
  tenantId: string;
  projectNummer: string;
  keuze: ZaakmapKeuze;
  sjabloonVersie: number | null;
  structuur: ZaakmapStructuur | null;
  bestaandId: string | null;
}): Promise<ZaakmapProject | null> {
  return naarProject(
    await db.oneOrNone<ProjectRij>(
      `INSERT INTO infra_zaakmap_project AS p
         (tenant_id, project_nummer, keuze, sjabloon_versie, structuur, bestaand_id)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (tenant_id, project_nummer) DO UPDATE SET
         keuze = EXCLUDED.keuze, sjabloon_versie = EXCLUDED.sjabloon_versie,
         structuur = EXCLUDED.structuur, bestaand_id = EXCLUDED.bestaand_id,
         status = 'gekozen', melding = NULL, updated_at = NOW()
       WHERE p.edocs_map_id IS NULL
       RETURNING *`,
      [
        invoer.tenantId,
        invoer.projectNummer,
        invoer.keuze,
        invoer.sjabloonVersie,
        invoer.structuur && JSON.stringify(invoer.structuur),
        invoer.bestaandId,
      ]
    )
  );
}

export async function legProjectResultaatVast(
  tenantId: string,
  projectNummer: string,
  resultaat: { edocsMapId: string | null; status: ZaakmapStatus; melding: string | null }
): Promise<void> {
  await db.none(
    `UPDATE infra_zaakmap_project
        SET edocs_map_id = $3, status = $4, melding = $5, updated_at = NOW()
      WHERE tenant_id = $1 AND project_nummer = $2`,
    [tenantId, projectNummer, resultaat.edocsMapId, resultaat.status, resultaat.melding]
  );
}
