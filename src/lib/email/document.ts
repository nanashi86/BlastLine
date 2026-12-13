import { z } from "zod";

/**
 * An email is a stack of sections, like a Pardot layout. Safe to import from
 * the browser and the server. The body stays Tiptap HTML; the other sections
 * are plain fields, so they can't be broken by editing.
 */
export const emailDocumentSchema = z.object({
  header: z.object({
    enabled: z.boolean(),
    preheader: z.string(),
    logoSrc: z.string(),
    logoAlt: z.string(),
    logoWidth: z.number().int().min(40).max(640),
    bannerColor: z.string(),
  }),
  hero: z.object({
    enabled: z.boolean(),
    imageSrc: z.string(),
    alt: z.string(),
    linkUrl: z.string(),
    width: z.number().int().min(1).max(640),
  }),
  body: z.string(),
  cta: z.object({
    enabled: z.boolean(),
    text: z.string(),
    url: z.string(),
    backgroundColor: z.string(),
    textColor: z.string(),
    align: z.enum(["left", "center", "right"]),
  }),
  footer: z.object({
    // Defaults keep drafts and templates saved before the closing note existed.
    note: z.string().default(""),
    noteBackground: z.string().default("#ffffff"),
    noteTextColor: z.string().default("#1f2933"),
    orgName: z.string(),
    address: z.string(),
    socialLinks: z.array(z.object({ label: z.string(), url: z.string() })),
  }),
});

export type EmailDocument = z.infer<typeof emailDocumentSchema>;

export const BODY_PLACEHOLDER = "Paste this week's update here.";

export function blankDocument(): EmailDocument {
  return {
    header: { enabled: false, preheader: "", logoSrc: "", logoAlt: "Your organization", logoWidth: 180, bannerColor: "#14233C" },
    hero: { enabled: false, imageSrc: "", alt: "", linkUrl: "", width: 640 },
    body: "",
    cta: { enabled: false, text: "Learn more", url: "", backgroundColor: "#FFC72C", textColor: "#14233C", align: "center" },
    footer: { note: "", noteBackground: "#ffffff", noteTextColor: "#1f2933", orgName: "", address: "", socialLinks: [] },
  };
}

/** Reads a stored document, falling back to blank if it predates this shape. */
export function parseDocument(value: unknown): EmailDocument {
  const parsed = emailDocumentSchema.safeParse(value);
  return parsed.success ? parsed.data : blankDocument();
}

export const normalizeUrl = (url: string) => {
  const trimmed = url.trim();
  return /^(https?:|mailto:|tel:|\{\{|#)/i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

export const hasNote = (document: EmailDocument) => Boolean(document.footer.note.replace(/<[^>]*>/g, "").trim());

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Colors go into a stylesheet, so anything that isn't a plain hex value is replaced. */
export const safeColor = (value: string, fallback: string) => (HEX_COLOR.test(value) ? value : fallback);

/** Links in the closing note stay readable on a dark or a light band. */
export function noteLinkColor(background: string) {
  const channels = [1, 3, 5].map((start) => Number.parseInt(safeColor(background, "#ffffff").slice(start, start + 2), 16));
  const brightness = (channels[0] * 299 + channels[1] * 587 + channels[2] * 114) / 1000;
  return brightness < 128 ? "#8ab4f8" : "#1558d6";
}

export const bodyHasContent = (document: EmailDocument) =>
  Boolean(document.body.replace(/<[^>]*>/g, "").trim()) || document.body.includes("<img");

/** Every field that can hold a merge tag. */
export function documentText(document: EmailDocument) {
  const { header, hero, body, cta, footer } = document;
  return [
    header.enabled ? header.preheader : "",
    hero.enabled ? hero.alt : "",
    body,
    cta.enabled ? `${cta.text} ${cta.url}` : "",
    footer.note,
    footer.orgName,
    footer.address,
  ].join(" ");
}

/** What must be finished before this email can go out. */
export function documentProblems(document: EmailDocument) {
  const problems: string[] = [];
  if (!bodyHasContent(document) && !(document.hero.enabled && document.hero.imageSrc)) problems.push("Write the email.");
  if (document.body.includes(BODY_PLACEHOLDER)) problems.push("Replace the sample text in the body.");
  if (document.hero.enabled && !document.hero.imageSrc) problems.push("Add a hero image, or turn that section off.");
  if (document.cta.enabled && !document.cta.text.trim()) problems.push("Add text to the button.");
  if (document.cta.enabled && !document.cta.url.trim()) problems.push("Add a link to the button.");
  return problems;
}
