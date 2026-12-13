import { recipientsCsv } from "@/lib/history";
import { getServices } from "@/lib/services";

/** Downloads every failed recipient, ready to fix and upload again. */
export async function GET(_request: Request, { params }: { params: Promise<{ mode: string; id: string }> }) {
  const { mode, id } = await params;
  const { store, fax } = getServices();
  const rows = mode === "fax" ? fax.store.recipientStatuses(id, { bucket: "bounced" }) : store.recipientStatuses(id, { bucket: "bounced" });
  return new Response(recipientsCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="blastline-failed-${id.slice(0, 8)}.csv"`,
    },
  });
}
