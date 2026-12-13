import { randomUUID } from "node:crypto";
import type { DB } from "@/lib/db";
import type { ScheduleRule } from "./time";

export type JobStatus = "active" | "paused" | "canceled" | "completed";
export type RunStatus = "pending" | "running" | "sent" | "missed" | "failed" | "canceled";
export type ScheduleMode = "email" | "fax";
export type AudienceKind = "static" | "list" | "salesforce-campaign" | "salesforce-report";

export interface LinkedAudience {
  kind: AudienceKind;
  /** The list, Campaign, or Report to read when a send starts. Empty for a static audience. */
  sourceId?: string;
  label: string;
}

export interface JobRow {
  id: string;
  mode: ScheduleMode;
  name: string;
  subject: string;
  payload: unknown;
  audience: LinkedAudience;
  rule: ScheduleRule;
  sendTime: string;
  timeZone: string;
  status: JobStatus;
  createdAt: number;
}

export interface RunRow {
  id: number;
  jobId: string;
  runAt: number;
  status: RunStatus;
  blastId: string | null;
  detail: string | null;
}

export interface JobSummary extends Omit<JobRow, "payload"> {
  nextRunAt: number | null;
  total: number;
  sent: number;
  /** The most recent run that needs attention. */
  problem: string | null;
}

type RawJob = Record<string, unknown>;

const toJob = (row: RawJob): JobRow => ({
  id: row.id as string,
  mode: row.mode as ScheduleMode,
  name: row.name as string,
  subject: row.subject as string,
  payload: JSON.parse(row.payload_json as string),
  audience: JSON.parse(row.audience_json as string),
  rule: JSON.parse(row.rule_json as string),
  sendTime: row.send_time as string,
  timeZone: row.time_zone as string,
  status: row.status as JobStatus,
  createdAt: row.created_at as number,
});

const toRun = (row: RawJob): RunRow => ({
  id: row.id as number,
  jobId: row.job_id as string,
  runAt: row.run_at as number,
  status: row.status as RunStatus,
  blastId: row.blast_id as string | null,
  detail: row.detail as string | null,
});

export class ScheduleStore {
  constructor(private readonly db: DB) {}

  createJob(input: Omit<JobRow, "id" | "status" | "createdAt">, instants: number[]) {
    const id = randomUUID();
    this.db.transaction(() => {
      this.db.prepare(
        `INSERT INTO scheduled_jobs (id, mode, name, subject, payload_json, audience_json, rule_json, send_time, time_zone, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      ).run(id, input.mode, input.name, input.subject, JSON.stringify(input.payload), JSON.stringify(input.audience), JSON.stringify(input.rule), input.sendTime, input.timeZone, Date.now());
      this.addRuns(id, instants);
    })();
    return id;
  }

  private addRuns(jobId: string, instants: number[]) {
    const insert = this.db.prepare("INSERT OR IGNORE INTO scheduled_runs (job_id, run_at, status) VALUES (?, ?, 'pending')");
    for (const instant of instants) insert.run(jobId, instant);
  }

  getJob(id: string) {
    const row = this.db.prepare("SELECT * FROM scheduled_jobs WHERE id = ?").get(id) as RawJob | undefined;
    return row ? toJob(row) : null;
  }

  listJobs(): JobSummary[] {
    const rows = this.db.prepare("SELECT * FROM scheduled_jobs ORDER BY created_at DESC").all() as RawJob[];
    const runsOf = this.db.prepare("SELECT * FROM scheduled_runs WHERE job_id = ? ORDER BY run_at");
    const summaries = rows.map((raw) => {
      const { payload: _payload, ...job } = toJob(raw);
      const all = (runsOf.all(job.id) as RawJob[]).map(toRun);
      const live = all.filter((run) => run.status !== "canceled");
      const problem = [...all].reverse().find((run) => run.status === "failed" || run.status === "missed");
      return {
        ...job,
        nextRunAt: all.find((run) => run.status === "pending")?.runAt ?? null,
        total: live.length,
        sent: live.filter((run) => run.status === "sent").length,
        problem: problem ? problem.detail : null,
      };
    });
    // Soonest first, with finished work after anything still to come.
    return summaries.sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity) || b.createdAt - a.createdAt);
  }

  setStatus(id: string, status: JobStatus) {
    this.db.prepare("UPDATE scheduled_jobs SET status = ? WHERE id = ?").run(status, id);
  }

  cancelJob(id: string) {
    this.db.transaction(() => {
      this.db.prepare("UPDATE scheduled_runs SET status = 'canceled', detail = 'Canceled' WHERE job_id = ? AND status = 'pending'").run(id);
      this.setStatus(id, "canceled");
    })();
  }

  /** Swaps every send still to come. Sends already made stay in the record. */
  reschedule(id: string, change: { rule: ScheduleRule; sendTime: string; timeZone: string }, instants: number[]) {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM scheduled_runs WHERE job_id = ? AND status = 'pending'").run(id);
      this.db.prepare("UPDATE scheduled_jobs SET rule_json = ?, send_time = ?, time_zone = ? WHERE id = ?")
        .run(JSON.stringify(change.rule), change.sendTime, change.timeZone, id);
      this.addRuns(id, instants);
    })();
  }

  dueRuns(now: number) {
    const rows = this.db.prepare(
      `SELECT r.* FROM scheduled_runs r JOIN scheduled_jobs j ON j.id = r.job_id
       WHERE r.status = 'pending' AND j.status = 'active' AND r.run_at <= ? ORDER BY r.run_at`,
    ).all(now) as RawJob[];
    return rows.map(toRun);
  }

  /** True for only one caller, which is what stops a send from going out twice. */
  claimRun(id: number) {
    return this.db.prepare("UPDATE scheduled_runs SET status = 'running' WHERE id = ? AND status = 'pending'").run(id).changes === 1;
  }

  finishRun(id: number, status: RunStatus, result: { blastId?: string; detail?: string }) {
    this.db.prepare("UPDATE scheduled_runs SET status = ?, blast_id = ?, detail = ? WHERE id = ?").run(status, result.blastId ?? null, result.detail ?? null, id);
  }

  markCompletedIfDone(jobId: string) {
    this.db.prepare(
      `UPDATE scheduled_jobs SET status = 'completed' WHERE id = ? AND status = 'active'
       AND NOT EXISTS (SELECT 1 FROM scheduled_runs WHERE job_id = ? AND status IN ('pending', 'running'))`,
    ).run(jobId, jobId);
  }

  /** A run left mid-start by a crash may or may not have queued, so it is flagged and never repeated. */
  recoverInterrupted() {
    const rows = this.db.prepare("SELECT * FROM scheduled_runs WHERE status = 'running'").all() as RawJob[];
    for (const run of rows.map(toRun)) {
      this.finishRun(run.id, "failed", { detail: "The server restarted while this send was starting. Check Sent history." });
      this.markCompletedIfDone(run.jobId);
    }
  }
}
