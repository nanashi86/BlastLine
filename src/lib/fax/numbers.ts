import { salesforcePersonId, type RecipientRow, type RecipientTable } from "@/lib/recipients";

/** Fax recipient helpers. Safe to import from the browser and the server. */

export type FaxFieldKey = "fax" | "attention" | "firstName" | "facility";
export type FaxMapping = Record<FaxFieldKey, string | null>;

export const FAX_FIELDS: Array<{ key: FaxFieldKey; label: string; required?: boolean }> = [
  { key: "fax", label: "Fax Number", required: true },
  { key: "attention", label: "Attention" },
  { key: "firstName", label: "First Name" },
  { key: "facility", label: "Facility" },
];

const ALIASES: Record<FaxFieldKey, string[]> = {
  fax: ["fax", "faxnumber", "fax#", "faxno", "faxnum", "faxline", "primaryfax", "officefax", "businessfax"],
  attention: ["attention", "attn", "contact", "contactname", "name", "fullname", "recipient"],
  firstName: ["firstname", "first", "fname", "givenname"],
  facility: ["facility", "facilityname", "account", "accountname", "company", "companyname", "practice", "practicename", "organization"],
};

const normalizeHeader = (header: string) => header.toLowerCase().replace(/[\s_.\-/]/g, "");

export function autoMapFaxFields(columns: string[]): FaxMapping {
  const normalized = columns.map((column) => ({ column, key: normalizeHeader(column) }));
  const pick = (field: FaxFieldKey) => {
    for (const alias of ALIASES[field]) {
      const found = normalized.find((c) => c.key === alias);
      if (found) return found.column;
    }
    return field === "fax" ? (normalized.find((c) => c.key.includes("fax"))?.column ?? null) : null;
  };
  return { fax: pick("fax"), attention: pick("attention"), firstName: pick("firstName"), facility: pick("facility") };
}

export const FAX_COLUMN = "Fax Number";

/**
 * Makes any list ready for faxing. A list built for email has no fax column,
 * so one is added at the front, ready to fill in, and mapped.
 */
export function withFaxColumn<T extends { table: RecipientTable; mapping: FaxMapping }>(audience: T): T {
  if (audience.mapping.fax) return audience;
  const mapping = { ...autoMapFaxFields(audience.table.columns), ...keepChosen(audience.mapping) };
  if (mapping.fax) return { ...audience, mapping };
  const columns = audience.table.columns.includes(FAX_COLUMN) ? audience.table.columns : [FAX_COLUMN, ...audience.table.columns];
  return { ...audience, table: { ...audience.table, columns }, mapping: { ...mapping, fax: FAX_COLUMN } };
}

const keepChosen = (mapping: FaxMapping) =>
  Object.fromEntries(Object.entries(mapping).filter(([, column]) => column)) as Partial<FaxMapping>;

export type FaxNumberResult = { ok: true; e164: string } | { ok: false; reason: string };

/**
 * Strips dashes, dots, spaces, and parentheses, then returns E.164. Ten digits
 * are treated as US or Canada. Numbers already written with + are kept as international.
 */
export function normalizeFaxNumber(raw: string): FaxNumberResult {
  const value = raw.trim();
  if (!value) return { ok: false, reason: "No fax number" };
  if (/[^\d\s().+\-]/.test(value)) return { ok: false, reason: "Contains letters or symbols" };
  const international = value.startsWith("+");
  const digits = value.replace(/\D/g, "");

  if (international && !digits.startsWith("1")) {
    return digits.length >= 8 && digits.length <= 15
      ? { ok: true, e164: `+${digits}` }
      : { ok: false, reason: "Wrong number of digits" };
  }
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (national.length !== 10) return { ok: false, reason: "Wrong number of digits" };
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) return { ok: false, reason: "Not a valid US or Canada number" };
  return { ok: true, e164: `+1${national}` };
}

export const formatFaxNumber = (e164: string) =>
  /^\+1\d{10}$/.test(e164) ? `(${e164.slice(2, 5)}) ${e164.slice(5, 8)}-${e164.slice(8)}` : e164;

export interface FaxRecipientRow {
  faxNumber: string;
  attention: string;
  firstName: string;
  facility: string;
  /** The Salesforce Contact or Lead this row came from, when the list says. */
  salesforceId?: string | null;
}

export interface SkippedFaxRow {
  raw: string;
  reason: string;
  attention: string;
  facility: string;
}

export interface FaxRecipientReport {
  recipients: FaxRecipientRow[];
  skipped: SkippedFaxRow[];
  invalid: number;
  duplicates: number;
  suppressed: number;
}

/** Sorts a mapped table into good rows and skipped rows. A bad row never stops the others. */
export function buildFaxRecipients(table: RecipientTable, mapping: FaxMapping, suppressed: Set<string> = new Set()): FaxRecipientReport {
  const report: FaxRecipientReport = { recipients: [], skipped: [], invalid: 0, duplicates: 0, suppressed: 0 };
  if (!mapping.fax) return report;
  const seen = new Set<string>();
  const read = (row: RecipientRow, column: string | null) => (column ? (row[column] ?? "").trim() : "");

  for (const row of table.rows) {
    if (!Object.values(row).some((value) => value?.trim())) continue;
    const raw = read(row, mapping.fax);
    // With no attention column, the first name still gives the cover sheet an addressee.
    const attention = read(row, mapping.attention) || read(row, mapping.firstName);
    const facility = read(row, mapping.facility);
    const skip = (reason: string) => report.skipped.push({ raw, reason, attention, facility });
    const number = normalizeFaxNumber(raw);
    if (!number.ok) {
      report.invalid += 1;
      skip(number.reason);
    } else if (seen.has(number.e164)) {
      report.duplicates += 1;
      skip("Duplicate number");
    } else if (suppressed.has(number.e164)) {
      report.suppressed += 1;
      skip("On the do-not-fax list");
    } else {
      seen.add(number.e164);
      report.recipients.push({ faxNumber: number.e164, attention, firstName: read(row, mapping.firstName), facility, salesforceId: salesforcePersonId(row) });
    }
  }
  return report;
}
