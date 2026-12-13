/** Countdown tags such as {{DaysUntil:2026-11-20}}. Safe to import from the browser and the server. */

export const DEFAULT_TIME_ZONE = "America/Chicago";

const COUNTDOWN_TAG = /\{\{\s*(?:DaysUntil|Countdown)\s*:\s*([^{}]*?)\s*\}\}/g;
const DAY_MS = 86_400_000;

export const isCalendarDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
};

/** The calendar date at this moment in a time zone, as YYYY-MM-DD. */
export function localDate(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export function countdownPhrase(days: number) {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** Replaces countdown tags using the send date. A malformed date stays visible so validation can catch it. */
export function resolveCountdownTags(source: string, now = new Date(), timeZone = DEFAULT_TIME_ZONE) {
  if (!source.includes("{{")) return source;
  const today = localDate(now, timeZone);
  return source.replace(COUNTDOWN_TAG, (match, date: string) => (isCalendarDate(date) ? countdownPhrase(daysBetween(today, date)) : match));
}

export const invalidCountdownTags = (source: string) =>
  [...source.matchAll(COUNTDOWN_TAG)].filter((match) => !isCalendarDate(match[1])).map((match) => match[0].slice(2, -2).trim());
