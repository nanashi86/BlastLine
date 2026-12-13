import { NextResponse } from "next/server";
import { z } from "zod";
import { compileEmail } from "@/lib/email/compile";
import { emailDocumentSchema } from "@/lib/email/document";
import { applyMergeTags } from "@/lib/email/merge";
import { compileOptions, getServices } from "@/lib/services";
import { handle, readJson } from "../_respond";

const schema = z.object({
  subject: z.string(),
  document: emailDocumentSchema,
  recipient: z.object({ firstName: z.string(), lastName: z.string(), company: z.string() }),
});

export const POST = (request: Request) =>
  handle(async () => {
    const { subject, document, recipient } = await readJson(request, schema);
    const compiled = compileEmail(document, subject, compileOptions(getServices().store));
    const values = {
      FirstName: recipient.firstName,
      LastName: recipient.lastName,
      Company: recipient.company,
      UnsubscribeUrl: "#",
    };
    return NextResponse.json({
      subject: applyMergeTags(subject, values, { html: false }),
      html: applyMergeTags(compiled.html, values, { html: true }),
      text: applyMergeTags(compiled.text, values, { html: false }),
    });
  });
