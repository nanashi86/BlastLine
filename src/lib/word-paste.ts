/**
 * Turns the HTML Microsoft Word puts on the clipboard into clean, portable HTML.
 *
 * Word's markup leans on things browsers and email clients do not share: a
 * private stylesheet, mso-* properties, conditional comments, fake lists made
 * of paragraphs, and images that point at a temp folder on the sender's PC.
 * Everything here runs before Tiptap sees the content.
 */

import { repairSplitMergeTags } from "@/lib/email/merge";

const KEPT_STYLES = new Set([
  "color", "background-color", "font-family", "font-size", "font-weight", "font-style",
  "text-decoration", "text-decoration-line", "text-align", "line-height", "vertical-align",
  "margin-top", "margin-bottom", "margin-left", "margin-right",
  "padding", "padding-top", "padding-bottom", "padding-left", "padding-right",
  "border", "border-top", "border-right", "border-bottom", "border-left", "border-collapse",
  "width", "height", "text-indent", "list-style-type",
]);

/** Inherited inline values that only repeat the default and would bloat every span. */
const NOISE_VALUES: Record<string, RegExp> = {
  color: /^(windowtext|auto|black|#000000)$/i,
  "background-color": /^(transparent|auto|white|#ffffff)$/i,
  "font-weight": /^(normal|400)$/i,
  "font-style": /^normal$/i,
  "text-decoration": /^none$/i,
  "text-decoration-line": /^none$/i,
  "vertical-align": /^baseline$/i,
};

function parseDeclarations(style: string) {
  const declarations: Array<[string, string]> = [];
  // Split on semicolons that are not inside quotes, since font names can be quoted.
  for (const part of style.match(/(?:[^;"']|"[^"]*"|'[^']*')+/g) ?? []) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    declarations.push([part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).replace(/\s+/g, " ").trim()]);
  }
  return declarations;
}

const fixWordColor = (value: string) => value.replace(/\bwindowtext\b/gi, "#000000");

/** Word writes borders as "solid windowtext 1.0pt". Email clients want width style color. */
function normalizeBorder(value: string) {
  const parts = fixWordColor(value).split(" ").filter(Boolean);
  if (parts.length === 1 && /^none$/i.test(parts[0])) return "none";
  const style = parts.find((p) => /^(solid|dashed|dotted|double|none)$/i.test(p));
  const width = parts.find((p) => /^[\d.]+(pt|px|in|cm|mm)$/i.test(p));
  const color = parts.find((p) => p !== style && p !== width);
  if (!style) return value;
  return [width ?? "1pt", style, color ?? "#000000"].join(" ");
}

function normalizeFontFamily(value: string) {
  return value
    .split(",")
    .map((name) => name.replace(/["']/g, "").trim())
    .filter(Boolean)
    .map((name) => (/\s/.test(name) ? `'${name}'` : name))
    .join(", ");
}

export function cleanStyle(style: string) {
  const kept = new Map<string, string>();
  for (const [rawName, rawValue] of parseDeclarations(style)) {
    let name = rawName;
    let value = rawValue.replace(/\s*!important$/i, "");
    if (name.startsWith("mso-") || name.startsWith("-")) continue;
    if (name === "background") {
      // Only a flat colour is portable. Word never writes anything richer here.
      if (!/^(#[0-9a-f]{3,8}|[a-z]+|rgb\([^)]*\))$/i.test(value)) continue;
      name = "background-color";
    }
    if (name === "margin") {
      const parts = value.split(" ");
      const [top, right = top, bottom = top, left = right] = parts;
      kept.set("margin-top", top);
      kept.set("margin-right", right);
      kept.set("margin-bottom", bottom);
      kept.set("margin-left", left);
      continue;
    }
    if (!KEPT_STYLES.has(name)) continue;
    if (name === "font-family") value = normalizeFontFamily(value);
    if (name.startsWith("border") && name !== "border-collapse") value = normalizeBorder(value);
    if (name === "color") value = fixWordColor(value);
    if (NOISE_VALUES[name]?.test(value)) continue;
    kept.set(name, value);
  }
  for (const side of ["top", "right", "bottom", "left"]) {
    if (/^0(\.0+)?(in|pt|px|cm)?$/.test(kept.get(`margin-${side}`) ?? "") && side !== "bottom") {
      kept.delete(`margin-${side}`);
    }
  }
  return [...kept].map(([name, value]) => `${name}: ${value}`).join("; ");
}

export const looksLikeWordHtml = (html: string) =>
  /urn:schemas-microsoft-com:office|class="?Mso|mso-[a-z-]+:|<o:p|ProgId content=Word/i.test(html);

function stripWordComments(html: string) {
  return html
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, "")
    .replace(/<!\[if [^\]]*\]>/gi, "")
    .replace(/<!\[endif\]>/gi, "")
    .replace(/<!--(?:StartFragment|EndFragment)-->/g, "");
}

/** Copies the rules in Word's private <style> block onto the elements they target. */
function applyClipboardStyles(doc: Document) {
  for (const block of Array.from(doc.querySelectorAll("style"))) {
    const css = (block.textContent ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--|-->/g, "");
    for (const match of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      const selector = match[1].trim();
      // Page and list definitions have no element to land on.
      if (!selector || /^(@|div\.Section)/i.test(selector)) continue;
      let targets: Element[];
      try {
        targets = Array.from(doc.body.querySelectorAll(selector));
      } catch {
        continue;
      }
      for (const element of targets) {
        // The element's own inline style wins, so it goes last.
        element.setAttribute("style", `${match[2]};${element.getAttribute("style") ?? ""}`);
      }
    }
    block.remove();
  }
}

const unwrap = (element: Element) => {
  element.replaceWith(...Array.from(element.childNodes));
};

function removeOfficeElements(doc: Document) {
  // Namespaced tags like <o:p> and <st1:place>. querySelector cannot match these.
  for (const element of Array.from(doc.body.querySelectorAll("*"))) {
    if (element.tagName.includes(":")) {
      if (/^(O:P|V:|W:)/i.test(element.tagName)) element.remove();
      else unwrap(element);
    }
  }
  doc.body.querySelectorAll("script, meta, link, title, xml, iframe, object, embed").forEach((el) => el.remove());
}

/** Word stores these marks as letters in a symbol font. Unicode shows them everywhere. */
const SYMBOL_FONT_GLYPHS: Record<string, string> = {
  "ü": "✓", "û": "✗", "þ": "☑", "ý": "☒", "Ø": "➢", "§": "▪", "n": "■", "q": "❑", "v": "❖", "à": "→", "ð": "⇒", "l": "●",
};
const SYMBOL_FONT = /wingdings|webdings/i;

const glyphFor = (text: string) => {
  const code = text.codePointAt(0) ?? 0;
  // Some Word builds use the private-use range (U+F0FC for a check) instead of the Latin letter.
  const letter = code >= 0xf000 && code <= 0xf0ff ? String.fromCharCode(code & 0xff) : text;
  return SYMBOL_FONT_GLYPHS[letter];
};

interface ListInfo {
  listId: string;
  level: number;
  ordered: boolean;
  orderedType?: string;
  /** A custom mark such as a checkmark. Plain dots and circles stay real bullets. */
  glyph?: string;
  glyphColor?: string;
}

const markerSpan = (paragraph: Element) =>
  Array.from(paragraph.querySelectorAll("span")).find((span) =>
    /mso-list:\s*ignore/i.test(span.getAttribute("style") ?? ""),
  );

function readListInfo(paragraph: Element): ListInfo | null {
  const style = paragraph.getAttribute("style") ?? "";
  const match = style.match(/mso-list:\s*(l\d+)\s+level(\d+)/i);
  if (!match) return null;
  const marker = markerSpan(paragraph);
  const text = (marker?.textContent ?? "").replace(/ /g, " ").trim();

  // Word nests the marker inside a span that holds its font and color.
  let markerStyle = "";
  for (let node: Element | null = marker ?? null; node && node !== paragraph; node = node.parentElement) {
    markerStyle += `;${node.getAttribute("style") ?? ""}`;
  }
  const inSymbolFont = SYMBOL_FONT.test(markerStyle);
  const ordered = !inSymbolFont && /^\(?[0-9a-zA-Z]{1,4}[.)]/.test(text);
  let glyph = inSymbolFont ? glyphFor(text) : undefined;
  if (!glyph && !ordered && /^[←-⯿]$/u.test(text)) glyph = text;
  const glyphColor = glyph ? /(?:^|;)\s*color:\s*([^;]+)/i.exec(markerStyle)?.[1]?.trim() : undefined;

  let orderedType: string | undefined;
  if (ordered) {
    if (/^\(?[ivx]+[.)]/.test(text)) orderedType = "i";
    else if (/^\(?[IVX]+[.)]/.test(text)) orderedType = "I";
    else if (/^\(?[a-z]/.test(text)) orderedType = "a";
    else if (/^\(?[A-Z]/.test(text)) orderedType = "A";
  }
  return { listId: match[1], level: Number(match[2]), ordered, orderedType, glyph, glyphColor };
}

/** Word lists arrive as paragraphs with a typed-in bullet. This rebuilds real ones. */
function convertLists(doc: Document) {
  const paragraphs = Array.from(doc.body.querySelectorAll("p")).filter((p) => readListInfo(p));
  const done = new Set<Element>();

  for (const first of paragraphs) {
    if (done.has(first)) continue;
    const run: Element[] = [];
    let cursor: Element | null = first;
    while (cursor && cursor.tagName === "P" && readListInfo(cursor)) {
      run.push(cursor);
      done.add(cursor);
      cursor = cursor.nextElementSibling;
    }

    const stack: Array<{ list: HTMLElement; level: number; key: string }> = [];
    const insertionPoint = doc.createComment("list");
    first.before(insertionPoint);

    for (const paragraph of run) {
      const info = readListInfo(paragraph)!;
      const key = `${info.listId}:${info.ordered}:${info.glyph ?? ""}`;
      while (stack.length && stack[stack.length - 1].level > info.level) stack.pop();
      // Same depth but a different list, such as bullets running straight into checkmarks.
      if (stack.length && stack[stack.length - 1].level === info.level && stack[stack.length - 1].key !== key) stack.pop();

      if (!stack.length || stack[stack.length - 1].level < info.level) {
        const list = doc.createElement(info.ordered ? "ol" : "ul");
        if (info.orderedType) list.setAttribute("type", info.orderedType);
        if (info.glyph) list.setAttribute("style", "list-style-type: none; padding-left: 0");
        const parentItem = stack[stack.length - 1]?.list.lastElementChild;
        if (parentItem) parentItem.appendChild(list);
        else insertionPoint.before(list);
        stack.push({ list, level: info.level, key });
      }

      const marker = markerSpan(paragraph);
      const wrapper = marker?.parentElement;
      marker?.remove();
      if (wrapper && wrapper !== paragraph && !wrapper.textContent) wrapper.remove();

      const item = doc.createElement("li");
      const text = doc.createElement("p");
      text.innerHTML = paragraph.innerHTML;
      // Keep the paragraph's font and size. Its margins and indent were the fake list's layout.
      const kept = (paragraph.getAttribute("style") ?? "").replace(/(^|;)\s*(margin|text-indent)[^;]*/gi, "$1");
      text.setAttribute("style", kept);
      if (info.glyph) {
        // A character in the text, because Outlook has no reliable custom list marker.
        const mark = doc.createElement("span");
        mark.textContent = `${info.glyph} `;
        if (info.glyphColor) mark.setAttribute("style", `color: ${info.glyphColor}`);
        text.prepend(mark);
        text.setAttribute("style", `${kept};padding-left: 1.4em; text-indent: -1.4em`);
      }
      item.appendChild(text);
      stack[stack.length - 1].list.appendChild(item);
      paragraph.remove();
    }
    insertionPoint.remove();
  }
}

/** Swaps Wingdings letters elsewhere in the text, such as a check typed into a table cell. */
function replaceSymbolFontText(doc: Document) {
  const swapText = (node: Node) => {
    if (node.nodeType === 3) {
      const text = (node.textContent ?? "").trim();
      const glyph = text ? glyphFor(text) : undefined;
      if (glyph) node.textContent = glyph;
      return;
    }
    node.childNodes.forEach(swapText);
  };
  for (const span of Array.from(doc.body.querySelectorAll("span"))) {
    const style = span.getAttribute("style") ?? "";
    if (!SYMBOL_FONT.test(style)) continue;
    swapText(span);
    span.setAttribute("style", style.replace(/(^|;)\s*font-family:[^;]*/gi, "$1"));
  }
}

const toPixels = (value: string | null | undefined) => {
  const match = /^([\d.]+)\s*(pt|in|px|cm)?$/i.exec((value ?? "").trim());
  if (!match) return null;
  const factor = { pt: 96 / 72, in: 96, cm: 96 / 2.54, px: 1 }[(match[2] ?? "px").toLowerCase()] ?? 1;
  return Number(match[1]) * factor;
};

const styleValue = (style: string, property: string) =>
  new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i").exec(style)?.[1]?.trim();
const withoutProperty = (style: string, property: string) =>
  style.replace(new RegExp(`(^|;)\\s*${property}\\s*:[^;]*`, "gi"), "$1");

/** The widest table that fits the email's body column. */
const MAX_TABLE_PIXELS = 592;

/**
 * Word sizes tables for a printed page. Widths become percentages so side-by-side
 * columns keep their proportions in the email instead of overflowing it.
 */
function normalizeTables(doc: Document) {
  for (const table of Array.from(doc.body.querySelectorAll("table"))) {
    table.removeAttribute("class");
    let style = withoutProperty(table.getAttribute("style") ?? "", "margin-left");
    const width = styleValue(style, "width") ?? table.getAttribute("width");
    const pixels = toPixels(width);
    if (width?.endsWith("%") || (pixels !== null && pixels > MAX_TABLE_PIXELS)) {
      style = `${withoutProperty(style, "width")};width: 100%`;
    } else if (width && pixels !== null) {
      style = `${withoutProperty(style, "width")};width: ${Math.round(pixels)}px`;
    }
    table.setAttribute("style", `border-collapse: collapse;${style}`);
    table.removeAttribute("width");

    for (const row of Array.from(table.rows)) {
      const cells = Array.from(row.cells);
      const widths = cells.map((cell) => toPixels(styleValue(cell.getAttribute("style") ?? "", "width") ?? cell.getAttribute("width")));
      const total = widths.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      cells.forEach((cell, index) => {
        let cellStyle = cell.getAttribute("style") ?? "";
        const cellWidth = widths[index];
        if (cellWidth && total > 0 && widths.every(Boolean)) {
          cellStyle = `${withoutProperty(cellStyle, "width")};width: ${Math.round((cellWidth / total) * 100)}%`;
        }
        const shade = cell.getAttribute("bgcolor");
        if (shade) cellStyle = `background-color: ${shade};${cellStyle}`;
        const valign = cell.getAttribute("valign");
        if (valign) cellStyle = `vertical-align: ${valign};${cellStyle}`;
        // A Word table with no borders is a layout table, so it must not gain gridlines.
        if (!/border/i.test(cellStyle.replace(/mso-[^;]*/gi, ""))) cellStyle = `border: none;${cellStyle}`;
        cell.setAttribute("style", cellStyle);
        for (const attribute of ["width", "bgcolor", "valign"]) cell.removeAttribute(attribute);
      });
    }
  }
}

function scrubAttributes(doc: Document) {
  for (const element of Array.from(doc.body.querySelectorAll("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name === "style") {
        const cleaned = cleanStyle(attribute.value);
        if (cleaned) element.setAttribute("style", cleaned);
        else element.removeAttribute("style");
      } else if (name.startsWith("on") || name === "class" || name === "lang" || name.startsWith("xmlns") || name === "v:shapes") {
        element.removeAttribute(attribute.name);
      }
    }
  }
}

/** A bare <span> carries nothing, and empty ones cost layout in Outlook. */
function collapseSpans(doc: Document) {
  for (const span of Array.from(doc.body.querySelectorAll("span"))) {
    if (!span.getAttribute("style")) unwrap(span);
  }
}

export interface WordPasteResult {
  html: string;
  /** Images Word pointed at the local disk that could not be recovered. */
  missingImages: number;
}

const PICT_TYPES: Record<string, string> = { pngblip: "image/png", jpegblip: "image/jpeg" };

/**
 * Word's HTML says <img src="file:///C:/...">, which a browser cannot read. The
 * bytes live alongside it in the clipboard's RTF as \pict groups of hex.
 * Word writes a low-fidelity \nonshppict twin of each image, which is skipped.
 */
export function extractRtfImages(rtf: string) {
  const images: Array<string | null> = [];
  const pattern = /\\pict[\s\S]*?\\(pngblip|jpegblip|emfblip|wmetafile\d*|dibitmap\d*)[\s\S]*?\s([0-9a-fA-F\s]{32,})\}/g;
  for (const match of rtf.matchAll(pattern)) {
    const before = rtf.slice(Math.max(0, match.index - 40), match.index);
    if (before.includes("\\nonshppict")) continue;
    const mime = PICT_TYPES[match[1]];
    if (!mime) {
      images.push(null);
      continue;
    }
    const hex = match[2].replace(/\s/g, "");
    const bytes = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    images.push(`data:${mime};base64,${btoa(binary)}`);
  }
  return images;
}

function restoreImages(doc: Document, rtf: string) {
  const local = Array.from(doc.body.querySelectorAll("img")).filter((img) =>
    /^(file:|blob:|cid:|[a-z]:\\)/i.test(img.getAttribute("src") ?? ""),
  );
  const recovered = rtf ? extractRtfImages(rtf) : [];
  let missing = 0;
  local.forEach((img, index) => {
    const source = recovered[index];
    if (source) {
      img.setAttribute("src", source);
    } else {
      img.remove();
      missing += 1;
    }
  });
  return missing;
}

export function cleanWordHtml(html: string, rtf: string, parser: DOMParser): WordPasteResult {
  const doc = parser.parseFromString(stripWordComments(html), "text/html");
  applyClipboardStyles(doc);
  removeOfficeElements(doc);
  convertLists(doc);
  replaceSymbolFontText(doc);
  normalizeTables(doc);
  const missingImages = restoreImages(doc, rtf);
  scrubAttributes(doc);
  collapseSpans(doc);
  const output = repairSplitMergeTags(doc.body.innerHTML).replace(/\u00a0/g, "&nbsp;").trim();
  return { html: output, missingImages };
}
