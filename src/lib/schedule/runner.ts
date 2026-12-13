import type { JobRow, RunRow, ScheduleStore } from "./store";

const CHECK_EVERY_MS = 15_000;
/** A send this late waits for a person. Nobody expects a 9 AM blast to land at 5 PM. */
export const LATE_LIMIT_MS = 60 * 60 * 1000;

export type FireJob = (job: JobRow, now: Date) => Promise<{ blastId: string }>;

/** Starts scheduled sends when they come due. Sending itself stays with the normal queues. */
export class ScheduleRunner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private checking = false;

  /** `background` runs after each check, for work like campaign write-back. It must not throw. */
  constructor(private readonly store: ScheduleStore, private readonly fire: FireJob, private readonly background?: () => Promise<unknown>) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
    this.timer.unref?.();
    void this.check();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Never throws. A bad tick is logged and the next one tries again, so the server stays up. */
  async check(now = Date.now()) {
    if (this.checking) return;
    this.checking = true;
    try {
      for (const run of this.store.dueRuns(now)) {
        try {
          await this.runOne(run, now);
        } catch (error) {
          console.warn(`[BlastLine] Scheduled send ${run.id} could not be recorded:`, error instanceof Error ? error.message : error);
        }
      }
    } catch (error) {
      console.warn("[BlastLine] Scheduler check skipped:", error instanceof Error ? error.message : error);
    } finally {
      this.checking = false;
    }
    if (this.background) await this.background().catch(() => undefined);
  }

  private async runOne(run: RunRow, now: number) {
    if (!this.store.claimRun(run.id)) return;
    const job = this.store.getJob(run.jobId);
    if (!job) return;
    if (now - run.runAt > LATE_LIMIT_MS) {
      this.store.finishRun(run.id, "missed", { detail: "Skipped because the server was off or the job was paused at send time." });
    } else {
      try {
        const { blastId } = await this.fire(job, new Date(now));
        this.store.finishRun(run.id, "sent", { blastId });
      } catch (error) {
        this.store.finishRun(run.id, "failed", { detail: error instanceof Error ? error.message : "The send did not start." });
      }
    }
    this.store.markCompletedIfDone(job.id);
  }
}
