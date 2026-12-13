import type { FieldMapping, RecipientTable } from "@/lib/recipients";
import type { BlastProgress } from "@/lib/store";

export async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? undefined : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "That request failed. Try again.");
  return data as T;
}

export interface SourceSummary { id: string; name: string; description?: string; rowCount?: number; badges?: string[] }
export interface LoadedTable { table: RecipientTable; mapping: FieldMapping; optedOut?: number; warning?: string | null }
export interface AppStatus {
  provider: "mock" | "resend" | "ses";
  sandbox: boolean;
  blockers: string[];
  hasPostalAddress: boolean;
  accountEmail: string;
  dispatchMode: "worker" | "chunked";
  emailsPerSecond: number;
}
export type BlastState = BlastProgress & { failures: Array<{ email: string; error: string }> };

/** Everything the Composer knows about the current audience. */
export interface Audience<M = FieldMapping> {
  table: RecipientTable;
  mapping: M;
  label: string;
  /** Set when the rows came from, or were saved to, a saved list. */
  listId?: string;
  listName?: string;
  /** People Salesforce's opt-outs removed before loading. */
  optedOut?: number;
  /** A note from the source, like a Salesforce report cut off at 2,000 rows. */
  warning?: string;
  /** Where the list came from, so a schedule can read it again at send time. */
  source?: { kind: "list" | "salesforce-campaign" | "salesforce-report"; sourceId: string };
}

/** Excel saves CSV as Windows-1252 unless told otherwise, which would garble names like José. */
export function decodeCsv(buffer: ArrayBuffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}
