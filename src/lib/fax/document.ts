import { z } from "zod";
import { invalidCountdownTags, resolveCountdownTags } from "@/lib/countdown";

/** The fax cover sheet. Safe to import from the browser and the server. */
export const coverSheetSchema = z.object({
  attention: z.string(),
  department: z.string(),
  callbackPhone: z.string(),
  memo: z.string(),
  /** Required on the first page of a fax advertisement. Printed at the bottom of the cover. */
  optOutNotice: z.string(),
});

export type CoverSheet = z.infer<typeof coverSheetSchema>;

export const emptyCoverSheet = (): CoverSheet => ({
  attention: "{{Attention}}",
  department: "",
  callbackPhone: "",
  memo: "",
  optOutNotice: "",
});

export const faxTemplateSchema = z.object({
  fromName: z.string(),
  includeCover: z.boolean(),
  cover: coverSheetSchema,
});

export type FaxTemplateContent = z.infer<typeof faxTemplateSchema>;

export const parseFaxContent = (value: unknown): FaxTemplateContent => {
  const parsed = faxTemplateSchema.safeParse(value);
  return parsed.success ? parsed.data : { fromName: "", includeCover: true, cover: emptyCoverSheet() };
};

export const totalFaxPages = (pdfPages: number, includeCover: boolean) => pdfPages + (includeCover ? 1 : 0);

const FAX_TAGS = new Set(["Attention", "FirstName", "Facility"]);
const TAG_PATTERN = /\{\{\s*([A-Za-z_]+)\s*(?:\|\s*([^{}]*?)\s*)?\}\}/g;

export interface FaxTagValues {
  attention: string;
  firstName: string;
  facility: string;
}

export function applyFaxTags(source: string, values: FaxTagValues) {
  return resolveCountdownTags(source).replace(TAG_PATTERN, (match, tag: string, fallback?: string) => {
    if (!FAX_TAGS.has(tag)) return match;
    const value = { Attention: values.attention, FirstName: values.firstName, Facility: values.facility }[tag];
    return value || fallback || "";
  });
}

export const unknownFaxTags = (source: string) => [
  ...[...source.matchAll(TAG_PATTERN)].map((match) => match[1]).filter((tag) => !FAX_TAGS.has(tag)),
  ...invalidCountdownTags(source),
];
