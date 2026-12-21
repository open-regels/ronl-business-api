/** Unit tests for the zaakmap tables. The pg db is mocked. */
jest.mock('@services/audit.service', () => ({
  db: { none: jest.fn(), oneOrNone: jest.fn(), any: jest.fn() },
}));
const mockWarn = jest.fn();
jest.mock('@utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: (...args: unknown[]) => mockWarn(...args),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

import type { ZaakmapStructuur } from '@ronl/shared';
import { db } from '@services/audit.service';
import {
  bewaarProjectKeuze,
  bewaarSjabloon,
  huidigSjabloon,
  initZaakmapDb,
  leesProject,
  legProjectResultaatVast,
  sjabloonVersie,
  sjabloonVersies,
} from './zaakmap.db';

const m = db as unknown as Record<'none' | 'oneOrNone' | 'any', jest.Mock>;
const structuur: ZaakmapStructuur = {
  mappen: [{ id: 'root', parent: null, code: '', naam: 'Zaakmap' }],
  sjablonen: [],
};
const at = new Date('2026-12-21T09:00:00Z');
const projectRij = {
  project_nummer: '28103',
  keuze: 'sjabloon',
  sjabloon_versie: 1,
  structuur,
  bestaand_id: null,
  edocs_map_id: null,
  status: 'gekozen',
  melding: null,
  created_at: at,
  updated_at: at,
};

beforeEach(() => {
  mockWarn.mockReset();
  for (const f of Object.values(m)) f.mockReset();
});

describe('initZaakmapDb', () => {
  it('creates both tables and seeds version 1 for flevoland, never overwriting it', async () => {
    m.none.mockResolvedValue(null);
    await initZaakmapDb();
    const create = String(m.none.mock.calls[0][0]);
    expect(create).toContain('CREATE TABLE IF NOT EXISTS infra_zaakmap_sjabloon_versies');
    expect(create).toContain('CREATE TABLE IF NOT EXISTS infra_zaakmap_project');
    const [sql, waarden] = m.none.mock.calls[1];
    expect(sql).toContain('ON CONFLICT (tenant_id, versie) DO NOTHING');
    expect(waarden[0]).toBe('flevoland');
    expect(JSON.parse(waarden[1]).mappen).toHaveLength(61);
  });

  it.each([new Error('db down'), 'db down'])('does not stop the server on %p', async (err) => {
    m.none.mockRejectedValue(err);
    await expect(initZaakmapDb()).resolves.toBeUndefined();
    expect(mockWarn).toHaveBeenCalledWith(expect.any(String), { error: 'db down' });
  });
});

describe('the template', () => {
  const rij = { versie: 3, structuur, door: 'a', opmerking: 'b', created_at: at };

  it('is the highest version of the tenant', async () => {
    m.oneOrNone.mockResolvedValue(rij);
    await expect(huidigSjabloon('flevoland')).resolves.toEqual({
      versie: 3,
      structuur,
      door: 'a',
      opmerking: 'b',
      createdAt: at.toISOString(),
    });
    expect(m.oneOrNone.mock.calls[0][0]).toContain('ORDER BY versie DESC');
    expect(m.oneOrNone.mock.calls[0][1]).toEqual(['flevoland']);
  });

  it('is null for a tenant without one', async () => {
    m.oneOrNone.mockResolvedValue(null);
    await expect(huidigSjabloon('utrecht')).resolves.toBeNull();
  });

  it('gives one version with its structure, or null', async () => {
    m.oneOrNone.mockResolvedValueOnce(rij).mockResolvedValueOnce(null);
    await expect(sjabloonVersie('flevoland', 3)).resolves.toMatchObject({ versie: 3, structuur });
    expect(m.oneOrNone.mock.calls[0][1]).toEqual(['flevoland', 3]);
    await expect(sjabloonVersie('flevoland', 9)).resolves.toBeNull();
  });

  it('lists its versions without the structures', async () => {
    m.any.mockResolvedValue([{ versie: 1, door: 'a', opmerking: '', created_at: at }]);
    await expect(sjabloonVersies('flevoland')).resolves.toEqual([
      { versie: 1, door: 'a', opmerking: '', createdAt: at.toISOString() },
    ]);
    expect(m.any.mock.calls[0][0]).not.toContain('structuur');
  });

  const invoer = { tenantId: 'flevoland', basisVersie: 2, structuur, door: 'a', opmerking: 'b' };

  it('is saved as the version after the one it was based on', async () => {
    m.oneOrNone.mockResolvedValue(rij);
    await expect(bewaarSjabloon(invoer)).resolves.toMatchObject({ versie: 3 });
    expect(m.oneOrNone.mock.calls[0][1]).toEqual([
      'flevoland',
      2,
      JSON.stringify(structuur),
      'a',
      'b',
    ]);
  });

  it('is not saved over a version someone else saved meanwhile', async () => {
    m.oneOrNone.mockResolvedValue(null);
    await expect(bewaarSjabloon(invoer)).resolves.toBeNull();
  });
});

describe('a project', () => {
  const keuze = {
    tenantId: 'flevoland',
    projectNummer: '28103',
    keuze: 'sjabloon' as const,
    sjabloonVersie: 1,
    structuur,
    bestaandId: null,
  };

  it('is read per tenant and number', async () => {
    m.oneOrNone.mockResolvedValue(projectRij);
    await expect(leesProject('flevoland', '28103')).resolves.toEqual({
      projectNummer: '28103',
      keuze: 'sjabloon',
      sjabloonVersie: 1,
      structuur,
      bestaandId: null,
      edocsMapId: null,
      status: 'gekozen',
      melding: null,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
    expect(m.oneOrNone.mock.calls[0][1]).toEqual(['flevoland', '28103']);
  });

  it('can change its choice only until it has a case folder', async () => {
    m.oneOrNone.mockResolvedValue(null);
    await expect(bewaarProjectKeuze(keuze)).resolves.toBeNull();
    expect(m.oneOrNone.mock.calls[0][0]).toContain('edocs_map_id IS NULL');
    expect(m.oneOrNone.mock.calls[0][1][4]).toBe(JSON.stringify(structuur));
  });

  it('stores no structure for an existing folder', async () => {
    m.oneOrNone.mockResolvedValue({ ...projectRij, keuze: 'bestaand', structuur: null });
    const r = await bewaarProjectKeuze({
      ...keuze,
      keuze: 'bestaand',
      sjabloonVersie: null,
      structuur: null,
      bestaandId: '3317829',
    });
    expect(r).toMatchObject({ keuze: 'bestaand', structuur: null });
    expect(m.oneOrNone.mock.calls[0][1].slice(3)).toEqual([null, null, '3317829']);
  });

  it('records what eDOCS gave', async () => {
    m.none.mockResolvedValue(null);
    await legProjectResultaatVast('flevoland', '28103', {
      edocsMapId: '3317829',
      status: 'gevonden',
      melding: null,
    });
    expect(m.none.mock.calls[0][1]).toEqual(['flevoland', '28103', '3317829', 'gevonden', null]);
  });
});
