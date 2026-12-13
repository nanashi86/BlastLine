"use client";

import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { usePreferences } from "@/components/branding-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import type { AudienceKind, LinkedAudience } from "@/lib/schedule/store";
import { cn, plural } from "@/lib/utils";
import { defaultTiming, ScheduleForm, timingIsReady, type ScheduleTiming } from "./schedule-form";

export interface AudienceSource {
  kind: Exclude<AudienceKind, "static">;
  sourceId: string;
}

const LINK_LABELS: Record<AudienceSource["kind"], string> = {
  list: "Use the saved list as it is at each send",
  "salesforce-campaign": "Re-fetch this Salesforce Campaign at each send",
  "salesforce-report": "Re-fetch this Salesforce Report at each send",
};

export function DispatchChoice({ sendButton, ready, audienceLabel, source, sendsLabel, onSchedule }: {
  sendButton: ReactNode;
  ready: boolean;
  audienceLabel: string;
  source?: AudienceSource;
  sendsLabel: string;
  onSchedule: (timing: ScheduleTiming, audience: LinkedAudience) => Promise<{ sends: number }>;
}) {
  const [open, setOpen] = useState(false);
  const preferences = usePreferences();
  const [timing, setTiming] = useState(() => defaultTiming(preferences));
  const [link, setLink] = useState<string>("linked");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const linked = Boolean(source) && link === "linked";

  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      const audience: LinkedAudience = linked && source ? { ...source, label: audienceLabel } : { kind: "static", label: audienceLabel };
      const { sends } = await onSchedule(timing, audience);
      setDone(`Scheduled ${plural(sends, "send")}.`);
      setOpen(false);
      setTiming(defaultTiming(preferences));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That schedule was not saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-2">
      {sendButton}
      <button
        type="button"
        disabled={!ready}
        onClick={() => { setDone(""); setError(""); setOpen(true); }}
        className="mx-auto flex items-center gap-1.5 rounded px-2 py-1 text-sm text-link hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline [&_svg]:size-4"
      >
        <CalendarClock aria-hidden /> Schedule for later or recurring
      </button>
      {done && <p role="status" className="text-sm text-success">{done} <Link href="/history?view=queue" className="underline">Open Scheduled Queue</Link></p>}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md gap-3 overflow-auto p-5">
          <div className="grid gap-0.5 pr-8">
            <DialogTitle>Schedule dispatch</DialogTitle>
            <DialogDescription>{sendsLabel}</DialogDescription>
          </div>
          <ScheduleForm value={timing} onChange={setTiming} />
          <div className="grid gap-1 text-sm">
            Audience
            {source ? (
              <Select
                label="Audience"
                value={link}
                onChange={setLink}
                options={[{ value: "linked", label: LINK_LABELS[source.kind] }, { value: "static", label: "Keep the list exactly as it is now" }]}
              />
            ) : (
              <p className="text-muted">{audienceLabel}, exactly as it is now.</p>
            )}
            {linked && <p className="text-[13px] text-muted">Edits you made in this window won't carry over, because the list is read fresh each time.</p>}
          </div>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={saving || !timingIsReady(timing)} onClick={() => void submit()}>{saving ? "Saving" : "Schedule"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
