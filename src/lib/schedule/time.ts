import { daysBetween, isCalendarDate, localDate } from "@/lib/countdown";

/** Schedule dates and time zones. Safe to import from the browser and the server. */

export const TIME_ZONES = [
  { value: "America/New_York", label: "US Eastern" },
  { value: "America/Chicago", label: "US Central" },
  { value: "America/Denver", label: "US Mountain" },
  { value: "America/Phoenix", label: "Arizona" },
  { value: "America/Los_Angeles", label: "US Pacific" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
  { value: "UTC", label: "UTC" },
];

export const MAX_OCCURRENCES = 60;

export type ScheduleRule =
  | { kind: "dates"; dates: string[] }
  | { kind: "interval"; start: string; everyDays: number; count: number; skipWeekends: boolean };

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

/** The dates a rule covers, sorted and without repeats. */
export function ruleDates(rule: ScheduleRule): string[] {
  if (rule.kind === "dates") return [...new Set(rule.dates)].filter(isCalendarDate).sort();
  if (!isCalendarDate(rule.start)) return [];
  const dates: string[] = [];
  const step = Math.max(1, Math.floor(rule.everyDays));
  const count = Math.min(Math.max(0, Math.floor(rule.count)), MAX_OCCURRENCES);
  // Skipped weekends don't use up a send. The limit only guards against a loop with no end.
  for (let day = 0, guard = 0; dates.length < count && guard < 1000; day += step, guard += 1) {
    const date = addDays(rule.start, day);
    if (!rule.skipWeekends || !isWeekend(date)) dates.push(date);
  }
  return dates;
}

function zoneOffsetMs(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date(instant));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second")) - instant;
}

/** The moment a wall-clock time happens in a time zone, following daylight saving on that date. */
export function zonedTimeToUtc(date: string, time: string, timeZone: string) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const first = wall - zoneOffsetMs(wall, timeZone);
  return wall - zoneOffsetMs(first, timeZone);
}

export const ruleInstants = (rule: ScheduleRule, time: string, timeZone: string) =>
  ruleDates(rule).map((date) => zonedTimeToUtc(date, time, timeZone));

export const isValidTimeZone = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};

export const formatInZone = (instant: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(instant);

export { daysBetween, localDate };
