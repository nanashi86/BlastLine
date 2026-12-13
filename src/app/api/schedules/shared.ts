import { z } from "zod";
import { isCalendarDate } from "@/lib/countdown";
import { isValidTimeZone, MAX_OCCURRENCES, ruleInstants, type ScheduleRule } from "@/lib/schedule/time";

export const timingSchema = z.object({
  rule: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("dates"), dates: z.array(z.string().refine(isCalendarDate, "Choose a valid date.")) }),
    z.object({
      kind: z.literal("interval"),
      start: z.string().refine(isCalendarDate, "Choose a start date."),
      everyDays: z.number().int().min(1, "Send at least every 1 day."),
      count: z.number().int().min(1, "Add at least one send."),
      skipWeekends: z.boolean(),
    }),
  ]),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a send time."),
  timeZone: z.string().refine(isValidTimeZone, "Choose a time zone."),
});

export class TimingRejected extends Error {}

/** The future send moments for a schedule. Past dates are never queued. */
export function futureInstants(rule: ScheduleRule, time: string, timeZone: string, now = Date.now()) {
  const instants = ruleInstants(rule, time, timeZone).filter((instant) => instant > now);
  if (instants.length === 0) throw new TimingRejected("Choose at least one date and time in the future.");
  if (instants.length > MAX_OCCURRENCES) throw new TimingRejected(`One schedule can hold up to ${MAX_OCCURRENCES} sends.`);
  return instants;
}
