// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ActivityHistoryItem } from '@ronl/shared';
import {
  POLL_INTERVAL_MS,
  POLL_LIMIT_MS,
  runningAutomaticSteps,
  useFollowAutomaticSteps,
} from './useFollowAutomaticSteps';

const stap = (over: Partial<ActivityHistoryItem>): ActivityHistoryItem => ({
  id: over.activityId ?? 'x',
  activityId: 'Task_X',
  activityName: 'Stap',
  activityType: 'userTask',
  assignee: null,
  startTime: '2026-12-23T08:00:00Z',
  endTime: null,
  durationInMillis: null,
  canceled: false,
  processDefinitionKey: 'RipR21Process',
  processDefinitionId: 'RipR21Process:1',
  calledProcessInstanceId: null,
  ...over,
});

const relatics = stap({
  activityId: 'Task_AanmakenWorkspaceRelatics',
  activityName: 'Laten aanmaken\nworkspace Relatics',
  activityType: 'serviceTask',
});
const edocs = stap({
  activityId: 'Task_AanmakenProjectmapEdocs',
  activityName: 'Aanmaken\nprojectmap eDOCS',
  activityType: 'serviceTask',
});

describe('runningAutomaticSteps', () => {
  it('names the automatic steps still running, on one line', () => {
    expect(
      runningAutomaticSteps([
        stap({ activityName: 'Intake', endTime: '2026-12-23T08:01:00Z' }),
        stap({ activityName: 'Open taak' }),
        relatics,
        stap({ activityType: 'scriptTask', activityName: null, activityId: 'Script_1' }),
        stap({ activityType: 'businessRuleTask', endTime: '2026-12-23T08:01:00Z' }),
        stap({ activityType: 'serviceTask', canceled: true }),
      ])
    ).toEqual(['Laten aanmaken workspace Relatics', 'Script_1']);
    expect(runningAutomaticSteps(null)).toEqual([]);
  });
});

describe('useFollowAutomaticSteps', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const opzet = (history: ActivityHistoryItem[] | null, enabled = true) => {
    const refresh = vi.fn();
    const onSettled = vi.fn();
    const hook = renderHook(
      ({ h, on }) => useFollowAutomaticSteps(h, { refresh, onSettled, enabled: on }),
      { initialProps: { h: history, on: enabled } }
    );
    return { refresh, onSettled, hook };
  };

  it('reads again every few seconds while an automatic step runs, and stops when none does', () => {
    const { refresh, onSettled, hook } = opzet([relatics]);
    expect(hook.result.current).toEqual({
      busy: ['Laten aanmaken workspace Relatics'],
      timedOut: false,
    });
    act(() => vi.advanceTimersByTime(POLL_INTERVAL_MS * 2));
    expect(refresh).toHaveBeenCalledTimes(2);

    hook.rerender({ h: [{ ...relatics, endTime: '2026-12-23T08:02:00Z' }, edocs], on: true });
    expect(hook.result.current.busy).toEqual(['Aanmaken projectmap eDOCS']);
    expect(onSettled).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(POLL_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledTimes(3);

    hook.rerender({ h: [{ ...edocs, endTime: '2026-12-23T08:03:00Z' }], on: true });
    expect(hook.result.current.busy).toEqual([]);
    expect(onSettled).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(POLL_INTERVAL_MS * 5));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('gives up after the limit and says so, until another step starts', () => {
    const { refresh, hook } = opzet([edocs]);
    act(() => vi.advanceTimersByTime(POLL_LIMIT_MS + POLL_INTERVAL_MS * 3));
    expect(refresh).toHaveBeenCalledTimes(POLL_LIMIT_MS / POLL_INTERVAL_MS);
    expect(hook.result.current).toEqual({ busy: ['Aanmaken projectmap eDOCS'], timedOut: true });

    hook.rerender({ h: [relatics], on: true });
    expect(hook.result.current.timedOut).toBe(false);
    act(() => vi.advanceTimersByTime(POLL_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledTimes(POLL_LIMIT_MS / POLL_INTERVAL_MS + 1);
  });

  it('reads again when the window gets focus, and does nothing when switched off', () => {
    const { refresh, hook } = opzet([]);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    hook.rerender({ h: [relatics], on: false });
    expect(hook.result.current.busy).toEqual([]);
    act(() => {
      window.dispatchEvent(new Event('focus'));
      vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
