/**
 * Fonts that are safe in email. Inboxes can't download fonts reliably, so each
 * one lists the closest fallbacks for computers that don't have it installed.
 */
export const EMAIL_FONTS = [
  { label: "Segoe UI", stack: "'Segoe UI', Tahoma, Arial, sans-serif" },
  { label: "Helvetica Neue", stack: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
  { label: "Calibri", stack: "Calibri, Carlito, Arial, sans-serif" },
  { label: "Public Sans", stack: "'Public Sans', 'Segoe UI', Arial, sans-serif" },
  { label: "Arial", stack: "Arial, Helvetica, sans-serif" },
  { label: "Verdana", stack: "Verdana, Geneva, sans-serif" },
  { label: "Tahoma", stack: "Tahoma, Verdana, sans-serif" },
  { label: "Trebuchet MS", stack: "'Trebuchet MS', Tahoma, Arial, sans-serif" },
  { label: "Georgia", stack: "Georgia, 'Times New Roman', serif" },
] as const;

const normalize = (family: string) => family.replace(/["']/g, "").replace(/\s*,\s*/g, ",").trim().toLowerCase();

/** Finds a font by its full stack, whichever quotes the browser put around the names. */
export const matchFont = (family: string | null | undefined) =>
  family ? EMAIL_FONTS.find((font) => normalize(font.stack) === normalize(family))?.stack : undefined;

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif)$/i;
const SERIF_HINT = /times|georgia|garamond|cambria|serif|book antiqua|palatino|baskerville/i;
const WEIGHT_WORDS = /\s+(thin|extralight|light|regular|medium|semibold|bold|extrabold|black)$/i;

/** Gives a font list its closest email-safe backups, so a missing font never falls to Times. */
export function withFontFallbacks(value: string) {
  const names = value.replace(/&quot;/g, '"').split(",").map((name) => name.replace(/["']/g, "").trim()).filter(Boolean);
  if (names.length === 0 || names.some((name) => GENERIC.test(name))) return value;
  const base = names[0].replace(WEIGHT_WORDS, "");
  const known = EMAIL_FONTS.find((font) => font.label.toLowerCase() === base.toLowerCase());
  const backups = known
    ? known.stack.split(",").map((name) => name.replace(/["']/g, "").trim())
    : SERIF_HINT.test(names.join(" ")) ? ["Georgia", "Times New Roman", "serif"] : ["Arial", "Helvetica", "sans-serif"];
  const all = [...new Set([...names, ...backups])];
  return all.map((name) => (/\s/.test(name) ? `'${name}'` : name)).join(", ");
}

/** Adds backups to every font-family in a block of HTML. Safe in the browser and on the server. */
export const fixFontFamilies = (html: string) =>
  html.replace(/(style="[^"]*?font-family:\s*)((?:[^;"&]|&quot;|&(?!quot;))+)/gi, (_match, before: string, value: string) => before + withFontFallbacks(value.trim()));

