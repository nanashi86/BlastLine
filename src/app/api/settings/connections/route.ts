import { NextResponse } from "next/server";
import { getConfig, isLocalUrl, isSandbox } from "@/lib/config";
import { usesSampleSalesforce } from "@/lib/salesforce";
import { getServices } from "@/lib/services";
import { handle } from "../../_respond";

/** What is connected, for the Settings screen. Reports whether secrets are set, never their values. */
export const GET = () =>
  handle(() => {
    const config = getConfig();
    const fax = getServices().fax.transport;
    return NextResponse.json({
      email: { provider: config.emailProvider, sandbox: isSandbox(config), verifiedDomain: config.verifiedDomain || null },
      fax: { provider: fax.id, problem: fax.setupProblem() },
      salesforce: { live: !usesSampleSalesforce() },
      publicUrl: { value: config.publicBaseUrl, isPublic: !isLocalUrl(config.publicBaseUrl) },
      postalAddress: Boolean(config.postalAddress),
      unsubscribeSecret: Boolean(process.env.UNSUBSCRIBE_SECRET),
      signIn: Boolean(process.env.BASIC_AUTH),
      scheduling: config.dispatchMode === "worker" ? "Runs inside BlastLine while it is on" : "Needs a cron job calling /api/dispatch/tick",
    });
  });
