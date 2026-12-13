import { randomUUID } from "node:crypto";
import type { DB } from "@/lib/db";
import type { ImageStore } from "@/lib/email/compile";
import { blankDocument, parseDocument, type EmailDocument } from "@/lib/email/document";
import { parseFaxContent, type FaxTemplateContent } from "@/lib/fax/document";
import type { DeliveryEvent } from "@/lib/transports";
import { normalizeEmail, salesforcePersonId, type Recipient, type RecipientTable } from "@/lib/recipients";

export type BlastStatus = "queued" | "sending" | "paused" | "completed" | "canceled";
export type MessageStatus = "pending" | "sending" | "sent" | "failed" | "canceled";

export interface BlastRow {
  id: string;
  subject: string;
  sender_name: string;
  sender_email: string;
  campaign_name: string | null;
  source_label: string | null;
  compiled_html: string;
  compiled_text: string;
  status: BlastStatus;
  generation: number;
  error: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface MessageRow {
  id: number;
  blast_id: string;
  batch_no: number;
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  status: MessageStatus;
}

export interface BlastProgress {
  id: string;
  status: BlastStatus;
  error: string | null;
  campaignName: string | null;
  total: number;
  sent: number;
  failed: number;
  pending: number;
  canceled: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export const NO_CAMPAIGN = "__none";
const BUILT_IN_PREFIX = "tpl-";

const DELIVERY_REASONS: Record<DeliveryEvent, string> = {
  delivered: "Delivered",
  bounced: "The address bounced",
  complained: "The recipient marked this as spam",
  rejected: "The email service rejected this email",
};

export interface BlastSummary {
  id: string;
  subject: string;
  status: BlastStatus;
  campaignName: string | null;
  audience: string | null;
  sentAt: number;
  error: string | null;
  total: number;
  delivered: number;
  /** Rejected sends plus bounces and complaints. */
  failed: number;
  bounced: number;
  unsubscribed: number;
  awaiting: number;
  pending: number;
  canceled: number;
}

export interface FailureDetail {
  email: string;
  kind: "rejected" | "bounced" | "complained";
  reason: string;
  retryable: boolean;
}

export interface CreateBlastInput {
  subject: string;
  senderName: string;
  senderEmail: string;
  campaignName: string | null;
  sourceLabel: string | null;
  compiledHtml: string;
  compiledText: string;
  recipients: Recipient[];
  batchSize: number;
}

/** All SQL lives here, so the dispatch engine can be tested against a real database. */
export class Store implements ImageStore {
  constructor(private readonly db: DB) {}

  // Templates
  listTemplates(filter: { mode?: "email" | "fax" } = {}) {
    const rows = this.db
      .prepare("SELECT id, name, mode, subject, html, document_json, updated_at AS updatedAt FROM templates ORDER BY updated_at DESC")
      .all() as Array<{ id: string; name: string; mode: "email" | "fax"; subject: string; html: string; document_json: string | null; updatedAt: number }>;
    return rows
      .filter((row) => !filter.mode || row.mode === filter.mode)
      .map(({ document_json, html, ...template }) => {
        const builtIn = template.id.startsWith(BUILT_IN_PREFIX);
        if (template.mode === "fax") return { ...template, builtIn, fax: parseFaxContent(JSON.parse(document_json ?? "{}")) };
        // Templates saved before sections existed become a body with no extra blocks.
        return { ...template, builtIn, document: document_json ? parseDocument(JSON.parse(document_json)) : { ...blankDocument(), body: html } };
      });
  }

  saveTemplate(input: { id?: string; name: string; subject: string; mode?: "email" | "fax"; document?: EmailDocument; fax?: FaxTemplateContent }) {
    const id = input.id ?? randomUUID();
    const now = Date.now();
    const mode = input.mode ?? "email";
    const content = mode === "fax" ? input.fax : input.document;
    this.db
      .prepare(
        `INSERT INTO templates (id, name, mode, subject, html, document_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, subject = excluded.subject, html = excluded.html,
         document_json = excluded.document_json, updated_at = excluded.updated_at`,
      )
      .run(id, input.name, mode, input.subject, input.document?.body ?? "", JSON.stringify(content), now, now);
    return id;
  }

  /** Built-in presets stay, so a mistaken delete can't lose them. */
  deleteTemplate(id: string) {
    if (id.startsWith(BUILT_IN_PREFIX)) return false;
    return this.db.prepare("DELETE FROM templates WHERE id = ?").run(id).changes > 0;
  }

  // Saved lists
  listLists() {
    return this.db
      .prepare("SELECT id, name, row_count AS rowCount, updated_at AS updatedAt FROM lists ORDER BY updated_at DESC")
      .all() as Array<{ id: string; name: string; rowCount: number; updatedAt: number }>;
  }

  getList(id: string): (RecipientTable & { id: string; name: string }) | null {
    const row = this.db.prepare("SELECT * FROM lists WHERE id = ?").get(id) as
      | { id: string; name: string; columns_json: string; rows_json: string }
      | undefined;
    if (!row) return null;
    return { id: row.id, name: row.name, columns: JSON.parse(row.columns_json), rows: JSON.parse(row.rows_json) };
  }

  saveList(input: { id?: string; name: string; table: RecipientTable }) {
    const id = input.id ?? randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO lists (id, name, columns_json, rows_json, row_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, columns_json = excluded.columns_json,
         rows_json = excluded.rows_json, row_count = excluded.row_count, updated_at = excluded.updated_at`,
      )
      .run(id, input.name, JSON.stringify(input.table.columns), JSON.stringify(input.table.rows), input.table.rows.length, now, now);
    return id;
  }

  // Suppressions
  suppress(email: string, reason: string) {
    this.db
      .prepare("INSERT OR IGNORE INTO suppressions (email, reason, created_at) VALUES (?, ?, ?)")
      .run(normalizeEmail(email), reason, Date.now());
  }

  listSuppressions() {
    return this.db
      .prepare("SELECT email AS value, reason, created_at AS createdAt FROM suppressions ORDER BY created_at DESC")
      .all() as Array<{ value: string; reason: string; createdAt: number }>;
  }

  removeSuppression(email: string) {
    return this.db.prepare("DELETE FROM suppressions WHERE email = ?").run(normalizeEmail(email)).changes > 0;
  }

  suppressedAmong(emails: string[]) {
    const all = this.db.prepare("SELECT email FROM suppressions").pluck().all() as string[];
    const suppressed = new Set(all);
    return new Set(emails.filter((email) => suppressed.has(email)));
  }

  // Images
  putImage(hash: string, mime: string, data: Buffer) {
    this.db.prepare("INSERT OR IGNORE INTO images (hash, mime, data) VALUES (?, ?, ?)").run(hash, mime, data);
  }

  getImage(hash: string) {
    return this.db.prepare("SELECT mime, data FROM images WHERE hash = ?").get(hash) as
      | { mime: string; data: Buffer }
      | undefined;
  }

  // Blasts
  createBlast(input: CreateBlastInput) {
    const id = randomUUID();
    const insertMessage = this.db.prepare(
      `INSERT INTO messages (blast_id, batch_no, email, first_name, last_name, company, status, sf_id)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    );
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO blasts (id, subject, sender_name, sender_email, campaign_name, source_label,
           compiled_html, compiled_text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
        )
        .run(id, input.subject, input.senderName, input.senderEmail, input.campaignName, input.sourceLabel,
          input.compiledHtml, input.compiledText, Date.now());
      input.recipients.forEach((recipient, index) => {
        insertMessage.run(id, Math.floor(index / input.batchSize), recipient.email,
          recipient.firstName, recipient.lastName, recipient.company, salesforcePersonId(recipient.fields));
      });
    })();
    return id;
  }

  getBlast(id: string) {
    return this.db.prepare("SELECT * FROM blasts WHERE id = ?").get(id) as BlastRow | undefined;
  }

  nextQueuedBlast() {
    return this.db
      .prepare("SELECT * FROM blasts WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1")
      .get() as BlastRow | undefined;
  }

  setBlastStatus(id: string, status: BlastStatus, error: string | null = null) {
    const finished = status === "completed" || status === "canceled" ? Date.now() : null;
    this.db
      .prepare(
        `UPDATE blasts SET status = ?, error = ?, finished_at = ?,
         started_at = CASE WHEN ? = 'sending' THEN COALESCE(started_at, ?) ELSE started_at END WHERE id = ?`,
      )
      .run(status, error, finished, status, Date.now(), id);
  }

  /** Atomically takes the next whole batch. Batches are fixed so a retry resends identical content. */
  claimBatch(blastId: string) {
    return this.db.transaction(() => {
      const next = this.db
        .prepare("SELECT MIN(batch_no) AS batchNo FROM messages WHERE blast_id = ? AND status = 'pending'")
        .get(blastId) as { batchNo: number | null };
      if (next.batchNo === null) return null;
      const messages = this.db
        .prepare("SELECT * FROM messages WHERE blast_id = ? AND batch_no = ? AND status = 'pending' ORDER BY id")
        .all(blastId, next.batchNo) as MessageRow[];
      this.db
        .prepare("UPDATE messages SET status = 'sending' WHERE blast_id = ? AND batch_no = ? AND status = 'pending'")
        .run(blastId, next.batchNo);
      return { batchNo: next.batchNo, messages };
    })();
  }

  hasPending(blastId: string) {
    return Boolean(this.db.prepare("SELECT 1 FROM messages WHERE blast_id = ? AND status = 'pending' LIMIT 1").get(blastId));
  }

  recordResults(results: Array<{ id: number; ok: boolean; providerId?: string; error?: string }>) {
    const sent = this.db.prepare(
      "UPDATE messages SET status = 'sent', provider_id = ?, sent_at = ?, error = NULL WHERE id = ?",
    );
    const failed = this.db.prepare("UPDATE messages SET status = 'failed', error = ? WHERE id = ?");
    this.db.transaction(() => {
      const now = Date.now();
      for (const r of results) {
        if (r.ok) sent.run(r.providerId ?? null, now, r.id);
        else failed.run(r.error ?? "Rejected by the email service", r.id);
      }
    })();
  }

  releaseBatch(blastId: string, batchNo: number) {
    this.db
      .prepare("UPDATE messages SET status = 'pending' WHERE blast_id = ? AND batch_no = ? AND status = 'sending'")
      .run(blastId, batchNo);
  }

  cancelPending(blastId: string) {
    this.db.prepare("UPDATE messages SET status = 'canceled' WHERE blast_id = ? AND status = 'pending'").run(blastId);
  }

  /** Puts failed recipients in new batches under a new generation, which means new idempotency keys. */
  requeueFailed(blastId: string, batchSize: number) {
    return this.db.transaction(() => {
      const failed = this.db
        .prepare(
          `SELECT id FROM messages WHERE blast_id = ? AND status = 'failed'
           AND email NOT IN (SELECT email FROM suppressions) ORDER BY id`,
        )
        .pluck()
        .all(blastId) as number[];
      if (failed.length === 0) return 0;
      const { top } = this.db
        .prepare("SELECT COALESCE(MAX(batch_no), -1) AS top FROM messages WHERE blast_id = ?")
        .get(blastId) as { top: number };
      const update = this.db.prepare("UPDATE messages SET status = 'pending', batch_no = ?, error = NULL WHERE id = ?");
      failed.forEach((id, index) => update.run(top + 1 + Math.floor(index / batchSize), id));
      this.db.prepare("UPDATE blasts SET generation = generation + 1, status = 'queued', error = NULL, finished_at = NULL WHERE id = ?").run(blastId);
      // Retried people should reach the linked campaign too, so write-back runs again when this finishes.
      this.db.prepare("UPDATE campaign_attributions SET status = 'pending', attempts = 0 WHERE mode = 'email' AND blast_id = ? AND status != 'skipped'").run(blastId);
      return failed.length;
    })();
  }

  /** After a crash: anything mid-flight goes back in line. Same batch number, same idempotency key. */
  recoverInterrupted() {
    this.db.transaction(() => {
      this.db.prepare("UPDATE messages SET status = 'pending' WHERE status = 'sending'").run();
      this.db.prepare("UPDATE blasts SET status = 'queued' WHERE status = 'sending'").run();
    })();
  }

  progress(id: string): BlastProgress | null {
    const blast = this.getBlast(id);
    if (!blast) return null;
    const rows = this.db
      .prepare("SELECT status, COUNT(*) AS count FROM messages WHERE blast_id = ? GROUP BY status")
      .all(id) as Array<{ status: MessageStatus; count: number }>;
    const count = (status: MessageStatus) => rows.find((r) => r.status === status)?.count ?? 0;
    return {
      id,
      status: blast.status,
      error: blast.error,
      campaignName: blast.campaign_name,
      total: rows.reduce((sum, r) => sum + r.count, 0),
      sent: count("sent"),
      failed: count("failed"),
      pending: count("pending") + count("sending"),
      canceled: count("canceled"),
      startedAt: blast.started_at,
      finishedAt: blast.finished_at,
    };
  }

  /** One row per send for Sent History, newest first. */
  listBlasts(filter: { campaign?: string } = {}): BlastSummary[] {
    const clause =
      filter.campaign === NO_CAMPAIGN ? "WHERE b.campaign_name IS NULL"
      : filter.campaign ? "WHERE b.campaign_name = @campaign"
      : "";
    return this.db
      .prepare(
        `SELECT b.id, b.subject, b.status, b.campaign_name AS campaignName, b.source_label AS audience,
           COALESCE(b.started_at, b.created_at) AS sentAt, b.error,
           COUNT(m.id) AS total,
           COALESCE(SUM(m.delivery = 'delivered'), 0) AS delivered,
           COALESCE(SUM(m.status = 'failed' OR m.delivery IN ('bounced', 'complained', 'rejected')), 0) AS failed,
           COALESCE(SUM(m.delivery IN ('bounced', 'complained', 'rejected')), 0) AS bounced,
           COALESCE(SUM(m.email IN (SELECT email FROM suppressions WHERE reason = 'unsubscribed')), 0) AS unsubscribed,
           COALESCE(SUM(m.status = 'sent' AND m.delivery IS NULL), 0) AS awaiting,
           COALESCE(SUM(m.status IN ('pending', 'sending')), 0) AS pending,
           COALESCE(SUM(m.status = 'canceled'), 0) AS canceled
         FROM blasts b LEFT JOIN messages m ON m.blast_id = b.id
         ${clause} GROUP BY b.id ORDER BY sentAt DESC LIMIT 500`,
      )
      .all(clause.includes("@campaign") ? { campaign: filter.campaign } : {}) as BlastSummary[];
  }

  campaignNames() {
    return this.db
      .prepare("SELECT DISTINCT campaign_name FROM blasts WHERE campaign_name IS NOT NULL ORDER BY campaign_name COLLATE NOCASE")
      .pluck()
      .all() as string[];
  }

  /** Every recipient's outcome. The bucket drives the Details tabs and the CSV export. */
  recipientStatuses(blastId: string, filter: { bucket?: string; limit?: number } = {}) {
    const rows = this.db
      .prepare(
        `SELECT email AS address, TRIM(first_name || ' ' || last_name) AS name, company, reason, bucket FROM (
           SELECT m.*, COALESCE(m.error, m.delivery_detail, '') AS reason,
             CASE
               WHEN m.status = 'failed' OR m.delivery IN ('bounced', 'complained', 'rejected') THEN 'bounced'
               WHEN m.email IN (SELECT email FROM suppressions WHERE reason = 'unsubscribed') THEN 'unsubscribed'
               WHEN m.delivery = 'delivered' THEN 'delivered'
               WHEN m.status = 'sent' THEN 'awaiting'
               WHEN m.status = 'canceled' THEN 'canceled'
               ELSE 'queued'
             END AS bucket
           FROM messages m WHERE m.blast_id = @id ORDER BY m.id
         ) WHERE @bucket IS NULL OR bucket = @bucket LIMIT @limit`,
      )
      .all({ id: blastId, bucket: filter.bucket ?? null, limit: filter.limit ?? 100_000 });
    return rows as Array<{ address: string; name: string; company: string; bucket: string; reason: string }>;
  }

  firstRecipient(blastId: string) {
    return this.db.prepare("SELECT * FROM messages WHERE blast_id = ? ORDER BY id LIMIT 1").get(blastId) as MessageRow | undefined;
  }

  /** Everyone who didn't get the email, and why. Only send rejections can be retried. */
  failureDetails(blastId: string, limit = 500): FailureDetail[] {
    const rows = this.db
      .prepare(
        `SELECT email, status, error, delivery, delivery_detail AS detail FROM messages
         WHERE blast_id = ? AND (status = 'failed' OR delivery IN ('bounced', 'complained', 'rejected'))
         ORDER BY id LIMIT ?`,
      )
      .all(blastId, limit) as Array<{ email: string; status: string; error: string | null; delivery: DeliveryEvent | null; detail: string | null }>;
    return rows.map((row) => ({
      email: row.email,
      kind: row.status === "failed" ? "rejected" : (row.delivery as FailureDetail["kind"]),
      reason: row.error ?? row.detail ?? DELIVERY_REASONS[row.delivery ?? "rejected"],
      retryable: row.status === "failed",
    }));
  }

  awaitingDelivery(blastId: string, limit: number) {
    return this.db
      .prepare("SELECT id, provider_id AS providerId FROM messages WHERE blast_id = ? AND status = 'sent' AND delivery IS NULL AND provider_id IS NOT NULL ORDER BY id LIMIT ?")
      .all(blastId, limit) as Array<{ id: number; providerId: string }>;
  }

  /** Records what happened after the send. A late "delivered" can't erase a bounce. */
  recordDelivery(providerId: string, event: DeliveryEvent, detail?: string) {
    const message = this.db.prepare("SELECT email FROM messages WHERE provider_id = ?").get(providerId) as { email: string } | undefined;
    if (!message) return false;
    this.db
      .prepare(
        `UPDATE messages SET delivery = ?, delivery_detail = ?
         WHERE provider_id = ? AND (delivery IS NULL OR delivery = 'delivered' OR ? != 'delivered')`,
      )
      .run(event, detail ?? null, providerId, event);
    // Mailing a dead address or someone who marked you as spam damages your sender reputation.
    if (event === "bounced" || event === "complained") this.suppress(message.email, event);
    return true;
  }

  failures(id: string, limit = 50) {
    return this.db
      .prepare("SELECT email, error FROM messages WHERE blast_id = ? AND status = 'failed' LIMIT ?")
      .all(id, limit) as Array<{ email: string; error: string }>;
  }
}
