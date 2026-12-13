import { NextResponse } from "next/server";
import { formatFaxNumber } from "@/lib/fax/numbers";
import { applyMergeTags } from "@/lib/email/merge";
import { getDb } from "@/lib/db";
import { AttributionStore } from "@/lib/salesforce/attribution-runner";
import { getServices } from "@/lib/services";
import { fail, handle } from "../../../_respond";

const VISIBLE_ROWS = 500;
type Context = { params: Promise<{ mode: string; id: string }> };

const countBuckets = (rows: Array<{ bucket: string }>) => {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.bucket] = (counts[row.bucket] ?? 0) + 1;
  return counts;
};

/** The full picture of one send: snapshot, status counts, and recipients. */
export const GET = (request: Request, { params }: Context) =>
  handle(async () => {
    const { mode, id } = await params;
    const bucket = new URL(request.url).searchParams.get("bucket") ?? undefined;
    const { store, fax, transport } = getServices();
    const link = new AttributionStore(getDb()).get(mode === "fax" ? "fax" : "email", id);
    const attribution = link ? { status: link.status, summary: link.summary, campaignId: link.campaignId } : null;

    if (mode === "fax") {
      const blast = fax.store.getBlast(id);
      if (!blast) return fail("That send was not found.", 404);
      const rows = fax.store.recipientStatuses(id);
      return NextResponse.json({
        subject: blast.reference,
        from: `${blast.from_name}, ${formatFaxNumber(blast.caller_id)}`,
        hasCover: Boolean(blast.cover_json),
        pagesEach: blast.total_pages,
        counts: countBuckets(rows),
        recipients: (bucket ? rows.filter((row) => row.bucket === bucket) : rows).slice(0, VISIBLE_ROWS),
        retryable: rows.filter((row) => row.bucket === "bounced" && !/digits|symbols|valid|Duplicate|do-not-fax|No fax/.test(row.reason)).length,
        attribution,
      });
    }

    const blast = store.getBlast(id);
    if (!blast) return fail("That send was not found.", 404);
    const first = store.firstRecipient(id);
    const values = { FirstName: first?.first_name ?? "", LastName: first?.last_name ?? "", Company: first?.company ?? "", UnsubscribeUrl: "#" };
    const rows = store.recipientStatuses(id);
    return NextResponse.json({
      subject: applyMergeTags(blast.subject, values, { html: false }),
      from: `${blast.sender_name} <${blast.sender_email}>`,
      sampleRecipient: first?.email ?? null,
      html: applyMergeTags(blast.compiled_html, values, { html: true }),
      counts: countBuckets(rows),
      recipients: (bucket ? rows.filter((row) => row.bucket === bucket) : rows).slice(0, VISIBLE_ROWS),
      retryable: store.failureDetails(id, 100_000).filter((failure) => failure.retryable).length,
      canCheckDelivery: Boolean(transport.getDeliveryStatus),
      attribution,
    });
  });
