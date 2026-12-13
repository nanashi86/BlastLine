import type { DB } from "@/lib/db";
import { attributionSummary, recordCampaignAttribution, type AttributionRecipient } from "./attribution";
import { salesforceWriteApi } from "./index";
import { SalesforceRequestError, type SalesforceWriteApi } from "./oauth";

export type AttributionMode = "email" | "fax";
export type AttributionState = "pending" | "running" | "done" | "failed" | "skipped";

export interface AttributionRow {
  mode: AttributionMode;
  blastId: string;
  campaignId: string;
  campaignName: string;
  status: AttributionState;
  summary: string | null;
  attempts: number;
  updatedAt: number;
}

/** The member status a finished send writes. */
export const SENT_STATUS = "Sent";
const MAX_ATTEMPTS = 5;
/** Waits longer after each failed try: 1, 2, 4, 8 minutes. */
const backoffMs = (attempts: number) => (attempts ? 60_000 * 2 ** (attempts - 1) : 0);

const SELECT = `SELECT mode, blast_id AS blastId, campaign_id AS campaignId, campaign_name AS campaignName, status, summary,
  attempts, updated_at AS updatedAt FROM campaign_attributions`;

export class AttributionStore {
  constructor(private readonly db: DB) {}

  /** Called when a linked send is queued. Write-back waits until the send finishes. */
  create(mode: AttributionMode, blastId: string, campaignId: string, campaignName: string, now = Date.now()) {
    this.db
      .prepare(
        `INSERT INTO campaign_attributions (mode, blast_id, campaign_id, campaign_name, status, summary, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?) ON CONFLICT(mode, blast_id) DO NOTHING`,
      )
      .run(mode, blastId, campaignId, campaignName, `Linked to Campaign: ${campaignName} | Writes back when the send finishes`, now, now);
  }

  get(mode: AttributionMode, blastId: string) {
    return this.db.prepare(`${SELECT} WHERE mode = ? AND blast_id = ?`).get(mode, blastId) as AttributionRow | undefined;
  }

  /** Pending write-backs whose send has finished and whose wait after a failure is over. */
  due(now = Date.now()) {
    const rows = this.db
      .prepare(
        `${SELECT} a WHERE a.status = 'pending' AND (
           (a.mode = 'email' AND EXISTS (SELECT 1 FROM blasts b WHERE b.id = a.blast_id AND b.status IN ('completed', 'canceled')))
           OR (a.mode = 'fax' AND EXISTS (SELECT 1 FROM fax_blasts b WHERE b.id = a.blast_id AND b.status IN ('completed', 'canceled'))))
         ORDER BY a.updated_at LIMIT 20`,
      )
      .all() as AttributionRow[];
    return rows.filter((row) => now - row.updatedAt >= backoffMs(row.attempts));
  }

  claim(row: AttributionRow, now = Date.now()) {
    return this.db.prepare("UPDATE campaign_attributions SET status = 'running', updated_at = ? WHERE mode = ? AND blast_id = ? AND status = 'pending'").run(now, row.mode, row.blastId).changes > 0;
  }

  finish(row: AttributionRow, status: AttributionState, summary: string, detail: unknown = null, attempts = row.attempts, now = Date.now()) {
    this.db
      .prepare("UPDATE campaign_attributions SET status = ?, summary = ?, detail_json = ?, attempts = ?, updated_at = ? WHERE mode = ? AND blast_id = ?")
      .run(status, summary, detail === null ? null : JSON.stringify(detail), attempts, now, row.mode, row.blastId);
  }

  /** After a restart, anything that was mid-write goes back in line. Writes are safe to repeat. */
  recoverInterrupted() {
    this.db.prepare("UPDATE campaign_attributions SET status = 'pending' WHERE status = 'running'").run();
  }

  /** Everyone the send reached: emails handed to the provider, faxes the provider accepted. */
  reached(row: AttributionRow): AttributionRecipient[] {
    if (row.mode === "email") {
      return (this.db.prepare("SELECT email, sf_id AS salesforceId FROM messages WHERE blast_id = ? AND status = 'sent'").all(row.blastId) as AttributionRecipient[]);
    }
    return (this.db.prepare("SELECT fax_number AS fax, sf_id AS salesforceId FROM fax_messages WHERE blast_id = ? AND status = 'enqueued'").all(row.blastId) as AttributionRecipient[]);
  }
}

type ApiSource = (db: DB) => { api: SalesforceWriteApi } | { problem: string; waiting: boolean };

const guard = globalThis as typeof globalThis & { __blastlineAttributing?: boolean };

/**
 * Writes finished, linked sends back to Salesforce. Runs on the scheduler's
 * 15 second tick, apart from sending, so Salesforce being slow, rate limited,
 * or signed out never holds up a single email or fax. Never throws.
 */
export async function runPendingAttributions(db: DB, { apiSource = (d: DB) => salesforceWriteApi(d), now = Date.now() }: { apiSource?: ApiSource; now?: number } = {}) {
  if (guard.__blastlineAttributing) return 0;
  guard.__blastlineAttributing = true;
  const store = new AttributionStore(db);
  let finished = 0;
  try {
    for (const row of store.due(now)) {
      const source = apiSource(db);
      if ("problem" in source) {
        // Signed out: keep it waiting quietly. Sample data: nothing to write, so it's done.
        if (source.waiting) store.finish(row, "pending", `Linked to Campaign: ${row.campaignName} | ${source.problem}`, null, row.attempts, row.updatedAt);
        else store.finish(row, "skipped", `Linked to Campaign: ${row.campaignName} | ${source.problem}`, null, row.attempts, now);
        if (source.waiting) break;
        continue;
      }
      if (!store.claim(row, now)) continue;
      try {
        const result = await recordCampaignAttribution(row.campaignId, store.reached(row), row.mode, SENT_STATUS, { api: source.api });
        store.finish(row, "done", attributionSummary(row.campaignName, result), result, row.attempts + 1, Date.now());
        finished += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Salesforce couldn't be reached.";
        const attempts = row.attempts + 1;
        const retry = (error instanceof SalesforceRequestError && error.transient) || !(error instanceof SalesforceRequestError) && /fetch failed|ECONN|ETIMEDOUT|network/i.test(message);
        if (retry && attempts < MAX_ATTEMPTS) {
          store.finish(row, "pending", `Linked to Campaign: ${row.campaignName} | Write-back will try again: ${message}`, null, attempts, Date.now());
        } else {
          store.finish(row, "failed", `Linked to Campaign: ${row.campaignName} | Write-back failed: ${message}`, null, attempts, Date.now());
        }
      }
    }
  } catch (error) {
    console.warn("[BlastLine] Campaign write-back skipped:", error instanceof Error ? error.message : error);
  } finally {
    guard.__blastlineAttributing = false;
  }
  return finished;
}
