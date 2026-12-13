import { NextResponse } from "next/server";
import { getConfig, isSandbox, sendBlockers } from "@/lib/config";

export async function GET() {
  const config = getConfig();
  return NextResponse.json({
    provider: config.emailProvider,
    sandbox: isSandbox(config),
    blockers: sendBlockers(config),
    hasPostalAddress: Boolean(config.postalAddress),
    accountEmail: config.accountEmail,
    dispatchMode: config.dispatchMode,
    emailsPerSecond: Math.round((config.batchSize * 1000) / config.batchDelayMs),
  });
}
