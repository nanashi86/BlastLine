import { normalizeFaxNumber } from "@/lib/fax/numbers";
import { SALESFORCE_PERSON_ID } from "@/lib/recipients";
import { SalesforceRequestError, type SalesforceWriteApi } from "./oauth";

/**
 * Campaign write-back: after a send, everyone it reached becomes a Campaign
 * Member with a status like "Sent", so Salesforce's campaign reports count it.
 *
 * - People with a known Contact or Lead id use it directly.
 * - Everyone else is looked up by email (email sends) or fax number (fax
 *   sends). Contacts win over Leads. Nobody found is skipped, never created.
 * - People already in the campaign get their status updated, unless they
 *   already responded: "Responded" is never moved back to "Sent".
 * - Everyone else is added. Writes go through SObject Collections, 200 at a time.
 */

export interface AttributionRecipient {
  email?: string | null;
  fax?: string | null;
  /** A Contact (003) or Lead (00Q) id, when the list had one. */
  salesforceId?: string | null;
}

export interface AttributionResult {
  campaignId: string;
  status: string;
  /** People the send reached. */
  considered: number;
  /** Of those, how many were found in Salesforce. */
  matched: number;
  /** Already in the campaign, status changed to the new one. */
  updated: number;
  /** Not in the campaign before, added now. */
  added: number;
  /** Already in the campaign with this status. */
  unchanged: number;
  /** Already marked as responded, so left alone. */
  keptResponded: number;
  /** No Contact or Lead with that email or fax number. */
  notFound: number;
  /** Salesforce refused these records. */
  failed: number;
  /** The first few refusal reasons, for the history record. */
  errors: string[];
  /** True when the campaign didn't have this status yet and it was added. */
  addedStatus: boolean;
}

const CHUNK = 200;
const LOOKUP_CHUNK = 100;
const CAMPAIGN_ID = /^701[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;

const chunks = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
const quote = (value: string) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const inList = (values: string[]) => values.map(quote).join(", ");
/** 15 and 18 character ids name the same record. Comparisons use the first 15. */
const key15 = (id: string) => id.slice(0, 15);

/** The ways a US fax number is commonly typed into Salesforce, so SOQL's exact match can find it. */
export function faxVariants(raw: string): string[] {
  const parsed = normalizeFaxNumber(raw);
  if (!parsed.ok) return [];
  const digits = parsed.e164.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (ten.length !== 10) return [parsed.e164, digits];
  const [a, b, c] = [ten.slice(0, 3), ten.slice(3, 6), ten.slice(6)];
  return [...new Set([ten, `1${ten}`, `+1${ten}`, `(${a}) ${b}-${c}`, `${a}-${b}-${c}`, `${a}.${b}.${c}`, `${a} ${b} ${c}`, `+1 ${a}-${b}-${c}`, `+1 (${a}) ${b}-${c}`, `1-${a}-${b}-${c}`])];
}

const faxKey = (raw: string) => {
  const parsed = normalizeFaxNumber(raw);
  return parsed.ok ? parsed.e164 : null;
};

interface QueryPage<T> { records: T[]; done: boolean; nextRecordsUrl?: string }

async function query<T>(api: SalesforceWriteApi, soql: string) {
  const records: T[] = [];
  let next: string | undefined = `/services/data/${api.apiVersion}/query/?q=${encodeURIComponent(soql)}`;
  while (next) {
    const page: QueryPage<T> = await api.get<QueryPage<T>>(next);
    records.push(...page.records);
    next = page.done ? undefined : page.nextRecordsUrl;
  }
  return records;
}

/** Finds Contacts, then Leads, for values that have no id yet. First match wins. */
async function lookup(api: SalesforceWriteApi, field: "Email" | "Fax", values: Map<string, string[]>, keyOf: (value: string) => string | null) {
  const found = new Map<string, string>();
  const wanted = [...values.keys()];
  for (const [object, filter] of [["Contact", ""], ["Lead", " AND IsConverted = false"]] as const) {
    const left = wanted.filter((key) => !found.has(key));
    if (!left.length) break;
    const terms = [...new Set(left.flatMap((key) => values.get(key) ?? []))];
    for (const part of chunks(terms, LOOKUP_CHUNK)) {
      const rows = await query<{ Id: string; Email?: string | null; Fax?: string | null }>(
        api, `SELECT Id, ${field} FROM ${object} WHERE ${field} IN (${inList(part)})${filter} ORDER BY CreatedDate`,
      );
      for (const row of rows) {
        const value = row[field];
        const key = value ? keyOf(value) : null;
        if (key && values.has(key) && !found.has(key)) found.set(key, row.Id);
      }
    }
  }
  return found;
}

interface CollectionResult { id?: string; success: boolean; errors?: Array<{ statusCode?: string; message?: string }> }

/** Makes sure the campaign allows this member status, adding it when it doesn't. */
async function ensureStatus(api: SalesforceWriteApi, campaignId: string, status: string) {
  const statuses = await query<{ Label: string; SortOrder: number | null; HasResponded: boolean }>(
    api, `SELECT Label, SortOrder, HasResponded FROM CampaignMemberStatus WHERE CampaignId = '${campaignId}'`,
  );
  if (statuses.some((s) => s.Label.toLowerCase() === status.toLowerCase())) return { added: false, label: statuses.find((s) => s.Label.toLowerCase() === status.toLowerCase())!.Label };
  const sortOrder = Math.max(0, ...statuses.map((s) => s.SortOrder ?? 0)) + 1;
  try {
    await api.request("POST", `/services/data/${api.apiVersion}/sobjects/CampaignMemberStatus`, { CampaignId: campaignId, Label: status, SortOrder: sortOrder, HasResponded: false, IsDefault: false });
  } catch (error) {
    throw new Error(`This campaign has no "${status}" member status, and BlastLine couldn't add one (${error instanceof Error ? error.message : "refused"}). Add it to the campaign's Member Statuses in Salesforce.`);
  }
  return { added: true, label: status };
}

/**
 * Records a finished send against a Salesforce Campaign. Only call it with
 * people the send actually reached. Throws when Salesforce can't be used at
 * all (signed out, no access, campaign gone); per-record refusals are counted.
 */
export async function recordCampaignAttribution(
  campaignId: string,
  recipients: AttributionRecipient[],
  channel: "email" | "fax",
  status: string,
  { api }: { api: SalesforceWriteApi },
): Promise<AttributionResult> {
  if (!CAMPAIGN_ID.test(campaignId)) throw new Error("That isn't a valid Salesforce Campaign id.");
  const result: AttributionResult = { campaignId, status, considered: recipients.length, matched: 0, updated: 0, added: 0, unchanged: 0, keptResponded: 0, notFound: 0, failed: 0, errors: [], addedStatus: false };
  const fail = (count: number, message: string) => {
    result.failed += count;
    if (result.errors.length < 5 && !result.errors.includes(message)) result.errors.push(message);
  };

  const campaigns = await query<{ Id: string; IsActive: boolean }>(api, `SELECT Id, IsActive FROM Campaign WHERE Id = '${campaignId}'`);
  if (!campaigns.length) throw new Error("That Salesforce Campaign no longer exists, or your user can't see it.");

  // 1. Who is who: ids from the list first, then lookups by email or fax number.
  const people = new Set<string>();
  const byEmail = new Map<string, string[]>();
  const byFax = new Map<string, string[]>();
  for (const recipient of recipients) {
    const id = recipient.salesforceId?.trim();
    if (id && SALESFORCE_PERSON_ID.test(id)) { people.add(id); continue; }
    if (channel === "email" && recipient.email?.trim()) {
      const email = recipient.email.trim().toLowerCase();
      byEmail.set(email, [email]);
    } else if (channel === "fax" && recipient.fax) {
      const key = faxKey(recipient.fax);
      if (key) byFax.set(key, faxVariants(recipient.fax));
      else result.notFound += 1;
    } else {
      result.notFound += 1;
    }
  }
  const emailIds = byEmail.size ? await lookup(api, "Email", byEmail, (value) => value.trim().toLowerCase()) : new Map<string, string>();
  const faxIds = byFax.size ? await lookup(api, "Fax", byFax, faxKey) : new Map<string, string>();
  result.notFound += byEmail.size - emailIds.size + (byFax.size - faxIds.size);
  for (const id of [...emailIds.values(), ...faxIds.values()]) people.add(id);

  // Two rows can be the same person (a Contact found by email and also listed by id).
  const unique = new Map<string, string>();
  for (const id of people) if (!unique.has(key15(id))) unique.set(key15(id), id);
  const ids = [...unique.values()];
  result.matched = recipients.length - result.notFound;
  if (!ids.length) return result;

  const { added: addedStatus, label } = await ensureStatus(api, campaignId, status);
  result.addedStatus = addedStatus;

  // 2. Who is already a member.
  const existing = new Map<string, { Id: string; Status: string | null; HasResponded: boolean }>();
  for (const part of chunks(ids, CHUNK)) {
    const list = inList(part);
    const rows = await query<{ Id: string; ContactId: string | null; LeadId: string | null; Status: string | null; HasResponded: boolean }>(
      api, `SELECT Id, ContactId, LeadId, Status, HasResponded FROM CampaignMember WHERE CampaignId = '${campaignId}' AND (ContactId IN (${list}) OR LeadId IN (${list}))`,
    );
    for (const row of rows) {
      const person = row.ContactId ?? row.LeadId;
      if (person) existing.set(key15(person), row);
    }
  }

  // 3. Update the members we have, add the ones we don't.
  const updates: Array<Record<string, unknown>> = [];
  const inserts: Array<Record<string, unknown>> = [];
  for (const id of ids) {
    const member = existing.get(key15(id));
    if (!member) {
      inserts.push({ attributes: { type: "CampaignMember" }, CampaignId: campaignId, [id.startsWith("00Q") ? "LeadId" : "ContactId"]: id, Status: label });
    } else if ((member.Status ?? "").toLowerCase() === label.toLowerCase()) {
      result.unchanged += 1;
    } else if (member.HasResponded) {
      result.keptResponded += 1;
    } else {
      updates.push({ attributes: { type: "CampaignMember" }, id: member.Id, Status: label });
    }
  }

  const collections = `/services/data/${api.apiVersion}/composite/sobjects`;
  for (const [records, method, counter] of [[updates, "PATCH", "updated"], [inserts, "POST", "added"]] as const) {
    for (const part of chunks(records, CHUNK)) {
      let outcomes: CollectionResult[];
      try {
        outcomes = await api.request<CollectionResult[]>(method, collections, { allOrNone: false, records: part });
      } catch (error) {
        // Busy or rate limited: stop here, so the whole write-back can be tried again later.
        if (error instanceof SalesforceRequestError && error.transient) throw error;
        fail(part.length, error instanceof Error ? error.message : "Salesforce refused these records.");
        continue;
      }
      outcomes.forEach((outcome) => {
        if (outcome.success) result[counter] += 1;
        else if (outcome.errors?.some((e) => e.statusCode === "DUPLICATE_VALUE")) result.unchanged += 1;
        else fail(1, outcome.errors?.[0]?.message ?? "Salesforce refused this record.");
      });
    }
  }
  return result;
}

/** One line for the send's history, like "2,150 added or updated as Sent, 12 not in Salesforce". */
export function attributionSummary(campaignName: string, result: AttributionResult) {
  const n = (value: number) => value.toLocaleString("en-US");
  const parts = [`${n(result.added + result.updated)} added or updated as ${result.status}`];
  if (result.unchanged) parts.push(`${n(result.unchanged)} already ${result.status}`);
  if (result.keptResponded) parts.push(`${n(result.keptResponded)} already responded, left as is`);
  if (result.notFound) parts.push(`${n(result.notFound)} not found in Salesforce`);
  if (result.failed) parts.push(`${n(result.failed)} refused by Salesforce`);
  return `Linked to Campaign: ${campaignName} | ${parts.join(", ")}`;
}
