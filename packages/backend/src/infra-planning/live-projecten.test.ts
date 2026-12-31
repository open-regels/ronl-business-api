jest.mock('@services/operaton.service', () => ({
  operatonService: { getRipPhaseLists: jest.fn() },
}));

import { operatonService } from '@services/operaton.service';
import { projectMetNummer } from './live-projecten';

const rij = {
  id: 'i1',
  businessKey: 'k',
  startTime: '2026-12-01T09:00:00Z',
  processDefinitionKey: 'RipR22Process',
  projectNumber: ' 24102 ',
  projectName: 'Weg',
  leadRole: '',
};

beforeEach(() => {
  (operatonService.getRipPhaseLists as jest.Mock).mockImplementation(
    async (_k: string[], _t: string, state: string) =>
      state === 'active'
        ? [rij, { ...rij, id: 'i2', businessKey: 'z', projectNumber: null }]
        : [{ ...rij, id: 'i3', businessKey: 'klaar', projectNumber: 'a-1', endTime: rij.startTime }]
  );
});

it.each([
  ['24102', undefined, 'k'],
  ['A-1 ', undefined, 'klaar'],
  ['24103', undefined, undefined],
  // The project itself, started again.
  ['24102', 'k', undefined],
  ['', undefined, undefined],
])('finds project %p, not counting %p: %p', async (nummer, sleutel, key) => {
  expect((await projectMetNummer('flevoland', nummer, sleutel))?.key).toBe(key);
});
