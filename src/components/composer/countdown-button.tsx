"use client";

import { CalendarClock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePreferences } from "@/components/branding-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { countdownPhrase, DEFAULT_TIME_ZONE, daysBetween, isCalendarDate, localDate } from "@/lib/countdown";

/** Picks a milestone date and inserts a tag that becomes "in 5 days" when sent. */
export function CountdownButton({ onInsert, className }: { onInsert: (tag: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const preferences = usePreferences();
  const valid = isCalendarDate(date);
  return (
    <span ref={box} className="relative inline-flex">
      <button
        type="button"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
        className={className ?? "flex items-center gap-1 rounded bg-canvas px-1.5 py-0.5 text-[13px] font-medium hover:bg-line [&_svg]:size-3.5"}
      >
        <CalendarClock /> Countdown
      </button>
      {open && (
        <span className="absolute left-0 top-full z-30 mt-1 grid w-60 gap-2 rounded-md border border-line bg-surface p-3 shadow-lg">
          <label className="grid gap-1 text-[13px] font-medium">
            Milestone date
            <Input type="date" aria-label="Milestone date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {valid && <span className="text-[13px] text-muted">If sent today, this reads "{countdownPhrase(daysBetween(localDate(new Date(), preferences.timeZone || DEFAULT_TIME_ZONE), date))}".</span>}
          <Button size="sm" variant="primary" disabled={!valid} onClick={() => { onInsert(`{{DaysUntil:${date}}}`); setOpen(false); setDate(""); }}>Insert countdown</Button>
        </span>
      )}
    </span>
  );
}
