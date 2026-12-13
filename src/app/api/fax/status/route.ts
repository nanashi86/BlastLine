import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { getFaxConfig } from "@/lib/fax/config";
import { getServices } from "@/lib/services";

export async function GET() {
  const fax = getFaxConfig();
  const { transport } = getServices().fax;
  return NextResponse.json({
    provider: transport.id,
    setupProblem: transport.setupProblem(),
    defaultCallerId: fax.defaultCallerId,
    faxesPerSecond: Math.round((Math.min(fax.batchSize, transport.maxBatchSize) * 1000) / fax.waveDelayMs),
    dispatchMode: getConfig().dispatchMode,
  });
}
