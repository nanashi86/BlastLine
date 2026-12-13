import { NextResponse } from "next/server";
import { z } from "zod";
import { parseCsv } from "@/lib/providers/csv";
import { autoMapFields, isValidEmail } from "@/lib/recipients";
import { getServices } from "@/lib/services";
import { fail, handle } from "../_respond";

export const GET = () => handle(() => NextResponse.json({ entries: getServices().store.listSuppressions() }));

const addSchema = z.object({ value: z.string().trim().refine(isValidEmail, "Enter a valid email address.") });

/** Adds one address as JSON, or imports an opt-out export sent as a raw CSV body. */
export const POST = (request: Request) =>
  handle(async () => {
    const { store } = getServices();
    if (request.headers.get("content-type")?.includes("application/json")) {
      const { value } = addSchema.parse(await request.json());
      store.suppress(value, "manual");
      return NextResponse.json({ imported: 1 });
    }
    const table = parseCsv(await request.text());
    const column = autoMapFields(table.columns).email;
    if (!column) return fail("No email column found in that file.");
    const emails = table.rows.map((row) => row[column] ?? "").filter(isValidEmail);
    for (const email of emails) store.suppress(email, "imported");
    return NextResponse.json({ imported: emails.length });
  });

export const DELETE = (request: Request) =>
  handle(() => {
    getServices().store.removeSuppression(new URL(request.url).searchParams.get("value") ?? "");
    return NextResponse.json({ ok: true });
  });
