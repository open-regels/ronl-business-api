/**
 * Storage for the RIP standard plan and what each project uses of it.
 *
 *   rip_planning_versies  one row per published version, never changed; the
 *                         current plan is the highest one
 *   rip_project           a project's team and its own copy of the plan
 *   rip_eigen_deadline    the deadline someone set for a task themselves
 *   rip_bordgebruiker     who has opened the board (see personen.ts)
 *
 * In the audit log's database, so a change and its log line share a
 * transaction. Tables are created at start-up, like the zaakmap ones.
 */
import {
  applyToRunning,
  PLAN_V1,
  subPhaseStatus,
  type LiveProject,
  type Persoon,
  type PlanContent,
  type PlanCopy,
  type PlanToepassing,
  type ProjectPlanning,
  type Projectteam,
  type StandaardplanningVersie,
} from '@ronl/shared';
import { db, type Queryable } from '@services/audit.service';
import { createLogger } from '@utils/logger';

const logger = createLogger('infra-planning-db');

/** The only tenant with RIP projects. */
const SEED_TENANT = 'flevoland';

/** What a project that started before copies were kept counts with. */
export const PLAN_ZONDER_KOPIE: PlanCopy = { version: 1, ...PLAN_V1 };

export async function initPlanningDb(): Promise<void> {
  try {
    await db.none(`
      CREATE TABLE IF NOT EXISTS rip_planning_versies (
        id            BIGSERIAL PRIMARY KEY,
        tenant_id     TEXT NOT NULL,
        versie        INTEGER NOT NULL,
        inhoud        JSONB NOT NULL,
        door          TEXT NOT NULL,
        aanleiding    TEXT NOT NULL,
        toelichting   TEXT NOT NULL,
        toepassen_op  TEXT NOT NULL CHECK (toepassen_op IN ('nieuw', 'lopend')),
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (tenant_id, versie)
      );

      CREATE TABLE IF NOT EXISTS rip_project (
        tenant_id           TEXT NOT NULL,
        sleutel             TEXT NOT NULL,
        projectleider       JSONB,
        projectondersteuner JSONB,
        plan                JSONB NOT NULL,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, sleutel)
      );

      CREATE TABLE IF NOT EXISTS rip_eigen_deadline (
        tenant_id   TEXT NOT NULL,
        task_id     TEXT NOT NULL,
        datum       DATE NOT NULL,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, task_id)
      );

      CREATE TABLE IF NOT EXISTS rip_bordgebruiker (
        tenant_id   TEXT NOT NULL,
        id          TEXT NOT NULL,
        naam        TEXT NOT NULL,
        rollen      JSONB NOT NULL,
        gezien_op   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, id)
      );
    `);
    await db.none(
      `INSERT INTO rip_planning_versies
         (tenant_id, versie, inhoud, door, aanleiding, toelichting, toepassen_op)
       VALUES ($1, 1, $2::jsonb, 'Infra', 'Eerste versie',
               'Overgenomen uit StandaardRIPplanning_V2.xlsx', 'nieuw')
       ON CONFLICT (tenant_id, versie) DO NOTHING`,
      [SEED_TENANT, JSON.stringify(PLAN_V1)]
    );
    await db.none(
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_rip_logboek
         ON audit_logs (tenant_id, id) WHERE resource_type = 'rip-logboek'`
    );
    await db.none(`DELETE FROM rip_bordgebruiker WHERE gezien_op < NOW() - INTERVAL '1 year'`);
    logger.info('Infra planning tables ready');
  } catch (err) {
    logger.warn('Infra planning DB init failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// ── Versions ────────────────────────────────────────────────────────

interface VersieRij {
  versie: number;
  inhoud: PlanContent;
  door: string;
  aanleiding: string;
  toelichting: string;
  toepassen_op: PlanToepassing;
  created_at: Date;
}
const VERSIE = 'versie, inhoud, door, aanleiding, toelichting, toepassen_op, created_at';
const naarVersie = (r: VersieRij): StandaardplanningVersie => ({
  versie: r.versie,
  inhoud: r.inhoud,
  door: r.door,
  aanleiding: r.aanleiding,
  toelichting: r.toelichting,
  toepassenOp: r.toepassen_op,
  createdAt: r.created_at.toISOString(),
});

export async function huidigePlanning(
  tenantId: string,
  t: Queryable = db
): Promise<StandaardplanningVersie | null> {
  const rij = await t.oneOrNone<VersieRij>(
    `SELECT ${VERSIE} FROM rip_planning_versies
      WHERE tenant_id = $1 ORDER BY versie DESC LIMIT 1`,
    [tenantId]
  );
  return rij && naarVersie(rij);
}

/** Newest first, with their content: an old version can be published again. */
export async function planningVersies(tenantId: string): Promise<StandaardplanningVersie[]> {
  const rijen = await db.any<VersieRij>(
    `SELECT ${VERSIE} FROM rip_planning_versies WHERE tenant_id = $1 ORDER BY versie DESC`,
    [tenantId]
  );
  return rijen.map(naarVersie);
}

/** Publishing and starting a project wait for each other, so no project misses a version. */
const slot = (t: Queryable, tenantId: string) =>
  t.any('SELECT pg_advisory_xact_lock(hashtext($1))', [`rip-planning:${tenantId}`]);

/**
 * Publishes the version after `basisVersie`, or null when that is no longer
 * the current one. With `lopend`, `projecten` holds every live project; their
 * copies change in the same transaction. Returns the projects that changed.
 */
export async function publiceerPlanning(
  t: Queryable,
  invoer: {
    tenantId: string;
    basisVersie: number;
    inhoud: PlanContent;
    door: string;
    aanleiding: string;
    toelichting: string;
    toepassenOp: PlanToepassing;
    projecten: LiveProject[];
  }
): Promise<{ versie: StandaardplanningVersie; bijgewerkt: string[] } | null> {
  const { tenantId, inhoud } = invoer;
  await slot(t, tenantId);
  const rij = await t.oneOrNone<VersieRij>(
    `INSERT INTO rip_planning_versies
       (tenant_id, versie, inhoud, door, aanleiding, toelichting, toepassen_op)
     SELECT $1, $2::int + 1, $3::jsonb, $4, $5, $6, $7
      WHERE $2::int = (SELECT COALESCE(MAX(versie), 0)
                         FROM rip_planning_versies WHERE tenant_id = $1)
     RETURNING ${VERSIE}`,
    [
      tenantId,
      invoer.basisVersie,
      JSON.stringify(inhoud),
      invoer.door,
      invoer.aanleiding,
      invoer.toelichting,
      invoer.toepassenOp,
    ]
  );
  if (!rij) return null;
  const versie = naarVersie(rij);
  if (invoer.toepassenOp === 'nieuw') return { versie, bijgewerkt: [] };

  const live = new Map(invoer.projecten.map((p) => [p.key, p]));
  const bewaard = new Map((await alleProjecten(tenantId, t)).map((p) => [p.sleutel, p.plan]));
  const bijgewerkt: string[] = [];
  for (const sleutel of new Set([...live.keys(), ...bewaard.keys()])) {
    const pos = live.get(sleutel)?.pos;
    if (pos?.state === 'afgerond') continue;
    // Stored but not in the engine's list: it started after the list was read.
    const begonnen = (fase: string) =>
      pos ? subPhaseStatus(fase, pos) !== 'todo' : fase === 'R2.1';
    const oud = bewaard.get(sleutel) ?? PLAN_ZONDER_KOPIE;
    await bewaarPlan(
      t,
      tenantId,
      sleutel,
      applyToRunning(oud, { version: versie.versie, ...inhoud }, begonnen)
    );
    bijgewerkt.push(sleutel);
  }
  return { versie, bijgewerkt };
}

const bewaarPlan = (t: Queryable, tenantId: string, sleutel: string, plan: PlanCopy) =>
  t.none(
    `INSERT INTO rip_project (tenant_id, sleutel, plan) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (tenant_id, sleutel) DO UPDATE SET plan = EXCLUDED.plan, updated_at = NOW()`,
    [tenantId, sleutel, JSON.stringify(plan)]
  );

// ── Projects ────────────────────────────────────────────────────────

const PROJECT = 'sleutel, projectleider, projectondersteuner, plan';
const json = (p: Persoon | null) => p && JSON.stringify(p);

export async function alleProjecten(
  tenantId: string,
  t: Queryable = db
): Promise<ProjectPlanning[]> {
  return t.any<ProjectPlanning>(
    `SELECT ${PROJECT} FROM rip_project WHERE tenant_id = $1 ORDER BY sleutel`,
    [tenantId]
  );
}

/**
 * A project's team and plan. The one place the server reads a project's plan:
 * another source, such as Planner, would come in here.
 */
export async function leesProjectPlanning(
  tenantId: string,
  sleutel: string,
  t: Queryable = db
): Promise<ProjectPlanning> {
  const rij = await t.oneOrNone<ProjectPlanning>(
    `SELECT ${PROJECT} FROM rip_project WHERE tenant_id = $1 AND sleutel = $2`,
    [tenantId, sleutel]
  );
  return (
    rij ?? { sleutel, projectleider: null, projectondersteuner: null, plan: PLAN_ZONDER_KOPIE }
  );
}

/** A new project: its team and a copy of the current plan. Null when it was stored already. */
export async function maakProject(
  t: Queryable,
  tenantId: string,
  sleutel: string,
  team: Projectteam
): Promise<{ versie: number } | null> {
  await slot(t, tenantId);
  const huidig = await huidigePlanning(tenantId, t);
  const plan: PlanCopy = huidig ? { version: huidig.versie, ...huidig.inhoud } : PLAN_ZONDER_KOPIE;
  const rij = await t.oneOrNone(
    `INSERT INTO rip_project (tenant_id, sleutel, projectleider, projectondersteuner, plan)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb)
     ON CONFLICT (tenant_id, sleutel) DO NOTHING RETURNING sleutel`,
    [
      tenantId,
      sleutel,
      json(team.projectleider),
      json(team.projectondersteuner),
      JSON.stringify(plan),
    ]
  );
  return rij && { versie: plan.version };
}

/** Only for a project whose process did not start. */
export const verwijderProject = (t: Queryable, tenantId: string, sleutel: string) =>
  t.none('DELETE FROM rip_project WHERE tenant_id = $1 AND sleutel = $2', [tenantId, sleutel]);

export async function bewaarTeam(
  t: Queryable,
  tenantId: string,
  sleutel: string,
  team: Projectteam
): Promise<void> {
  await t.none(
    `INSERT INTO rip_project (tenant_id, sleutel, projectleider, projectondersteuner, plan)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb)
     ON CONFLICT (tenant_id, sleutel) DO UPDATE SET
       projectleider = EXCLUDED.projectleider,
       projectondersteuner = EXCLUDED.projectondersteuner, updated_at = NOW()`,
    [
      tenantId,
      sleutel,
      json(team.projectleider),
      json(team.projectondersteuner),
      JSON.stringify(PLAN_ZONDER_KOPIE),
    ]
  );
}

// ── Own deadlines ───────────────────────────────────────────────────

const DATUM = `to_char(datum, 'YYYY-MM-DD') AS datum`;

export async function eigenDeadlines(tenantId: string): Promise<Record<string, string>> {
  const rijen = await db.any<{ task_id: string; datum: string }>(
    `SELECT task_id, ${DATUM} FROM rip_eigen_deadline WHERE tenant_id = $1`,
    [tenantId]
  );
  return Object.fromEntries(rijen.map((r) => [r.task_id, r.datum]));
}

/** Sets the own deadline, or removes it with null. Returns what it was. */
export async function zetEigenDeadline(
  t: Queryable,
  tenantId: string,
  taskId: string,
  datum: string | null
): Promise<string | null> {
  const oud = await t.oneOrNone<{ datum: string }>(
    `SELECT ${DATUM} FROM rip_eigen_deadline
      WHERE tenant_id = $1 AND task_id = $2 FOR UPDATE`,
    [tenantId, taskId]
  );
  if (datum === null) {
    await t.none('DELETE FROM rip_eigen_deadline WHERE tenant_id = $1 AND task_id = $2', [
      tenantId,
      taskId,
    ]);
  } else {
    await t.none(
      `INSERT INTO rip_eigen_deadline (tenant_id, task_id, datum) VALUES ($1, $2, $3::date)
       ON CONFLICT (tenant_id, task_id) DO UPDATE SET datum = EXCLUDED.datum, updated_at = NOW()`,
      [tenantId, taskId, datum]
    );
  }
  return oud?.datum ?? null;
}
