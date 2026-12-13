import { createHash, randomUUID } from "node:crypto";
import type { DB } from "@/lib/db";
import type { CoverSheet } from "./document";
import type { FaxRecipientRow, SkippedFaxRow } from "./numbers";

export type FaxBlastStatus = "queued" | "sending" | "paused" | "completed" | "canceled";
export type FaxMessageStatus = "queued" | "inflight" | "enqueued" | "failed" | "invalid" | "canceled";

export const NO_FAX_CAMPAIGN = "__none";

export interface FaxBlastRow {
  id: string;
  reference: string;
  from_name: string;
  caller_id: string;
  campaign_name: string | null;
  audience: string | null;
  document_id: string;
  cover_json: string | null;
  pdf_pages: number;
  total_pages: number;
  status: FaxBlastStatus;
  generation: number;
  error: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface FaxMessageRow {
  id: number;
  wave_no: number;
  fax_number: string;
  attention: string;
  first_name: string;
  facility: string;
}

export interface FaxProgress {
  id: string;
  reference: string;
  status: FaxBlastStatus;
  error: string | null;
  campaignName: string | null;
  audience: string | null;
  sentAt: number;
  pagesEach: number;
  total: number;
  queued: number;
  inFlight: number;
  enqueued: number;
  failed: number;
  invalid: number;
  canceled: number;
}

export interface FaxFailure {
  faxNumber: string;
  attention: string;
  facility: string;
  reason: string;
  kind: "failed" | "invalid";
}

export interface CreateFaxBlastInput {
  reference: string;
  fromName: string;
  callerId: string;
  campaignName: string | null;
  audience: string | null;
  documentId: string;
  cover: CoverSheet | null;
  pdfPages: number;
  totalPages: number;
  recipients: FaxRecipientRow[];
  skipped: SkippedFaxRow[];
  batchSize: number;
}

const COUNTS = `
  COUNT(m.id) AS total,
  COALESCE(SUM(m.status = 'queued'), 0) AS queued,
  COALESCE(SUM(m.status = 'inflight'), 0) AS inFlight,
  COALESCE(SUM(m.status = 'enqueued'), 0) AS enqueued,
  COALESCE(SUM(m.status = 'failed'), 0) AS failed,
  COALESCE(SUM(m.status = 'invalid'), 0) AS invalid,
  COALESCE(SUM(m.status = 'canceled'), 0) AS canceled`;

const SUMMARY = `SELECT b.id, b.reference, b.status, b.error, b.campaign_name AS campaignName, b.audience,
  COALESCE(b.started_at, b.created_at) AS sentAt, b.total_pages AS pagesEach, ${COUNTS}
  FROM fax_blasts b LEFT JOIN fax_messages m ON m.blast_id = b.id`;

/** All fax SQL lives here. Every queue state is durable, so a restart loses nothing. */
export class FaxStore {
  constructor(private readonly db: DB) {}

  saveDocument(input: { filename: string; pages: number; data: Buffer }) {
    const id = createHash("sha256").update(input.data).digest("hex").slice(0, 32);
    this.db
      .prepare("INSERT OR IGNORE INTO fax_documents (id, filename, size, pages, data, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, input.filename, input.data.length, input.pages, input.data, Date.now());
    return { id, filename: input.filename, size: input.data.length, pages: input.pages };
  }

  getDocumentInfo(id: string) {
    return this.db.prepare("SELECT id, filename, size, pages FROM fax_documents WHERE id = ?").get(id) as
      | { id: string; filename: string; size: number; pages: number }
      | undefined;
  }

  getDocumentData(id: string) {
    const row = this.db.prepare("SELECT data FROM fax_documents WHERE id = ?").get(id) as { data: Buffer } | undefined;
    return row?.data;
  }

  suppress(faxNumber: string, reason: string) {
    this.db.prepare("INSERT OR IGNORE INTO fax_suppressions (fax_number, reason, created_at) VALUES (?, ?, ?)").run(faxNumber, reason, Date.now());
  }

  listSuppressions() {
    return this.db
      .prepare("SELECT fax_number AS value, reason, created_at AS createdAt FROM fax_suppressions ORDER BY created_at DESC")
      .all() as Array<{ value: string; reason: string; createdAt: number }>;
  }

  removeSuppression(faxNumber: string) {
    return this.db.prepare("DELETE FROM fax_suppressions WHERE fax_number = ?").run(faxNumber).changes > 0;
  }

  recipientStatuses(blastId: string, filter: { bucket?: string; limit?: number } = {}) {
    const rows = this.db
      .prepare(
        `SELECT fax_number AS address, attention AS name, facility AS company, COALESCE(error, '') AS reason,
           CASE status WHEN 'enqueued' THEN 'delivered' WHEN 'failed' THEN 'bounced' WHEN 'invalid' THEN 'bounced'
             WHEN 'canceled' THEN 'canceled' ELSE 'queued' END AS bucket
         FROM fax_messages WHERE blast_id = @id ORDER BY id`,
      )
      .all({ id: blastId }) as Array<{ address: string; name: string; company: string; bucket: string; reason: string }>;
    const matching = filter.bucket ? rows.filter((row) => row.bucket === filter.bucket) : rows;
    return matching.slice(0, filter.limit ?? matching.length);
  }

  firstRecipient(blastId: string) {
    return this.db.prepare("SELECT * FROM fax_messages WHERE blast_id = ? AND status != 'invalid' ORDER BY id LIMIT 1").get(blastId) as FaxMessageRow | undefined;
  }

  suppressedNumbers() {
    return new Set(this.db.prepare("SELECT fax_number FROM fax_suppressions").pluck().all() as string[]);
  }

  createBlast(input: CreateFaxBlastInput) {
    const id = randomUUID();
    const insert = this.db.prepare(
      `INSERT INTO fax_messages (blast_id, wave_no, fax_number, attention, first_name, facility, status, error, sf_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO fax_blasts (id, reference, from_name, caller_id, campaign_name, audience, document_id, cover_json,
           pdf_pages, total_pages, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
        )
        .run(id, input.reference, input.fromName, input.callerId, input.campaignName, input.audience, input.documentId,
          input.cover ? JSON.stringify(input.cover) : null, input.pdfPages, input.totalPages, Date.now());
      input.recipients.forEach((r, index) => {
        insert.run(id, Math.floor(index / input.batchSize), r.faxNumber, r.attention, r.firstName, r.facility, "queued", null, r.salesforceId ?? null);
      });
      for (const row of input.skipped) insert.run(id, -1, row.raw, row.attention, "", row.facility, "invalid", row.reason, null);
    })();
    return id;
  }

  getBlast(id: string) {
    return this.db.prepare("SELECT * FROM fax_blasts WHERE id = ?").get(id) as FaxBlastRow | undefined;
  }

  nextQueuedBlast() {
    return this.db.prepare("SELECT * FROM fax_blasts WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1").get() as FaxBlastRow | undefined;
  }

  setStatus(id: string, status: FaxBlastStatus, error: string | null = null) {
    const finished = status === "completed" || status === "canceled" ? Date.now() : null;
    this.db
      .prepare(
        `UPDATE fax_blasts SET status = ?, error = ?, finished_at = ?,
         started_at = CASE WHEN ? = 'sending' THEN COALESCE(started_at, ?) ELSE started_at END WHERE id = ?`,
      )
      .run(status, error, finished, status, Date.now(), id);
  }

  claimWave(blastId: string) {
    return this.db.transaction(() => {
      const next = this.db
        .prepare("SELECT MIN(wave_no) AS waveNo FROM fax_messages WHERE blast_id = ? AND status = 'queued'")
        .get(blastId) as { waveNo: number | null };
      if (next.waveNo === null) return null;
      const messages = this.db
        .prepare("SELECT * FROM fax_messages WHERE blast_id = ? AND wave_no = ? AND status = 'queued' ORDER BY id")
        .all(blastId, next.waveNo) as FaxMessageRow[];
      this.db.prepare("UPDATE fax_messages SET status = 'inflight' WHERE blast_id = ? AND wave_no = ? AND status = 'queued'").run(blastId, next.waveNo);
      return { waveNo: next.waveNo, messages };
    })();
  }

  recordResults(results: Array<{ id: number; ok: boolean; jobId?: string; error?: string }>) {
    const accepted = this.db.prepare("UPDATE fax_messages SET status = 'enqueued', job_id = ?, error = NULL WHERE id = ?");
    const refused = this.db.prepare("UPDATE fax_messages SET status = 'failed', error = ? WHERE id = ?");
    this.db.transaction(() => {
      for (const result of results) {
        if (result.ok) accepted.run(result.jobId ?? null, result.id);
        else refused.run(result.error ?? "The fax provider refused this number", result.id);
      }
    })();
  }

  releaseWave(blastId: string, waveNo: number) {
    this.db.prepare("UPDATE fax_messages SET status = 'queued' WHERE blast_id = ? AND wave_no = ? AND status = 'inflight'").run(blastId, waveNo);
  }

  hasQueued(blastId: string) {
    return Boolean(this.db.prepare("SELECT 1 FROM fax_messages WHERE blast_id = ? AND status = 'queued' LIMIT 1").get(blastId));
  }

  cancelQueued(blastId: string) {
    this.db.prepare("UPDATE fax_messages SET status = 'canceled' WHERE blast_id = ? AND status = 'queued'").run(blastId);
  }

  requeueFailed(blastId: string, batchSize: number) {
    return this.db.transaction(() => {
      const failed = this.db.prepare("SELECT id FROM fax_messages WHERE blast_id = ? AND status = 'failed' ORDER BY id").pluck().all(blastId) as number[];
      if (failed.length === 0) return 0;
      const { top } = this.db.prepare("SELECT COALESCE(MAX(wave_no), -1) AS top FROM fax_messages WHERE blast_id = ?").get(blastId) as { top: number };
      const update = this.db.prepare("UPDATE fax_messages SET status = 'queued', wave_no = ?, error = NULL WHERE id = ?");
      failed.forEach((id, index) => update.run(top + 1 + Math.floor(index / batchSize), id));
      this.db.prepare("UPDATE fax_blasts SET generation = generation + 1, status = 'queued', error = NULL, finished_at = NULL WHERE id = ?").run(blastId);
      this.db.prepare("UPDATE campaign_attributions SET status = 'pending', attempts = 0 WHERE mode = 'fax' AND blast_id = ? AND status != 'skipped'").run(blastId);
      return failed.length;
    })();
  }

  /** After a crash, a wave that was mid-flight goes back in line with the same key. */
  recoverInterrupted() {
    this.db.transaction(() => {
      this.db.prepare("UPDATE fax_messages SET status = 'queued' WHERE status = 'inflight'").run();
      this.db.prepare("UPDATE fax_blasts SET status = 'queued' WHERE status = 'sending'").run();
    })();
  }

  progress(id: string) {
    return this.db.prepare(`${SUMMARY} WHERE b.id = ? GROUP BY b.id`).get(id) as FaxProgress | undefined;
  }

  listBlasts(filter: { campaign?: string } = {}) {
    const clause =
      filter.campaign === NO_FAX_CAMPAIGN ? "WHERE b.campaign_name IS NULL"
      : filter.campaign ? "WHERE b.campaign_name = @campaign"
      : "";
    return this.db
      .prepare(`${SUMMARY} ${clause} GROUP BY b.id ORDER BY sentAt DESC LIMIT 500`)
      .all(clause.includes("@campaign") ? { campaign: filter.campaign } : {}) as FaxProgress[];
  }

  campaignNames() {
    return this.db
      .prepare("SELECT DISTINCT campaign_name FROM fax_blasts WHERE campaign_name IS NOT NULL ORDER BY campaign_name COLLATE NOCASE")
      .pluck()
      .all() as string[];
  }

  failures(id: string, limit = 500) {
    const rows = this.db
      .prepare(
        `SELECT fax_number AS faxNumber, attention, facility, error, status FROM fax_messages
         WHERE blast_id = ? AND status IN ('failed', 'invalid') ORDER BY id LIMIT ?`,
      )
      .all(id, limit) as Array<{ faxNumber: string; attention: string; facility: string; error: string | null; status: "failed" | "invalid" }>;
    return rows.map(({ error, status, ...row }): FaxFailure => ({ ...row, reason: error ?? "Unknown", kind: status }));
  }
}
