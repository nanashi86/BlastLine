import type { RecipientRow } from "@/lib/recipients";
import type { SalesforceAudienceService, SalesforceAudienceSummary, SalesforceMember } from "@/lib/salesforce";
import { REPORT_ROW_LIMIT } from "@/lib/salesforce/live";
import type { LoadOptions, LoadedRecipients, RecipientProvider, SourceRef } from "./types";

const COLUMNS = ["Email", "FirstName", "LastName", "Company", "FaxNumber", "Salesforce Id"];

const toRow = (member: SalesforceMember): RecipientRow => ({
  Email: member.email ?? "",
  FirstName: member.firstName ?? "",
  LastName: member.lastName ?? "",
  Company: member.company ?? "",
  FaxNumber: member.faxNumber ?? "",
  "Salesforce Id": member.id,
});

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "1,200 contacts", "40 leads" for campaigns; "Tabular" for reports. The folder is shown on its own line. */
export function sourceBadges(source: SalesforceAudienceSummary): string[] {
  const badges: string[] = [];
  if (source.contactCount !== undefined || source.leadCount !== undefined) {
    if (source.contactCount) badges.push(count(source.contactCount, "contact", "contacts"));
    if (source.leadCount) badges.push(count(source.leadCount, "lead", "leads"));
    if (!source.contactCount && !source.leadCount) badges.push("No members");
  } else if (source.memberCount !== undefined) {
    badges.push(count(source.memberCount, "member", "members"));
  }
  if (source.format) badges.push(source.format);
  return badges;
}

export const REPORT_CAP_WARNING =
  `Salesforce only sends the first ${REPORT_ROW_LIMIT.toLocaleString("en-US")} rows of a report, so some people may be missing. Add a filter to the report to split it up, or use a Campaign, which has no limit.`;

/** Loads a Campaign or a Report. Salesforce's own opt-outs are honored before anyone reaches the grid. */
export class SalesforceProvider implements RecipientProvider {
  readonly label: string;

  constructor(readonly id: string, private readonly kind: "campaign" | "report", private readonly service: SalesforceAudienceService) {
    this.label = kind === "campaign" ? "Salesforce Campaign" : "Salesforce Report";
  }

  private assertReady() {
    const problem = this.service.setupProblem();
    if (problem) throw new Error(problem);
  }

  async listSources() {
    this.assertReady();
    const sources = this.kind === "campaign" ? await this.service.listCampaigns() : await this.service.listReports();
    return sources.map((source) => ({ id: source.id, name: source.name, description: source.folder, rowCount: source.memberCount, badges: sourceBadges(source) }));
  }

  async load(ref: SourceRef, options: LoadOptions = {}): Promise<LoadedRecipients> {
    if (!("sourceId" in ref)) throw new Error("Choose a Salesforce audience.");
    this.assertReady();
    const fax = options.channel === "fax";
    if (this.kind === "report") {
      const report = await this.service.runReport(ref.sourceId);
      const allowed = report.rows.filter((row) => !(fax ? row.optedOutOfFax : row.optedOutOfEmail));
      return {
        columns: report.columns,
        rows: allowed.map((row) => row.cells),
        optedOut: report.rows.length - allowed.length,
        warning: report.capped ? REPORT_CAP_WARNING : undefined,
      };
    }
    const members = await this.service.getCampaignMembers(ref.sourceId);
    const allowed = members.filter((member) => !(fax ? member.optedOutOfFax : member.optedOutOfEmail));
    return { columns: COLUMNS, rows: allowed.map(toRow), optedOut: members.length - allowed.length };
  }
}
