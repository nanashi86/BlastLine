"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DEFAULT_TIME_ZONE } from "@/lib/countdown";
import { addDays, formatInZone, localDate, MAX_OCCURRENCES, ruleInstants, TIME_ZONES, type ScheduleRule } from "@/lib/schedule/time";
import { cn, plural } from "@/lib/utils";

export interface ScheduleTiming {
  rule: ScheduleRule;
  time: string;
  timeZone: string;
}

export const defaultTiming = (preferences?: { timeZone: string; sendTime: string }): ScheduleTiming => ({
  rule: { kind: "dates", dates: [] },
  time: preferences?.sendTime || "09:00",
  timeZone: preferences?.timeZone || DEFAULT_TIME_ZONE,
});

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function monthGrid(month: string) {
  const first = `${month}-01`;
  const lead = new Date(`${first}T00:00:00Z`).getUTCDay();
  const days: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let date = first; date.startsWith(month); date = addDays(date, 1)) days.push(date);
  return days;
}

function shiftMonth(month: string, by: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 7);
}

function Calendar({ dates, today, onChange }: { dates: string[]; today: string; onChange: (dates: string[]) => void }) {
  const [month, setMonth] = useState((dates[0] ?? today).slice(0, 7));
  const grid = monthGrid(month);
  const picked = new Set(dates);
  const toggle = (date: string) => {
    const next = new Set(picked);
    if (next.has(date)) next.delete(date);
    else next.add(date);
    onChange([...next].sort());
  };
  // A weekday heading selects that day across the month, which makes Mon/Wed/Fri two clicks.
  const toggleWeekday = (weekday: number) => {
    const column = grid.filter((date, index): date is string => Boolean(date) && index % 7 === weekday && (date as string) >= today);
    const allOn = column.length > 0 && column.every((date) => picked.has(date));
    const next = new Set(picked);
    for (const date of column) {
      if (allOn) next.delete(date);
      else next.add(date);
    }
    onChange([...next].sort());
  };
  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <Button size="icon" variant="ghost" aria-label="Previous month" disabled={month <= today.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft /></Button>
        <p aria-live="polite" className="text-sm font-medium">{title}</p>
        <Button size="icon" variant="ghost" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight /></Button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map((day, index) => (
          <button key={day} type="button" title={`Select every ${day} this month`} onClick={() => toggleWeekday(index)} className="rounded py-1 text-[13px] text-muted hover:bg-brand-soft">{day}</button>
        ))}
        {grid.map((date, index) => {
          if (!date) return <span key={`gap-${index}`} />;
          const past = date < today;
          const on = picked.has(date);
          return (
            <button
              key={date}
              type="button"
              disabled={past}
              aria-pressed={on}
              aria-label={date}
              onClick={() => toggle(date)}
              className={cn("h-9 rounded text-sm", on ? "bg-brand font-medium text-on-brand" : "hover:bg-brand-soft", past && "text-[#aab1bd] dark:text-[#4b525c] hover:bg-transparent", date === today && !on && "shadow-[inset_0_0_0_1px_var(--color-brand)]")}
            >
              {Number(date.slice(-2))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ScheduleForm({ value, onChange }: { value: ScheduleTiming; onChange: (value: ScheduleTiming) => void }) {
  const today = localDate(new Date(), value.timeZone);
  const [interval, setInterval] = useState(() => (value.rule.kind === "interval" ? value.rule : { kind: "interval" as const, start: addDays(today, 1), everyDays: 1, count: 10, skipWeekends: false }));
  const [dates, setDates] = useState(() => (value.rule.kind === "dates" ? value.rule.dates : []));
  const setRule = (rule: ScheduleRule) => onChange({ ...value, rule });
  const updateInterval = (change: Partial<typeof interval>) => {
    const next = { ...interval, ...change };
    setInterval(next);
    setRule(next);
  };

  const instants = ruleInstants(value.rule, value.time, value.timeZone).filter((instant) => instant > Date.now());

  return (
    <div className="grid gap-3">
      <div role="group" aria-label="How to choose dates" className="grid grid-cols-2 rounded-md bg-canvas p-0.5">
        {([["dates", "Pick dates"], ["interval", "Every X days"]] as const).map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            aria-pressed={value.rule.kind === kind}
            onClick={() => setRule(kind === "dates" ? { kind, dates } : interval)}
            className={cn("h-8 rounded text-sm", value.rule.kind === kind ? "bg-surface font-medium shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:text-ink")}
          >
            {label}
          </button>
        ))}
      </div>

      {value.rule.kind === "dates" ? (
        <Calendar dates={dates} today={today} onChange={(next) => { setDates(next); setRule({ kind: "dates", dates: next }); }} />
      ) : (
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="grid gap-1 text-sm">Starting
            <Input type="date" min={today} value={interval.start} onChange={(e) => updateInterval({ start: e.target.value })} />
          </label>
          <label className="grid gap-1 text-sm">Every X days
            <Input type="number" min={1} max={365} value={interval.everyDays} onChange={(e) => updateInterval({ everyDays: Number(e.target.value) })} />
          </label>
          <label className="grid gap-1 text-sm">Number of sends
            <Input type="number" min={1} max={MAX_OCCURRENCES} value={interval.count} onChange={(e) => updateInterval({ count: Number(e.target.value) })} />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-3">
            <input type="checkbox" className="size-4 accent-brand" checked={interval.skipWeekends} onChange={(e) => updateInterval({ skipWeekends: e.target.checked })} />
            Skip weekends
          </label>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Send time
          <Input type="time" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
        </label>
        <div className="grid gap-1 text-sm">Time zone
          <Select label="Time zone" value={value.timeZone} onChange={(timeZone) => onChange({ ...value, timeZone })} options={TIME_ZONES} />
        </div>
      </div>

      <p role="status" className="text-sm text-muted">
        {instants.length === 0 && "Choose at least one date and time in the future."}
        {instants.length === 1 && `One send on ${formatInZone(instants[0], value.timeZone)}.`}
        {instants.length > 1 && `${plural(instants.length, "send")}, from ${formatInZone(instants[0], value.timeZone)} to ${formatInZone(instants[instants.length - 1], value.timeZone)}.`}
      </p>
    </div>
  );
}

export const timingIsReady = (timing: ScheduleTiming) =>
  Boolean(timing.time) && ruleInstants(timing.rule, timing.time, timing.timeZone).some((instant) => instant > Date.now());
