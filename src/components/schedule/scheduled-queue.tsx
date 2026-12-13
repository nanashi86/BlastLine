"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/components/composer/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { JobStatus, JobSummary } from "@/lib/schedule/store";
import { formatInZone } from "@/lib/schedule/time";
import { cn, formatCount } from "@/lib/utils";
import { ScheduleForm, timingIsReady, type ScheduleTiming } from "./schedule-form";

const REFRESH_MS = 10_000;

const STATUS: Record<JobStatus, { label: string; className: string }> = {
  active: { label: "Scheduled", className: "bg-brand-soft" },
  paused: { label: "Paused", className: "bg-danger-soft text-danger" },
  completed: { label: "Finished", className: "bg-canvas text-muted" },
  canceled: { label: "Canceled", className: "bg-canvas text-muted" },
};

async function patch(id: string, body: object) {
  const response = await fetch(`/api/schedules/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "That change was not saved.");
}

function EditDialog({ job, onClose, onSaved }: { job: JobSummary; onClose: () => void; onSaved: () => void }) {
  const [timing, setTiming] = useState<ScheduleTiming>({ rule: job.rule, time: job.sendTime, timeZone: job.timeZone });
  const [error, setError] = useState("");
  const save = async () => {
    try {
      await patch(job.id, timing);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That change was not saved.");
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md gap-3 overflow-auto p-5">
        <div className="grid gap-0.5 pr-8">
          <DialogTitle>Edit schedule</DialogTitle>
          <DialogDescription>{job.name}. Sends already made stay in Sent history.</DialogDescription>
        </div>
        <ScheduleForm value={timing} onChange={setTiming} />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!timingIsReady(timing)} onClick={() => void save()}>Save schedule</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ScheduledQueue() {
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [editing, setEditing] = useState<JobSummary | null>(null);
  const [canceling, setCanceling] = useState<JobSummary | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setJobs((await api<{ jobs: JobSummary[] }>("/api/schedules")).jobs);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The queue could not be loaded.");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (job: JobSummary, action: "pause" | "resume" | "cancel") => {
    setError("");
    try {
      await patch(job.id, { action });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That change was not saved.");
    }
    await load();
  };

  return (
    <>
      {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[960px] text-left text-sm">
          <thead className="border-b border-line bg-canvas text-[13px] text-muted">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">Campaign Name</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Mode</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Target Send Date/Time</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Linked List/Report</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {jobs?.map((job) => {
              const ended = job.status === "canceled" || job.status === "completed";
              return (
                <tr key={job.id} className="border-b border-line align-top last:border-0">
                  <td className="max-w-[240px] px-4 py-3">
                    <span className="block truncate font-medium" title={job.name}>{job.name}</span>
                    {job.subject !== job.name && <span className="block truncate text-[13px] text-muted">{job.subject}</span>}
                  </td>
                  <td className="px-3 py-3">{job.mode === "fax" ? "Fax" : "Email"}</td>
                  <td className="px-3 py-3">
                    {job.nextRunAt ? formatInZone(job.nextRunAt, job.timeZone) : <span className="text-muted">Nothing left to send</span>}
                    {job.total > 1 && <span className="block text-[13px] text-muted">{formatCount(job.sent)} of {formatCount(job.total)} sends made</span>}
                  </td>
                  <td className="max-w-[220px] px-3 py-3">
                    <span className="block truncate" title={job.audience.label}>{job.audience.label}</span>
                    <span className="block text-[13px] text-muted">{job.audience.kind === "static" ? "Fixed list" : "Read fresh at each send"}</span>
                  </td>
                  <td className="max-w-[220px] px-3 py-3">
                    <span className={cn("rounded px-1.5 py-0.5 text-[13px] font-medium", STATUS[job.status].className)}>{STATUS[job.status].label}</span>
                    {job.problem && <span className="mt-1 block text-[13px] text-danger">{job.problem}</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    {!ended && (
                      <span className="inline-flex gap-1">
                        {job.status === "paused"
                          ? <Button size="sm" onClick={() => void act(job, "resume")}>Resume</Button>
                          : <Button size="sm" onClick={() => void act(job, "pause")}>Pause</Button>}
                        <Button size="sm" onClick={() => setEditing(job)}>Edit Schedule</Button>
                        <Button size="sm" variant="ghost" onClick={() => setCanceling(job)}>Cancel Job</Button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {jobs?.length === 0 && <p className="px-4 py-12 text-center text-sm text-muted">Nothing scheduled. <Link href="/" className="text-link underline">Schedule a send</Link>.</p>}
      </div>

      {editing && <EditDialog key={editing.id} job={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
      <Dialog open={Boolean(canceling)} onOpenChange={(open) => { if (!open) setCanceling(null); }}>
        <DialogContent className="gap-4 p-6">
          <div className="grid gap-1 pr-6">
            <DialogTitle>Cancel this job?</DialogTitle>
            <DialogDescription>{canceling?.name}. Sends still to come won't go out. This can't be undone.</DialogDescription>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCanceling(null)}>Keep job</Button>
            <Button variant="danger" onClick={() => { if (canceling) void act(canceling, "cancel"); setCanceling(null); }}>Cancel job</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
