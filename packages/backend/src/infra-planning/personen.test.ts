/** Who has opened the board. The pg db is mocked. */
jest.mock('@services/audit.service', () => ({ db: { none: jest.fn(), any: jest.fn() } }));
const mockWarn = jest.fn();
jest.mock('@utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: mockWarn, error: jest.fn(), debug: jest.fn() }),
}));

import type { Request } from 'express';
import { db } from '@services/audit.service';
import { bordPersonen, controleerTeam, onthoudBezoeker } from './personen';

const m = db as unknown as Record<'none' | 'any', jest.Mock>;
const req = (user?: object) => ({ user }) as unknown as Request;
const jan = { id: 'jan', naam: 'Jan', rollen: ['rip-projectleider'] };
const ria = { id: 'ria', naam: 'Ria', rollen: ['rip-projectondersteuner'] };

beforeEach(() => {
  jest.resetAllMocks();
  m.any.mockResolvedValue([jan, ria]);
});

describe('noting a visitor', () => {
  it('keeps the name and the roles of the board only', async () => {
    await onthoudBezoeker(
      req({
        userId: 'jan',
        tenantId: 'flevoland',
        displayName: 'Jan',
        roles: ['rip-projectleider', 'offline_access', 'infra-projectteam', 'hr-medewerker'],
      })
    );
    expect(m.none.mock.calls[0][1]).toEqual([
      'flevoland',
      'jan',
      'Jan',
      JSON.stringify(['infra-projectteam', 'rip-projectleider']),
    ]);
  });

  it('skips a token without a user', async () => {
    await onthoudBezoeker(req());
    expect(m.none).not.toHaveBeenCalled();
  });

  it.each([new Error('db down'), 'db down'])('does not fail the request on %p', async (fout) => {
    m.none.mockRejectedValue(fout);
    await expect(onthoudBezoeker(req({ userId: 'jan', roles: [] }))).resolves.toBeUndefined();
    expect(mockWarn).toHaveBeenCalledWith(expect.any(String), { error: 'db down' });
  });
});

it('lists them per organisation', async () => {
  expect(await bordPersonen('flevoland')).toEqual([jan, ria]);
  expect(m.any.mock.calls[0][1]).toEqual(['flevoland']);
});

describe('checking a team', () => {
  const leeg = { projectleider: null, projectondersteuner: null };

  it('accepts known people with the right role, under the name the board knows', async () => {
    const uit = await controleerTeam('flevoland', {
      projectleider: { id: 'jan', naam: 'Iemand anders' },
      projectondersteuner: { id: 'ria', naam: 'Ria' },
    });
    expect(uit).toEqual({
      ok: true,
      waarde: {
        projectleider: { id: 'jan', naam: 'Jan' },
        projectondersteuner: { id: 'ria', naam: 'Ria' },
      },
    });
  });

  it('needs no list for an empty team', async () => {
    expect(await controleerTeam('flevoland', leeg)).toEqual({ ok: true, waarde: leeg });
    expect(m.any).not.toHaveBeenCalled();
  });

  it.each(['ria', 'niemand'])('refuses %s as projectleider', async (id) => {
    const team = { ...leeg, projectleider: { id, naam: 'x' } };
    expect(await controleerTeam('flevoland', team)).toMatchObject({ ok: false });
  });

  it('lets someone keep their place, also without the role by now', async () => {
    const kim = { id: 'kim', naam: 'Kim' };
    const nu = { ...leeg, projectleider: kim };
    expect(
      await controleerTeam('flevoland', { ...nu, projectondersteuner: { id: 'ria', naam: '' } }, nu)
    ).toEqual({
      ok: true,
      waarde: { projectleider: kim, projectondersteuner: { id: 'ria', naam: 'Ria' } },
    });
    // Not in the other place.
    expect(
      await controleerTeam('flevoland', { ...leeg, projectondersteuner: kim }, nu)
    ).toMatchObject({ ok: false });
  });
});
