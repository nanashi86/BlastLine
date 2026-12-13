import { NextResponse } from "next/server";
import { applyMergeTags } from "@/lib/email/merge";
import { getServices } from "@/lib/services";
import { fail, handle } from "../../../_respond";

/** The email as stored at send time, personalized for the first recipient. */
export const GET = (_request: Request, { params }: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const { id } = await params;
    const { store } = getServices();
    const blast = store.getBlast(id);
    if (!blast) return fail("That send was not found.", 404);
    const first = store.firstRecipient(id);
    const values = {
      FirstName: first?.first_name ?? "",
      LastName: first?.last_name ?? "",
      Company: first?.company ?? "",
      UnsubscribeUrl: "#",
    };
    return NextResponse.json({
      subject: applyMergeTags(blast.subject, values, { html: false }),
      from: `${blast.sender_name} <${blast.sender_email}>`,
      sampleRecipient: first?.email ?? null,
      html: applyMergeTags(blast.compiled_html, values, { html: true }),
      failures: store.failureDetails(id),
      canCheckDelivery: Boolean(getServices().transport.getDeliveryStatus),
    });
  });
