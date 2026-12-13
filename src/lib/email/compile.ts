import { createHash } from "node:crypto";
import { convert } from "html-to-text";
import juice from "juice";
import { fixFontFamilies } from "./fonts";
export { withFontFallbacks } from "./fonts";
import type { InlineImage } from "@/lib/transports";
import { hasNote, normalizeUrl, noteLinkColor, safeColor, type EmailDocument } from "./document";
import { repairSplitMergeTags } from "./merge";

export interface ImageStore {
  putImage(hash: string, mime: string, data: Buffer): void;
  getImage(hash: string): { mime: string; data: Buffer } | undefined;
}

export interface CompileOptions {
  baseUrl: string;
  postalAddress: string;
  images: ImageStore;
}

export interface CompiledEmail {
  html: string;
  text: string;
}

/** The stylesheet juice turns into inline styles. Outlook and Gmail both read this form. */
const BASE_CSS = `
  body, table, td, p, li, h1, h2, h3, h4 { font-family: Arial, Helvetica, sans-serif; color: #1f2933; }
  p { margin: 0 0 14px; font-size: 15px; line-height: 1.55; }
  h1 { margin: 0 0 14px; font-size: 26px; line-height: 1.25; font-weight: bold; }
  h2 { margin: 0 0 12px; font-size: 21px; line-height: 1.3; font-weight: bold; }
  h3 { margin: 0 0 10px; font-size: 17px; line-height: 1.35; font-weight: bold; }
  ul, ol { margin: 0 0 14px; padding: 0 0 0 26px; }
  li { font-size: 15px; line-height: 1.55; margin: 0 0 4px; }
  li p { margin: 0; }
  a { color: #1558d6; text-decoration: underline; }
  img { max-width: 100%; height: auto; border: 0; }
  blockquote { margin: 0 0 14px; padding: 0 0 0 14px; border-left: 3px solid #cbd2d9; }
  .content table { width: 100%; border-collapse: collapse; margin: 0 0 14px; }
  .content td, .content th { padding: 6px 8px; font-size: 14px; border: 1px solid #cbd2d9; vertical-align: top; text-align: left; }
  .content th { background-color: #f1f3f5; font-weight: bold; }
  .content td p, .content th p { margin: 0; font-size: 14px; }
  .footer, .footer p { font-size: 12px; line-height: 1.5; color: #6b7280; }
  .footer p { margin: 0 0 6px; }
  .footer a { color: #6b7280; }
`;

/**
 * Email clients drop data: URIs (Gmail strips them, Outlook shows a red X), so
 * every pasted image is stored and linked from this app's public URL instead.
 */
export function hostInlineImages(html: string, { baseUrl, images }: Pick<CompileOptions, "baseUrl" | "images">) {
  return html.replace(/src="data:image\/(png|jpe?g|gif|webp);base64,([^"]+)"/gi, (_match, type: string, data: string) => {
    const buffer = Buffer.from(data, "base64");
    const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 32);
    const subtype = type.toLowerCase() === "jpg" ? "jpeg" : type.toLowerCase();
    images.putImage(hash, `image/${subtype}`, buffer);
    return `src="${baseUrl}/api/assets/${hash}"`;
  });
}

/** Swaps hosted image URLs for cid: references, with the image files to send alongside. */
export function embedHostedImages(html: string, baseUrl: string, images: ImageStore) {
  const embedded = new Map<string, InlineImage>();
  const prefix = `${baseUrl}/api/assets/`;
  const output = html.replaceAll(new RegExp(`${prefix.replace(/[.*+?^\${}()|[\]\\/]/g, "\\$&")}([0-9a-f]{32})`, "g"), (match, hash: string) => {
    const image = images.getImage(hash);
    if (!image) return match;
    embedded.set(hash, {
      contentId: hash,
      filename: `${hash}.${image.mime.split("/")[1]}`,
      mime: image.mime,
      content: Buffer.from(image.data).toString("base64"),
    });
    return `cid:${hash}`;
  });
  return { html: output, images: [...embedded.values()] };
}

/** Uploaded images are stored by relative address, so moving servers never breaks a template. */
export const absoluteAssetUrls = (html: string, baseUrl: string) => html.replaceAll('src="/api/assets/', `src="${baseUrl}/api/assets/`);

const escapeText = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (value: string) => escapeText(value).replace(/"/g, "&quot;");

const row = (cell: string) => `<tr>${cell}</tr>`;

function renderHeader({ header }: EmailDocument) {
  if (!header.enabled) return "";
  const brand = header.logoSrc
    ? `<img src="${escapeAttribute(header.logoSrc)}" width="${header.logoWidth}" alt="${escapeAttribute(header.logoAlt)}" style="display:inline-block;width:${header.logoWidth}px;max-width:100%;height:auto;">`
    : `<span style="font-size:22px;font-weight:bold;color:#ffffff;">${escapeText(header.logoAlt)}</span>`;
  const preheader = header.preheader.trim()
    ? row(`<td align="center" style="padding:10px 24px;font-size:12px;line-height:1.4;color:#6b7280;text-align:center;">${escapeText(header.preheader)}</td>`)
    : "";
  return `${preheader}${row(`<td align="left" bgcolor="${escapeAttribute(header.bannerColor)}" style="padding:20px 24px;background-color:${escapeAttribute(header.bannerColor)};text-align:left;">${brand}</td>`)}`;
}

function renderHero({ hero }: EmailDocument) {
  if (!hero.enabled || !hero.imageSrc) return "";
  const image = `<img src="${escapeAttribute(hero.imageSrc)}" width="${hero.width}" alt="${escapeAttribute(hero.alt)}" style="display:block;width:100%;max-width:${hero.width}px;height:auto;margin:0 auto;">`;
  const linked = hero.linkUrl.trim() ? `<a href="${escapeAttribute(normalizeUrl(hero.linkUrl))}">${image}</a>` : image;
  return row(`<td align="center" style="padding:0;">${linked}</td>`);
}

/** Padding sits on the cell, not the link, because Outlook ignores padding on links. */
function renderCta({ cta }: EmailDocument) {
  if (!cta.enabled) return "";
  const background = escapeAttribute(cta.backgroundColor);
  const color = escapeAttribute(cta.textColor);
  return row(`<td align="${cta.align}" style="padding:8px 24px 24px;text-align:${cta.align};">
<table role="presentation" align="${cta.align}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr>
<td align="center" bgcolor="${background}" style="padding:14px 28px;background-color:${background};border-radius:6px;">
<a href="${escapeAttribute(normalizeUrl(cta.url))}" style="font-size:16px;font-weight:bold;line-height:1.3;color:${color};text-decoration:none;">${escapeText(cta.text)}</a>
</td></tr></table></td>`);
}

function renderNote(document: EmailDocument) {
  if (!hasNote(document)) return "";
  const background = safeColor(document.footer.noteBackground, "#ffffff");
  return row(`<td class="note" bgcolor="${background}" style="padding:20px 24px;background-color:${background};text-align:left;">${fixFontFamilies(keepBlankLines(rgbToHex(repairSplitMergeTags(document.footer.note))))}</td>`);
}

/** The note's colors must beat the base stylesheet, so they go in as rules before inlining. */
function noteCss({ footer }: EmailDocument) {
  const color = safeColor(footer.noteTextColor, "#1f2933");
  return `.note, .note p, .note li { color: ${color}; font-size: 14px; line-height: 1.5; }
  .note p { margin: 0 0 10px; }
  .note a { color: ${noteLinkColor(footer.noteBackground)}; }`;
}

function renderFooter({ footer }: EmailDocument, fallbackAddress: string) {
  const socials = footer.socialLinks
    .filter((link) => link.label.trim() && link.url.trim())
    .map((link) => `<a href="${escapeAttribute(normalizeUrl(link.url))}">${escapeText(link.label)}</a>`)
    .join(" &nbsp;|&nbsp; ");
  const address = footer.address.trim() || fallbackAddress;
  const lines = [
    socials && `<p>${socials}</p>`,
    footer.orgName.trim() && `<p>&copy; {{Current_Year}} ${escapeText(footer.orgName)}. All rights reserved.</p>`,
    address && `<p>${escapeText(address)}</p>`,
    `<p>Don't want these emails? <a href="{{UnsubscribeUrl}}">Unsubscribe</a>.</p>`,
  ];
  return row(`<td class="footer" style="padding:20px 24px;text-align:center;border-top:1px solid #dfe3e9;" align="center">${lines.filter(Boolean).join("")}</td>`);
}

function wrapDocument(document: EmailDocument, body: string, subject: string, postalAddress: string) {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${escapeText(subject)}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>${BASE_CSS}${noteCss(document)}</style>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
<tr><td align="center" style="padding:0 0 24px;">
<!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;border-collapse:collapse;">
${renderHeader(document)}
${renderHero(document)}
<tr><td class="content" style="padding:24px;text-align:left;">${body}</td></tr>
${renderCta(document)}
${renderNote(document)}
${renderFooter(document, postalAddress)}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

export function toPlainText(html: string) {
  return convert(html, {
    wordwrap: 78,
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "title", format: "skip" },
      { selector: "a", options: { hideLinkHrefIfSameAsText: true } },
    ],
  });
}

/** Browsers report colors as rgb(), but Outlook's bgcolor attribute only reads hex. */
export const rgbToHex = (html: string) =>
  html.replace(/rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/g, (_match, ...parts: string[]) =>
    `#${parts.slice(0, 3).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`,
  );

/**
 * An empty paragraph has no height in an inbox, though the editor shows it as a blank line.
 * A non-breaking space keeps the line, so spacing typed with Enter survives.
 */
export const keepBlankLines = (html: string) => html.replace(/<p(\s[^>]*)?>\s*(?:<br\s*\/?>\s*)?<\/p>/gi, "<p$1>&nbsp;</p>");

/** Sections in, an email-client-ready document out. Merge tags stay in place. */
export function compileEmail(emailDocument: EmailDocument, subject: string, options: CompileOptions): CompiledEmail {
  const body = fixFontFamilies(keepBlankLines(rgbToHex(repairSplitMergeTags(emailDocument.body))))
    // Editor-only layout hints. Outlook ignores them and they fight the width attributes.
    .replace(/<colgroup>[\s\S]*?<\/colgroup>/g, "")
    .replace(/\s*min-width:\s*[^;"]+;?/g, "");
  const assembled = absoluteAssetUrls(hostInlineImages(wrapDocument(emailDocument, body, subject, options.postalAddress), options), options.baseUrl);
  const html = juice(assembled, {
    removeStyleTags: true,
    preserveMediaQueries: true,
    preserveImportant: true,
    applyAttributesTableElements: true,
    applyWidthAttributes: true,
    applyHeightAttributes: false,
    inlinePseudoElements: false,
  });
  return { html, text: toPlainText(html.replace(/<head>[\s\S]*?<\/head>/, "")) };
}
