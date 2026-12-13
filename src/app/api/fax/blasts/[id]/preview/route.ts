import { renderCoverSheetPdf } from "@/lib/fax/pdf";
import type { CoverSheet } from "@/lib/fax/document";
import { getServices } from "@/lib/services";

/** The first recipient's cover sheet, or the document itself when the fax had no cover. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { store } = getServices().fax;
  const blast = store.getBlast(id);
  if (!blast) return new Response("Not found", { status: 404 });
  const first = store.firstRecipient(id);
  const data = blast.cover_json
    ? await renderCoverSheetPdf({
        cover: JSON.parse(blast.cover_json) as CoverSheet,
        recipient: {
          attention: first?.attention ?? "",
          firstName: first?.first_name ?? "",
          facility: first?.facility ?? "",
          faxNumber: first?.fax_number ?? "",
        },
        fromName: blast.from_name,
        callerId: blast.caller_id,
        reference: blast.reference,
        totalPages: blast.total_pages,
        sentAt: new Date(blast.started_at ?? blast.created_at),
      })
    : store.getDocumentData(blast.document_id);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), { headers: { "Content-Type": "application/pdf" } });
}
