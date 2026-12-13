import { NextResponse } from "next/server";
import { autoMapFaxFields, normalizeFaxNumber } from "@/lib/fax/numbers";
import { parseCsv } from "@/lib/providers/csv";
import { getServices } from "@/lib/services";
import { fail, handle } from "../../_respond";

export const GET = () => handle(() => NextResponse.json({ entries: getServices().fax.store.listSuppressions() }));

/** Adds one number as JSON, or imports a do-not-fax list sent as a raw CSV body. */
export const POST = (request: Request) =>
  handle(async () => {
    const { store } = getServices().fax;
    if (request.headers.get("content-type")?.includes("application/json")) {
      const body = (await request.json()) as { value?: string };
      const number = normalizeFaxNumber(body.value ?? "");
      if (!number.ok) return fail("Enter a valid fax number.");
      store.suppress(number.e164, "manual");
      return NextResponse.json({ imported: 1 });
    }
    const table = parseCsv(await request.text());
    const column = autoMapFaxFields(table.columns).fax;
    if (!column) return fail("No fax number column found in that file.");
    let imported = 0;
    for (const row of table.rows) {
      const number = normalizeFaxNumber(row[column] ?? "");
      if (number.ok) {
        store.suppress(number.e164, "imported");
        imported += 1;
      }
    }
    return NextResponse.json({ imported });
  });

export const DELETE = (request: Request) =>
  handle(() => {
    getServices().fax.store.removeSuppression(new URL(request.url).searchParams.get("value") ?? "");
    return NextResponse.json({ ok: true });
  });
