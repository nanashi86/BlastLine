import type { SalesforceAudienceService, SalesforceAudienceSummary, SalesforceMember, SalesforceReportResult } from "./audience";

const FIRST = ["Ana", "Sam", "Mei", "Jon", "Priya", "Luis", "Grace", "Omar", "Elena", "David", "Nia", "Tom"];
const LAST = ["Reyes", "Okafor", "Tanaka", "Fischer", "Nair", "Silva", "Boyd", "Haddad", "Rossi", "Cole", "Mensah", "Ward"];
const ACCOUNTS = ["Northgate Clinic", "Lakeside Family Medicine", "Harbor Pediatrics", "Summit Urgent Care", "Riverbend Health", "Cedar Hills Internal Medicine"];

const campaign = (id: string, name: string, contactCount: number, leadCount: number): SalesforceAudienceSummary =>
  ({ id, name, contactCount, leadCount, memberCount: contactCount + leadCount });
const report = (id: string, name: string, folder: string, format: string, memberCount: number): SalesforceAudienceSummary =>
  ({ id, name, folder, format, memberCount });

const CAMPAIGNS: SalesforceAudienceSummary[] = [
  campaign("701MOCK0001", "Spring Client Bulletin", 2610, 250),
  campaign("701MOCK0002", "Fall Client Update", 2140, 0),
  campaign("701MOCK0003", "New Test Menu Launch", 300, 40),
  campaign("701MOCK0004", "East Region Webinar Invite", 180, 95),
  campaign("701MOCK0005", "Pediatrics Outreach Q4", 410, 0),
  campaign("701MOCK0006", "Urgent Care Prospects", 0, 520),
];

const REPORTS: SalesforceAudienceSummary[] = [
  report("00OMOCK0001", "All Active Practice Contacts", "Marketing Reports", "Tabular", 2400),
  report("00OMOCK0002", "East Region Contacts", "Commercial Ops", "Summary", 620),
  report("00OMOCK0003", "Contacts by Account Owner", "Commercial Ops", "Summary", 1180),
  report("00OMOCK0004", "Open Leads, Last 90 Days", "Sales", "Tabular", 470),
];

/** Stable fake people, so a list loads the same way every time. */
function members(prefix: string, count: number): SalesforceMember[] {
  return Array.from({ length: count }, (_, i) => {
    const first = FIRST[i % FIRST.length];
    const last = LAST[(i * 7) % LAST.length];
    return {
      id: `003${prefix}${String(i).padStart(8, "0")}`,
      email: i % 97 === 96 ? null : `${first}.${last}.${i}@example.com`.toLowerCase(),
      firstName: first,
      lastName: last,
      company: ACCOUNTS[i % ACCOUNTS.length],
      // One in 53 is left unusable, so skipped numbers can be seen working.
      faxNumber: i % 53 === 52 ? "555-12" : `214-${500 + (i % 400)}-${String(2000 + i).padStart(4, "0")}`,
      optedOutOfEmail: i % 41 === 40,
      optedOutOfFax: i % 61 === 60,
    };
  });
}

export class MockSalesforceAudienceService implements SalesforceAudienceService {
  readonly id = "mock";

  setupProblem() {
    return null;
  }

  async listCampaigns() {
    return CAMPAIGNS;
  }

  async listReports() {
    return REPORTS;
  }

  private build(list: SalesforceAudienceSummary[], id: string) {
    const found = list.find((item) => item.id === id);
    if (!found) throw new Error("That Salesforce audience was not found.");
    return members(id.slice(-4), found.memberCount ?? 0);
  }

  async getCampaignMembers(campaignId: string) {
    return this.build(CAMPAIGNS, campaignId);
  }

  /** Sample reports come back in report-style column names, like a real Contacts report. */
  async runReport(reportId: string): Promise<SalesforceReportResult> {
    const members = this.build(REPORTS, reportId);
    return {
      columns: ["First Name", "Last Name", "Email", "Fax", "Account Name"],
      rows: members.map((m) => ({
        cells: { "First Name": m.firstName ?? "", "Last Name": m.lastName ?? "", Email: m.email ?? "", Fax: m.faxNumber ?? "", "Account Name": m.company ?? "" },
        optedOutOfEmail: m.optedOutOfEmail,
        optedOutOfFax: m.optedOutOfFax,
      })),
      capped: false,
    };
  }
}
