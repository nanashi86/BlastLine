import type { DB } from "@/lib/db";
import { getDb } from "@/lib/db";
import type { SalesforceAudienceService } from "./audience";
import { LiveSalesforceAudienceService } from "./live";
import { MockSalesforceAudienceService } from "./mock";
import { activeOAuthConfig, EXPIRED_MESSAGE, oauthSetupProblem, oauthStarted, readActiveSession, SessionSalesforceApi, SIGNED_OUT_MESSAGE } from "./oauth";

type Env = Record<string, string | undefined>;

/** Sample data is only for a copy of BlastLine with no Salesforce app set up. */
export const usesSampleSalesforce = (env: Env = process.env) => !oauthStarted(env) && env.SALESFORCE_MODE !== "live";

/**
 * The one place that decides where Salesforce data comes from:
 * - no Salesforce settings at all: sample data
 * - settings present but nobody signed in: live, with a "Sign in" message
 * - signed in: live data as that user, refreshed with the stored token
 */
export function createSalesforceAudienceService(env: Env = process.env, db?: DB, fetcher?: typeof fetch): SalesforceAudienceService {
  if (usesSampleSalesforce(env)) return new MockSalesforceAudienceService();
  const problem = oauthSetupProblem(env);
  if (problem) return new LiveSalesforceAudienceService(null, problem);
  const database = db ?? getDb();
  const config = activeOAuthConfig(database, env)!;
  const session = readActiveSession(database, config);
  if (!session) return new LiveSalesforceAudienceService(null, SIGNED_OUT_MESSAGE);
  if (session.expired) return new LiveSalesforceAudienceService(null, EXPIRED_MESSAGE);
  return new LiveSalesforceAudienceService(new SessionSalesforceApi(database, config, fetcher));
}

export type { SalesforceAudienceService, SalesforceAudienceSummary, SalesforceMember, SalesforceReportResult } from "./audience";

/** The signed-in API for writing back, or the reason it can't be used right now. */
export function salesforceWriteApi(db: DB, env: Env = process.env, fetcher?: typeof fetch): { api: SessionSalesforceApi } | { problem: string; waiting: boolean } {
  if (usesSampleSalesforce(env)) return { problem: "Sample Salesforce data is in use, so nothing was written back.", waiting: false };
  const problem = oauthSetupProblem(env);
  if (problem) return { problem, waiting: true };
  const config = activeOAuthConfig(db, env)!;
  const session = readActiveSession(db, config);
  if (!session) return { problem: "Waiting for a Salesforce sign-in to write back.", waiting: true };
  if (session.expired) return { problem: "Waiting for Salesforce sign-in: it expired. Sign in again in Settings.", waiting: true };
  return { api: new SessionSalesforceApi(db, config, fetcher) };
}
