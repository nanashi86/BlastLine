import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getConfig, isLocalUrl, sendBlockers } from "@/lib/config";
import { renderMessage } from "@/lib/dispatch/engine";
import { compileEmail, embedHostedImages } from "@/lib/email/compile";
import { emailDocumentSchema } from "@/lib/email/document";
import { isValidEmail } from "@/lib/recipients";
import { compileOptions, getServices } from "@/lib/services";
import type { BlastRow, MessageRow } from "@/lib/store";
import { fail, handle, readJson } from "../_respond";

const schema = z.object({
  to: z.string().refine(isValidEmail, "Enter a valid address for the test."),
  subject: z.string().trim().min(1, "Add a subject line."),
  senderName: z.string().trim().min(1, "Add a sender name."),
  senderEmail: z.string().refine(isValidEmail, "Enter a valid sender email address."),
  document: emailDocumentSchema,
  recipient: z.object({ firstName: z.string(), lastName: z.string(), company: z.string() }),
});

export const POST = (request: Request) =>
  handle(async () => {
    const blockers = sendBlockers();
    if (blockers.length) return fail(blockers.join(" "));
    const input = await readJson(request, schema);
    const { store, transport } = getServices();
    const { publicBaseUrl } = getConfig();
    const compiled = compileEmail(input.document, input.subject, compileOptions(store));
    // Inboxes can't reach localhost, so a local test carries its images inside the message.
    const embedded = isLocalUrl(publicBaseUrl)
      ? embedHostedImages(compiled.html, publicBaseUrl, store)
      : { html: compiled.html, images: [] };
    const email = renderMessage(
      {
        subject: `[Test] ${input.subject}`,
        sender_name: input.senderName,
        sender_email: input.senderEmail,
        compiled_html: embedded.html,
        compiled_text: compiled.text,
      } as BlastRow,
      {
        email: input.to.toLowerCase(),
        first_name: input.recipient.firstName,
        last_name: input.recipient.lastName,
        company: input.recipient.company,
      } as MessageRow,
      publicBaseUrl,
    );
    if (embedded.images.length) email.inlineImages = embedded.images;
    const [result] = await transport.sendBatch([email], { idempotencyKey: `test/${randomUUID()}` });
    if (!result.ok) return fail(result.error);
    return NextResponse.json({ ok: true, delivered: transport.id !== "mock" });
  });
