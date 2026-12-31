import { expect, it } from 'vitest';
import { PLAN_V1, type ProjectenPlanning } from '@ronl/shared';
import { liveProjecten, vindProject, voorbeeldProjecten } from './bord-project';
import { datum, tijd } from './datum';
import { getMockPortfolio } from './infra-board.data';
import { flip } from './sorteer';

const rij = (over: object) => ({
  id: 'pi-1',
  businessKey: 'bk',
  startTime: '2026-01-01T09:00:00Z',
  projectNumber: '99999',
  projectName: 'Proef',
  edocsWorkspaceId: '',
  leadRole: '',
  phaseCode: 'R2.1',
  ...over,
});
const klaar = { ...rij({}), endTime: '2026-01-02T09:00:00Z' };
const lopend = rij({ id: 'pi-2', phaseCode: 'R2.2', startTime: '2026-01-03T09:00:00Z' });
const plan = { version: 2, ...PLAN_V1 };
const lid = { id: 'a', naam: 'A' };

it('joins the runs of one project with its team and plan', () => {
  const planning = {
    projecten: [{ sleutel: 'bk', projectleider: lid, projectondersteuner: null, plan }],
    planZonderKopie: { version: 1, ...PLAN_V1 },
    eigenDeadlines: {},
  } as unknown as ProjectenPlanning;
  const [p, ...rest] = liveProjecten([lopend], [klaar], planning);
  expect(rest).toEqual([]);
  expect(p).toMatchObject({
    ref: { nr: '99999', instanceId: 'pi-2' },
    naam: 'Proef',
    pos: { current: 'R2.2', state: 'loopt' },
    sleutel: 'bk',
    plan: { version: 2 },
  });
  expect(p.team.projectleider).toEqual(lid);
  expect(p.runs.map((r) => r.code).sort()).toEqual(['R2.1', 'R2.2']);
  // A link to the finished run still means this project.
  expect(vindProject({ nr: '99999', instanceId: 'pi-1' }, [p], [lopend, klaar])).toBe(p);
  expect(vindProject({ nr: '99999', instanceId: 'weg' }, [p], [lopend])).toBeUndefined();
});

it('without a stored plan a project uses the standard one, and none while that is unknown', () => {
  const zonder = { projecten: [], planZonderKopie: plan, eigenDeadlines: {} };
  expect(liveProjecten([lopend], null, zonder as never)[0].plan).toBe(plan);
  expect(liveProjecten(null, [klaar], null)[0]).toMatchObject({
    plan: null,
    pos: { current: 'R2.1', state: 'wachtend' },
  });
});

it('leaves out an example whose number is a live project', () => {
  const { nr } = getMockPortfolio()[0];
  const alle = voorbeeldProjecten([]);
  const over = voorbeeldProjecten(liveProjecten([rij({ projectNumber: nr })], [], null));
  expect(alle).toHaveLength(getMockPortfolio().length);
  expect(over).toHaveLength(alle.length - 1);
  expect(vindProject({ nr }, alle, [])?.ref.nr).toBe(nr);
});

it('writes dates and Dutch time, and turns a sorted column around', () => {
  expect(datum(new Date(2026, 5, 3))).toBe('3 jun 2026');
  expect(tijd('2026-06-03T14:12:00Z')).toBe('16:12');
  expect(flip({ key: 'a', asc: true }, 'a')).toEqual({ key: 'a', asc: false });
  expect(flip<string>({ key: 'a', asc: false }, 'b')).toEqual({ key: 'b', asc: true });
});
