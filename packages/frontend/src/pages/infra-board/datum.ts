/** Dates as the board writes them. */
export const MAANDEN = [
  'jan',
  'feb',
  'mrt',
  'apr',
  'mei',
  'jun',
  'jul',
  'aug',
  'sep',
  'okt',
  'nov',
  'dec',
];

/** '3 jun 2026'. */
export const datum = (d: Date): string =>
  `${d.getDate()} ${MAANDEN[d.getMonth()]} ${d.getFullYear()}`;

/** 'jun 2026'. */
export const maandJaar = (d: Date): string => `${MAANDEN[d.getMonth()]} ${d.getFullYear()}`;

const KLOK = new Intl.DateTimeFormat('nl-NL', {
  timeZone: 'Europe/Amsterdam',
  hour: '2-digit',
  minute: '2-digit',
});
/** '16:12', Dutch time. */
export const tijd = (instant: string): string => KLOK.format(new Date(instant));
