/** One person from Salesforce, flattened from a Contact or a Lead. */
export interface SalesforceMember {
  /** The Contact (003) or Lead (00Q) id. */
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  faxNumber: string | null;
  optedOutOfEmail: boolean;
  optedOutOfFax: boolean;
}

export interface SalesforceAudienceSummary {
  id: string;
  name: string;
  memberCount?: number;
  /** Campaigns: how many of the members are Contacts and how many are Leads. */
  contactCount?: number;
  leadCount?: number;
  /** Reports: the folder it lives in and Tabular or Summary. */
  folder?: string;
  format?: string;
}

/** A report run, kept in the report's own columns so any column works as a merge tag. */
export interface SalesforceReportResult {
  columns: string[];
  rows: Array<{ cells: Record<string, string>; optedOutOfEmail: boolean; optedOutOfFax: boolean }>;
  /** Salesforce stopped at its row limit, so some people are missing. */
  capped: boolean;
}

/**
 * Everything BlastLine needs from Salesforce. The Recipients panel and queue
 * only know this interface, so mock and live connections are interchangeable.
 */
export interface SalesforceAudienceService {
  readonly id: string;
  /** A reason this connection can't be used yet, or null when it's ready. */
  setupProblem(): string | null;
  listCampaigns(): Promise<SalesforceAudienceSummary[]>;
  listReports(): Promise<SalesforceAudienceSummary[]>;
  getCampaignMembers(campaignId: string): Promise<SalesforceMember[]>;
  runReport(reportId: string): Promise<SalesforceReportResult>;
}
