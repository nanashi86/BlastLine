import { getServices } from "@/lib/services";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = getServices().fax.store.getDocumentData(id);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, max-age=3600" } });
}
