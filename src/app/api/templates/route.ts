import { NextResponse } from "next/server";
import { z } from "zod";
import { emailDocumentSchema } from "@/lib/email/document";
import { faxTemplateSchema } from "@/lib/fax/document";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../_respond";

const name = z.string().trim().min(1, "Name the template.");
/** Set to save over an existing template instead of making a new one. */
const id = z.string().optional();
const schema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("email"), id, name, subject: z.string(), document: emailDocumentSchema }),
  z.object({ mode: z.literal("fax"), id, name, subject: z.string(), fax: faxTemplateSchema }),
]);

export const GET = (request: Request) =>
  handle(() => {
    const mode = new URL(request.url).searchParams.get("mode");
    return NextResponse.json({
      templates: getServices().store.listTemplates(mode === "email" || mode === "fax" ? { mode } : {}),
    });
  });

export const POST = (request: Request) =>
  handle(async () => {
    const input = await readJson(request, schema);
    const { store } = getServices();
    if (input.id) {
      const existing = store.listTemplates({ mode: input.mode }).find((template) => template.id === input.id);
      if (!existing) return fail("That template no longer exists. Save it as a new one instead.", 404);
      // Built-ins are restored on every start, so a change there would quietly disappear.
      if (existing.builtIn) return fail("Built-in templates can't be replaced. Save it as a new one instead.");
    }
    return NextResponse.json({ id: store.saveTemplate(input) });
  });

export const DELETE = (request: Request) =>
  handle(() => {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!getServices().store.deleteTemplate(id)) return fail("That template can't be deleted.");
    return NextResponse.json({ ok: true });
  });
