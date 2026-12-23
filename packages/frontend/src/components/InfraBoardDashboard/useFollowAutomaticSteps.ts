import { useEffect, useRef, useState } from 'react';
import type { ActivityHistoryItem } from '@ronl/shared';

/** Steps the engine runs by itself: no one completes them on the page. */
const AUTOMATIC_ACTIVITY_TYPES = new Set([
  'serviceTask',
  'scriptTask',
  'businessRuleTask',
  'sendTask',
]);

/** How often the page reads the instance again while an automatic step runs. */
export const POLL_INTERVAL_MS = 3_000;
/**
 * How long it keeps doing so for one step. Creating a full case folder in
 * eDOCS took 87–104 s on the test library (23 Dec 2026).
 */
export const POLL_LIMIT_MS = 3 * 60_000;

/** Names of the automatic steps still running, each on one line. */
export function runningAutomaticSteps(history: ActivityHistoryItem[] | null): string[] {
  return (history ?? [])
    .filter((h) => !h.endTime && !h.canceled && AUTOMATIC_ACTIVITY_TYPES.has(h.activityType))
    .map((h) => (h.activityName ?? h.activityId).replace(/\s+/g, ' ').trim());
}

interface Options {
  /** Reads the history and the open tasks again. */
  refresh: () => void;
  /** Called once when the last running automatic step has finished. */
  onSettled?: () => void;
  enabled: boolean;
}

/**
 * Follows a live instance through its automatic steps. The page reads the
 * history once after a task is completed, usually before the engine's worker
 * has picked up the next automatic step; without this it showed that step as
 * running, and no next task, until the page was refreshed.
 *
 * While an automatic step runs it calls `refresh` every POLL_INTERVAL_MS, for
 * at most POLL_LIMIT_MS per step, and it also refreshes when the window gets
 * focus again.
 */
export function useFollowAutomaticSteps(
  history: ActivityHistoryItem[] | null,
  { refresh, onSettled, enabled }: Options
): { busy: string[]; timedOut: boolean } {
  const busy = enabled ? runningAutomaticSteps(history) : [];
  const busyKey = busy.join('\n');
  const [timedOutKey, setTimedOutKey] = useState<string | null>(null);

  const refreshRef = useRef(refresh);
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    refreshRef.current = refresh;
    onSettledRef.current = onSettled;
  });

  useEffect(() => {
    if (!busyKey) return;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      if (ticks > POLL_LIMIT_MS / POLL_INTERVAL_MS) {
        clearInterval(timer);
        setTimedOutKey(busyKey);
        return;
      }
      refreshRef.current();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [busyKey]);

  const previousKey = useRef(busyKey);
  useEffect(() => {
    if (previousKey.current && !busyKey) onSettledRef.current?.();
    previousKey.current = busyKey;
  }, [busyKey]);

  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => refreshRef.current();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [enabled]);

  return { busy, timedOut: !!busyKey && timedOutKey === busyKey };
}
