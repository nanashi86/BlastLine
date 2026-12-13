import type { FaxStore } from "@/lib/fax/store";
import type { Store } from "@/lib/store";

export type HistoryMode = "email" | "fax";

export interface HistoryRow {
  id: string;
  mode: HistoryMode;
  sentAt: number;
  subject: string;
  campaign: string | null;
  audience: string | null;
  total: number;
  /** Send state: queued, sending, paused, completed, or canceled. */
  state: string;
  error: string | null;
  /** Confirmed delivered for email. Accepted by the provider for fax. */
  delivered: number;
  bounced: number;
  failed: number;
  unsubscribed: number;
  awaiting: number;
  pending: number;
}

export interface RecipientStatusRow {
  address: string;
  name: string;
  company: string;
  bucket: string;
  reason: string;
}

export function listHistory(email: Store, fax: FaxStore, filter: { mode?: string; campaign?: string } = {}) {
  const rows: HistoryRow[] = [];
  if (filter.mode !== "fax") {
    for (const blast of email.listBlasts({ campaign: filter.campaign })) {
      rows.push({
        id: blast.id, mode: "email", sentAt: blast.sentAt, subject: blast.subject, campaign: blast.campaignName,
        audience: blast.audience, total: blast.total, state: blast.status, error: blast.error,
        delivered: blast.delivered, bounced: blast.bounced, failed: blast.failed - blast.bounced,
        unsubscribed: blast.unsubscribed, awaiting: blast.awaiting, pending: blast.pending,
      });
    }
  }
  if (filter.mode !== "email") {
    for (const blast of fax.listBlasts({ campaign: filter.campaign })) {
      rows.push({
        id: blast.id, mode: "fax", sentAt: blast.sentAt, subject: blast.reference, campaign: blast.campaignName,
        audience: blast.audience, total: blast.total, state: blast.status, error: blast.error,
        delivered: blast.enqueued, bounced: 0, failed: blast.failed + blast.invalid,
        unsubscribed: 0, awaiting: 0, pending: blast.queued + blast.inFlight,
      });
    }
  }
  rows.sort((a, b) => b.sentAt - a.sentAt);
  const campaigns = [...new Set([...email.campaignNames(), ...fax.campaignNames()])].sort((a, b) => a.localeCompare(b));
  return { rows, campaigns };
}

/** Excel runs cells starting with these as formulas, so a hostile name can't become one. */
const csvCell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) && !/^\+\d+$/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function recipientsCsv(rows: RecipientStatusRow[]) {
  const lines = [["Address", "Name", "Company", "Status", "Reason"], ...rows.map((row) => [row.address, row.name, row.company, row.bucket, row.reason])];
  return `${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
