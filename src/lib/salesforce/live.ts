import type { SalesforceAudienceService, SalesforceAudienceSummary, SalesforceMember, SalesforceReportResult } from "./audience";
import type { SalesforceApi } from "./oauth";

interface QueryPage<T> {
  records: T[];
  done: boolean;
  nextRecordsUrl?: string;
}

interface CampaignMemberRecord {
  Id: string;
  ContactId?: string | null;
  LeadId?: string | null;
  Name: string | null;
  Email: string | null;
  FirstName: string | null;
  LastName: string | null;
  CompanyOrAccount: string | null;
  Fax: string | null;
  HasOptedOutOfEmail: boolean | null;
  HasOptedOutOfFax: boolean | null;
}

const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

const assertId = (id: string, what: string) => {
  if (!SALESFORCE_ID.test(id)) throw new Error(`That isn't a valid Salesforce ${what} id.`);
};

/** Ids go into SOQL, so anything that isn't a real Salesforce id is refused. */
export function campaignMemberSoql(campaignId: string) {
  assertId(campaignId, "Campaign");
  return `SELECT Id, ContactId, LeadId, Name, Email, FirstName, LastName, CompanyOrAccount, Fax, HasOptedOutOfEmail, HasOptedOutOfFax FROM CampaignMember WHERE CampaignId = '${campaignId}' ORDER BY LastName, FirstName`;
}

export const ACTIVE_CAMPAIGNS_SOQL = "SELECT Id, Name, NumberOfContacts, NumberOfLeads FROM Campaign WHERE IsActive = true ORDER BY Name LIMIT 1000";
export const REPORTS_SOQL = "SELECT Id, Name, FolderName, Format FROM Report WHERE Format IN ('Tabular', 'Summary') ORDER BY FolderName, Name LIMIT 2000";

/** "Ann Lee" splits into first and last when Salesforce leaves those empty. */
function splitName(record: CampaignMemberRecord) {
  if (record.FirstName || record.LastName || !record.Name) return { firstName: record.FirstName, lastName: record.LastName };
  const parts = record.Name.trim().split(/\s+/);
  return parts.length > 1 ? { firstName: parts.slice(0, -1).join(" "), lastName: parts.at(-1)! } : { firstName: null, lastName: parts[0] };
}

// ---------- Report runs ----------

interface DataCell { label?: string | null; value?: unknown }
interface FactMapEntry { rows?: Array<{ dataCells: DataCell[] }> }
export interface ReportRun {
  allData?: boolean;
  factMap?: Record<string, FactMapEntry>;
  reportMetadata?: { detailColumns?: string[]; reportFormat?: string; name?: string };
  reportExtendedMetadata?: { detailColumnInfo?: Record<string, { label?: string; dataType?: string }> };
}

/** The Analytics API's limit for detail rows in one synchronous run. */
export const REPORT_ROW_LIMIT = 2000;

const EMAIL_OPT_OUT = /(email\s*opt[\s-]*out|opted\s*out\s*of\s*email|hasoptedoutofemail)/i;
const FAX_OPT_OUT = /(fax\s*opt[\s-]*out|opted\s*out\s*of\s*fax|hasoptedoutoffax)/i;

const isTrue = (cell: DataCell | undefined) => {
  if (!cell) return false;
  if (typeof cell.value === "boolean") return cell.value;
  return /^(true|yes|1|checked)$/i.test(String(cell.value ?? cell.label ?? "").trim());
};

/** The label is what Salesforce shows on screen, like a name instead of a record id. */
const cellText = (cell: DataCell | undefined) => {
  if (!cell) return "";
  if (cell.label !== undefined && cell.label !== null && cell.label !== "-") return String(cell.label);
  const { value } = cell;
  return value === null || value === undefined || typeof value === "object" ? "" : String(value);
};

/**
 * Turns a report run into rows. Tabular reports keep their rows under "T!T".
 * Summary reports keep them under each grouping, like "0!T" or "0_1!T", and
 * only the deepest groupings hold rows, so those are the ones read.
 */
export function parseReportRun(run: ReportRun): SalesforceReportResult {
  const keys = run.reportMetadata?.detailColumns ?? [];
  const info = run.reportExtendedMetadata?.detailColumnInfo ?? {};
  const seen = new Map<string, number>();
  const labels = keys.map((key) => {
    const base = (info[key]?.label || key).trim();
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} ${count}`;
  });
  const emailOptOut = labels.findIndex((label, i) => EMAIL_OPT_OUT.test(label) || EMAIL_OPT_OUT.test(keys[i]));
  const faxOptOut = labels.findIndex((label, i) => FAX_OPT_OUT.test(label) || FAX_OPT_OUT.test(keys[i]));
  const kept = labels.map((label, i) => ({ label, i })).filter(({ i }) => i !== emailOptOut && i !== faxOptOut);

  const factMap = run.factMap ?? {};
  const grand = factMap["T!T"]?.rows ?? [];
  let entries: FactMapEntry[];
  if (grand.length) {
    entries = [factMap["T!T"]];
  } else {
    const grouped = Object.entries(factMap).filter(([key, entry]) => key.endsWith("!T") && key !== "T!T" && entry.rows?.length);
    const depth = (key: string) => key.split("!")[0].split("_").length;
    const deepest = Math.max(0, ...grouped.map(([key]) => depth(key)));
    entries = grouped.filter(([key]) => depth(key) === deepest).map(([, entry]) => entry);
  }

  const rows = entries.flatMap((entry) => entry.rows ?? []).map(({ dataCells }) => ({
    cells: Object.fromEntries(kept.map(({ label, i }) => [label, cellText(dataCells[i])])),
    optedOutOfEmail: emailOptOut >= 0 && isTrue(dataCells[emailOptOut]),
    optedOutOfFax: faxOptOut >= 0 && isTrue(dataCells[faxOptOut]),
  }));
  return { columns: kept.map(({ label }) => label), rows, capped: run.allData === false || rows.length >= REPORT_ROW_LIMIT };
}

/**
 * Live Salesforce data as the person who signed in. Campaign members use SOQL
 * and follow nextRecordsUrl, so a 10,000 person campaign comes back whole.
 * Reports run through the Analytics API, which returns at most 2,000 rows.
 */
export class LiveSalesforceAudienceService implements SalesforceAudienceService {
  readonly id = "live";

  constructor(private readonly api: SalesforceApi | null, private readonly problem: string | null = null) {}

  setupProblem() {
    return this.problem ?? (this.api ? null : "Salesforce isn't connected.");
  }

  private get client() {
    const problem = this.setupProblem();
    if (problem || !this.api) throw new Error(problem ?? "Salesforce isn't connected.");
    return this.api;
  }

  private path(rest: string) {
    return `/services/data/${this.client.apiVersion}${rest}`;
  }

  /** Runs SOQL and follows every page. Salesforce sends up to 2,000 records a page. */
  async query<T>(soql: string) {
    const records: T[] = [];
    let next: string | undefined = this.path(`/query/?q=${encodeURIComponent(soql)}`);
    while (next) {
      const page: QueryPage<T> = await this.client.get<QueryPage<T>>(next);
      records.push(...page.records);
      next = page.done ? undefined : page.nextRecordsUrl;
    }
    return records;
  }

  async listCampaigns(): Promise<SalesforceAudienceSummary[]> {
    const rows = await this.query<{ Id: string; Name: string; NumberOfContacts: number | null; NumberOfLeads: number | null }>(ACTIVE_CAMPAIGNS_SOQL);
    return rows.map((row) => ({
      id: row.Id,
      name: row.Name,
      memberCount: (row.NumberOfContacts ?? 0) + (row.NumberOfLeads ?? 0),
      contactCount: row.NumberOfContacts ?? 0,
      leadCount: row.NumberOfLeads ?? 0,
    }));
  }

  /**
   * SOQL on Report can filter to Tabular and Summary, and it sees every report
   * the user can open. The Analytics API's own list only has recently viewed
   * reports, so it is the fallback if the SOQL is refused.
   */
  async listReports(): Promise<SalesforceAudienceSummary[]> {
    try {
      const rows = await this.query<{ Id: string; Name: string; FolderName: string | null; Format: string }>(REPORTS_SOQL);
      return rows.map((row) => ({ id: row.Id, name: row.Name, folder: row.FolderName ?? undefined, format: row.Format }));
    } catch (error) {
      try {
        const recent = await this.client.get<Array<{ id: string; name: string }>>(this.path("/analytics/reports"));
        return recent.map((report) => ({ id: report.id, name: report.name }));
      } catch {
        throw error;
      }
    }
  }

  async getCampaignMembers(campaignId: string): Promise<SalesforceMember[]> {
    const rows = await this.query<CampaignMemberRecord>(campaignMemberSoql(campaignId));
    return rows.map((row) => ({
      // The person, not the membership, so a linked send can write back to them.
      id: row.ContactId || row.LeadId || row.Id,
      email: row.Email,
      ...splitName(row),
      company: row.CompanyOrAccount,
      faxNumber: row.Fax,
      optedOutOfEmail: Boolean(row.HasOptedOutOfEmail),
      optedOutOfFax: Boolean(row.HasOptedOutOfFax),
    }));
  }

  async runReport(reportId: string): Promise<SalesforceReportResult> {
    assertId(reportId, "Report");
    const run = await this.client.get<ReportRun>(this.path(`/analytics/reports/${reportId}?includeDetails=true`));
    const format = run.reportMetadata?.reportFormat;
    if (format && format !== "TABULAR" && format !== "SUMMARY") {
      throw new Error("BlastLine reads Tabular and Summary reports. Change this report's format in Salesforce, or pick another.");
    }
    const result = parseReportRun(run);
    if (!result.columns.length) throw new Error("That report has no columns to read. Add fields like Email and Name in Salesforce.");
    return result;
  }
}
