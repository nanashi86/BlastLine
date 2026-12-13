import { NextResponse } from "next/server";
import { z } from "zod";
import { getProvider } from "@/lib/providers";
import { autoMapFields } from "@/lib/recipients";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../../_respond";

const schema = z.object({
  provider: z.string(),
  channel: z.enum(["email", "fax"]).optional(),
  ref: z.union([z.object({ sourceId: z.string() }), z.object({ text: z.string(), filename: z.string().optional() })]),
});

export const POST = (request: Request) =>
  handle(async () => {
    const { provider: id, ref, channel } = await readJson(request, schema);
    const provider = getProvider(id, getServices().store);
    if (!provider) return fail("Unknown recipient source.");
    const { optedOut, warning, ...table } = await provider.load(ref, { channel });
    return NextResponse.json({ table, mapping: autoMapFields(table.columns), optedOut: optedOut ?? 0, warning: warning ?? null });
  });
