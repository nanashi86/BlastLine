/** Recipient types and helpers. Safe to import from the browser and the server. */

export type RecipientRow = Record<string, string>;

export interface RecipientTable {
  columns: string[];
  rows: RecipientRow[];
}

export const isFaxColumn = (column: string) => /fax/i.test(column);
export const isEmailColumn = (column: string) => /e-?mail/i.test(column);

export type FieldKey = "email" | "firstName" | "lastName" | "company";
export type FieldMapping = Record<FieldKey, string | null>;

export const FIELD_LABELS: Record<FieldKey, string> = {
  email: "Email",
  firstName: "First Name",
  lastName: "Last Name",
  company: "Company",
};

const FIELD_ALIASES: Record<FieldKey, string[]> = {
  email: ["email", "emailaddress", "mail", "workemail", "contactemail", "primaryemail"],
  firstName: ["firstname", "first", "fname", "givenname", "contactfirstname"],
  lastName: ["lastname", "last", "lname", "surname", "familyname", "contactlastname"],
  company: ["company", "companyname", "account", "accountname", "organization", "organisation", "practice", "facility"],
};

const normalizeHeader = (header: string) => header.toLowerCase().replace(/[\s_.-]/g, "");

export function autoMapFields(columns: string[]): FieldMapping {
  const normalized = columns.map((column) => ({ column, key: normalizeHeader(column) }));
  const pick = (field: FieldKey) => {
    const aliases = FIELD_ALIASES[field].map(normalizeHeader);
    for (const alias of aliases) {
      const exact = normalized.find((c) => c.key === alias);
      if (exact) return exact.column;
    }
    // "Email Address (work)" and similar. Only email is loose enough to allow this.
    if (field === "email") return normalized.find((c) => c.key.includes("email"))?.column ?? null;
    return null;
  };
  return {
    email: pick("email"),
    firstName: pick("firstName"),
    lastName: pick("lastName"),
    company: pick("company"),
  };
}

const EMAIL_PATTERN = /^[^\s@"(),:;<>[\]\\]+@[^\s@"(),:;<>[\]\\]+\.[A-Za-z]{2,}$/;

export const isValidEmail = (value: string) => EMAIL_PATTERN.test(value.trim());
export const normalizeEmail = (value: string) => value.trim().toLowerCase();

export interface Recipient {
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  fields: RecipientRow;
}

export interface RecipientReport {
  recipients: Recipient[];
  invalid: number;
  duplicates: number;
  blankEmail: number;
  suppressed: number;
  missingFirstName: number;
  missingLastName: number;
  missingCompany: number;
}

/** Turns a mapped table into the people who will really get the email. */
export function buildRecipients(table: RecipientTable, mapping: FieldMapping, suppressed: Set<string> = new Set()): RecipientReport {
  const report: RecipientReport = {
    recipients: [],
    invalid: 0,
    duplicates: 0,
    blankEmail: 0,
    suppressed: 0,
    missingFirstName: 0,
    missingLastName: 0,
    missingCompany: 0,
  };
  if (!mapping.email) return report;
  const seen = new Set<string>();
  for (const row of table.rows) {
    const raw = (row[mapping.email] ?? "").trim();
    if (!raw) {
      // A completely empty row is not a data problem worth reporting.
      if (Object.values(row).some((value) => value?.trim())) report.blankEmail += 1;
      continue;
    }
    if (!isValidEmail(raw)) {
      report.invalid += 1;
      continue;
    }
    const email = normalizeEmail(raw);
    if (seen.has(email)) {
      report.duplicates += 1;
      continue;
    }
    seen.add(email);
    if (suppressed.has(email)) {
      report.suppressed += 1;
      continue;
    }
    const read = (key: FieldKey) => {
      const column = mapping[key];
      return column ? (row[column] ?? "").trim() : "";
    };
    const recipient: Recipient = {
      email,
      firstName: read("firstName"),
      lastName: read("lastName"),
      company: read("company"),
      fields: row,
    };
    if (!recipient.firstName) report.missingFirstName += 1;
    if (!recipient.lastName) report.missingLastName += 1;
    if (!recipient.company) report.missingCompany += 1;
    report.recipients.push(recipient);
  }
  return report;
}

/** A Contact (003) or Lead (00Q) id, 15 or 18 characters. Campaign member ids (00v) don't count. */
export const SALESFORCE_PERSON_ID = /^(003|00Q)[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;

/**
 * The Salesforce Contact or Lead behind a row, when the list has one. Campaigns
 * load a "Salesforce Id" column, and reports or CSV exports often have
 * "Contact ID" or "Lead ID". Any column with "id" in its name is checked.
 */
export function salesforcePersonId(row: RecipientRow): string | null {
  for (const [column, value] of Object.entries(row)) {
    const text = (value ?? "").trim();
    if (/\bid\b|id$/i.test(column.trim()) && SALESFORCE_PERSON_ID.test(text)) return text;
  }
  return null;
}
