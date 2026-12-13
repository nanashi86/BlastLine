import { NextResponse } from "next/server";
import { inspectPdf, PdfRejected } from "@/lib/fax/pdf";
import { getServices } from "@/lib/services";
import { fail, handle } from "../../_respond";

/** Takes the raw PDF as the request body. It's uploaded once, however many people it goes to. */
export const POST = (request: Request) =>
  handle(async () => {
    const data = Buffer.from(await request.arrayBuffer());
    const filename = decodeURIComponent(request.headers.get("x-filename") ?? "document.pdf");
    try {
      const { pages } = await inspectPdf(data);
      return NextResponse.json(getServices().fax.store.saveDocument({ filename, pages, data }));
    } catch (error) {
      if (error instanceof PdfRejected) return fail(error.message, 422);
      throw error;
    }
  });
