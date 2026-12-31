// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { Position } from '@ronl/shared';
import { MAIN_PHASES, subPhasesOf } from '../../pages/infra-board/phases';
import PhaseBar from './PhaseBar';

const toon = (pos: Position, main: string, sub: string | null) =>
  render(<PhaseBar pos={pos} main={main} sub={sub} onMain={vi.fn()} onSub={vi.fn()} />);
const knoppen = () =>
  within(screen.getByRole('group', { name: 'Hoofdfasen' })).getAllByRole('button');

it('green, the orange dot and blue are separate signals, whatever is selected', () => {
  for (const m of MAIN_PHASES) {
    const { unmount } = toon({ current: 'R2.3', state: 'loopt' }, m.code, null);
    const met = (s: string) => knoppen().map((b) => !!b.querySelector(s));
    // Verkenning is finished once R2.1 has started.
    expect(met('.tick')).toEqual([true, false, false, false, false, false]);
    expect(met('.dot')).toEqual([false, true, false, false, false, false]);
    expect(knoppen().map((b) => b.getAttribute('aria-pressed') === 'true')).toEqual(
      MAIN_PHASES.map((x) => x.code === m.code)
    );
    unmount();
  }
});

it('says every state in words too', () => {
  toon({ current: 'R2.3', state: 'loopt' }, 'R2', 'R2.3');
  expect(knoppen()[0]).toHaveTextContent('Afgerond');
  expect(knoppen()[1]).toHaveTextContent(`2 van ${subPhasesOf('R2').length} afgerond`);
  expect(knoppen()[2]).toHaveTextContent('Nog niet gestart');
  expect(screen.getByRole('button', { name: /2\.3/ })).toHaveTextContent('Hier is het project');
});

it('Verkenning has no sub-phases', () => {
  toon({ current: 'R2.1', state: 'loopt' }, 'R1', null);
  expect(screen.getByText(/verloopt buiten de IOU/)).toBeInTheDocument();
});
