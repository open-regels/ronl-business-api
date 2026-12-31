/** Sorting of the board's tables. */
export interface SortState<K extends string> {
  key: K;
  asc: boolean;
}

/** Another column starts ascending; the same one turns around. */
export const flip = <K extends string>(s: SortState<K>, key: K): SortState<K> =>
  s.key === key ? { key, asc: !s.asc } : { key, asc: true };
