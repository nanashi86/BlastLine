import type { RecipientTable } from "@/lib/recipients";

export interface SourceSummary {
  id: string;
  name: string;
  description?: string;
  rowCount?: number;
  /** Small facts shown beside the name, like "1,200 contacts" or "Tabular". */
  badges?: string[];
}

/** A provider's own idea of what to load: pasted text, a list id, a report id. */
export type SourceRef = { sourceId: string } | { text: string; filename?: string };

/**
 * Where recipients come from. The Composer only ever sees this interface,
 * so adding HubSpot or Redshift later means one new class and one registry line.
 */
export interface LoadOptions {
  /** Which kind of send this is for, because email and fax have separate opt-outs. */
  channel?: "email" | "fax";
}

export interface LoadedRecipients extends RecipientTable {
  /** People the source's own opt-out settings removed before loading. */
  optedOut?: number;
  /** Something the person should know about this load, like a report cut off at Salesforce's row limit. */
  warning?: string;
}

export interface RecipientProvider {
  readonly id: string;
  readonly label: string;
  listSources(): Promise<SourceSummary[]>;
  load(ref: SourceRef, options?: LoadOptions): Promise<LoadedRecipients>;
}
