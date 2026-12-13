"use client";

import { AlertTriangle, CheckCircle2, Send } from "lucide-react";
import { useState } from "react";
import { DispatchChoice, type AudienceSource } from "@/components/schedule/dispatch-choice";
import type { ScheduleTiming } from "@/components/schedule/schedule-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { LinkedAudience } from "@/lib/schedule/store";
import { cn, formatCount, plural } from "@/lib/utils";
import type { BlastState } from "./api";

function duration(seconds: number) {
  if (seconds < 60) return "under a minute";
  const minutes = Math.ceil(seconds / 60);
  return `about ${plural(minutes, "minute")}`;
}

export function SendPanel({ blockers, warnings, count, subject, from, campaign, emailsPerSecond, isReal, sending, error, onSend, audienceLabel, source, onSchedule }: {
  blockers: string[];
  warnings: string[];
  count: number;
  subject: string;
  from: string;
  campaign: string;
  emailsPerSecond: number;
  isReal: boolean;
  sending: boolean;
  error: string;
  onSend: () => void;
  audienceLabel: string;
  source?: AudienceSource;
  onSchedule: (timing: ScheduleTiming, audience: LinkedAudience) => Promise<{ sends: number }>;
}) {
  const [confirming, setConfirming] = useState(false);
  const ready = blockers.length === 0 && count > 0;

  return (
    <section aria-label="Send" className="pt-5">
      {blockers.length > 0 && (
        <ul className="mb-3 grid gap-1 text-sm text-muted">
          {blockers.map((item) => <li key={item}>{item}</li>)}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="mb-3 grid gap-1.5 text-sm">
          {warnings.map((item) => (
            <li key={item} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#a16207] dark:text-[#f5b84a]" />{item}</li>
          ))}
        </ul>
      )}
      <DispatchChoice
        ready={ready}
        audienceLabel={audienceLabel}
        source={source}
        sendsLabel={`${subject}, to ${plural(count, "person", "people")} right now. Unsubscribes are checked again at each send.`}
        onSchedule={onSchedule}
        sendButton={(
          <Button variant="send" size="lg" className="w-full" disabled={!ready || sending} onClick={() => setConfirming(true)}>
            <Send /> {count > 0 ? `Send to ${formatCount(count)}` : "Send"}
          </Button>
        )}
      />
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="gap-4 p-6">
          <div className="grid gap-1 pr-6">
            <DialogTitle>Send to {plural(count, "person", "people")}?</DialogTitle>
            <DialogDescription>
              {isReal ? "This can be stopped partway, but sent emails can't be recalled." : "The mock sender is on, so no real email will go out."}
            </DialogDescription>
          </div>
          <dl className="grid grid-cols-[84px_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">Subject</dt><dd className="truncate">{subject}</dd>
            <dt className="text-muted">From</dt><dd className="truncate">{from}</dd>
            <dt className="text-muted">Campaign</dt><dd className="truncate">{campaign || "None"}</dd>
            <dt className="text-muted">Takes</dt><dd>{duration(count / Math.max(emailsPerSecond, 1))}</dd>
          </dl>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirming(false)}>Keep editing</Button>
            <Button variant="send" onClick={() => { setConfirming(false); onSend(); }}>Send now</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function ProgressPanel({ blast, onAction, onNewEmail }: {
  blast: BlastState;
  onAction: (action: "cancel" | "resume" | "retry-failed") => void;
  onNewEmail: () => void;
}) {
  const done = blast.status === "completed";
  const active = blast.status === "sending" || blast.status === "queued";

  return (
    <section aria-label="Send progress" aria-live="polite">
      <div className="flex items-baseline gap-2">
        {done && blast.failed === 0 && <CheckCircle2 className="size-5 self-center text-success" />}
        <h2 className="text-[15px] font-semibold">
          {active && "Sending"}
          {done && (blast.failed ? "Finished with failures" : "Sent")}
          {blast.status === "paused" && "Paused"}
          {blast.status === "canceled" && "Canceled"}
        </h2>
      </div>
      <p className="mt-1 text-[28px] font-semibold leading-tight">
        {formatCount(blast.sent)}<span className="text-base font-normal text-muted"> of {formatCount(blast.total)}</span>
      </p>
      <p className={cn("mt-1 text-sm", blast.failed > 0 ? "text-danger" : "text-muted")}>Failed: {formatCount(blast.failed)}</p>
      {blast.canceled > 0 && <p className="mt-1 text-sm text-muted">{formatCount(blast.canceled)} not sent</p>}
      {blast.error && <p role="alert" className="mt-2 text-sm text-danger">{blast.error}</p>}
      {blast.failures.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted">See failed addresses</summary>
          <ul className="mt-1 grid max-h-40 gap-1 overflow-auto">
            {blast.failures.map((f) => <li key={f.email} className="truncate" title={f.error}>{f.email}: {f.error}</li>)}
          </ul>
        </details>
      )}
      <div className={cn("mt-3 flex flex-wrap gap-2", active && "justify-start")}>
        {active && <Button onClick={() => onAction("cancel")}>Stop sending</Button>}
        {blast.status === "paused" && <Button variant="primary" onClick={() => onAction("resume")}>Resume</Button>}
        {blast.status === "paused" && <Button onClick={() => onAction("cancel")}>Cancel the rest</Button>}
        {done && blast.failed > 0 && <Button variant="primary" onClick={() => onAction("retry-failed")}>Retry {plural(blast.failed, "failure")}</Button>}
        {(done || blast.status === "canceled") && <Button onClick={onNewEmail}>New email</Button>}
      </div>
    </section>
  );
}
