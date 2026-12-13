import { describe, expect, it } from "vitest";
import { compileEmail, embedHostedImages , withFontFallbacks } from "@/lib/email/compile";
import { blankDocument, documentProblems, documentText, parseDocument, type EmailDocument } from "@/lib/email/document";
import { SEED_TEMPLATES } from "@/lib/seed";
import { EMAIL_FONTS, matchFont } from "@/lib/email/fonts";
import { shiftIndent } from "@/lib/email/indent";
import { applyMergeTags, findUnknownMergeTags, repairSplitMergeTags, tagNeedsValue } from "@/lib/email/merge";
import { readUnsubscribeToken, unsubscribeToken } from "@/lib/email/unsubscribe";

const images = () => {
  const saved: Array<{ hash: string; mime: string; size: number }> = [];
  const stored = new Map<string, { mime: string; data: Buffer }>();
  return { saved, putImage: (hash: string, mime: string, data: Buffer) => { saved.push({ hash, mime, size: data.length }); stored.set(hash, { mime, data }); }, getImage: (hash: string) => stored.get(hash) };
};
const body = (html: string) => ({ ...blankDocument(), body: html });
const base = { baseUrl: "https://mail.example.org", postalAddress: "1 Main St, Dallas, TX" };

describe("compileEmail", () => {
  it("inlines styles and removes the style block", () => {
    const { html } = compileEmail(body("<p>Hello</p><table><tbody><tr><th><p>A</p></th><td><p>B</p></td></tr></tbody></table>"), "Hi", { ...base, images: images() });
    expect(html).not.toMatch(/<style/);
    expect(html).toMatch(/<p style="[^"]*font-size: 15px/);
    expect(html).toMatch(/<td[^>]*style="[^"]*border: 1px solid/);
    expect(html).toMatch(/<th[^>]*bgcolor="#f1f3f5"/);
  });

  it("keeps Outlook conditional comments and merge tags", () => {
    const { html, text } = compileEmail(body("<p>Hi {{FirstName}}</p>"), "Hi", { ...base, images: images() });
    expect(html).toContain("<!--[if mso]>");
    expect(html).toContain("{{FirstName}}");
    expect(html).toContain('href="{{UnsubscribeUrl}}"');
    expect(text).toContain("{{FirstName}}");
    expect(text).toContain("{{UnsubscribeUrl}}");
    expect(html).toContain("1 Main St, Dallas, TX");
  });

  it("moves pasted images to hosted URLs", () => {
    const store = images();
    const data = Buffer.from("fake-png").toString("base64");
    const { html } = compileEmail(body(`<p><img src="data:image/png;base64,${data}"></p>`), "Hi", { ...base, images: store });
    expect(html).not.toContain("data:image");
    expect(html).toContain(`https://mail.example.org/api/assets/${store.saved[0].hash}`);
  });

  it("gives Outlook hex colors", () => {
    const { html } = compileEmail(body('<table><tbody><tr><td style="background-color: rgb(217, 226, 243)">A</td></tr></tbody></table>'), "Hi", { ...base, images: images() });
    expect(html).toContain('bgcolor="#d9e2f3"');
    expect(html).not.toContain("rgb(");
  });

  it("repairs a merge tag Word split across runs", () => {
    const { html } = compileEmail(body('<p>{{First<span style="color: red">Name</span>}}</p>'), "Hi", { ...base, images: images() });
    expect(html).toContain("{{FirstName}}");
  });
});

describe("sections", () => {
  const preset = () => structuredClone((SEED_TEMPLATES.find((t) => t.id === "tpl-trends-bulletin") as { document: EmailDocument }).document);
  const filled = () => {
    const document = preset();
    document.cta.url = "reports.example.org/trends";
    document.hero.enabled = true;
    document.hero.alt = "Trends chart";
    document.hero.imageSrc = `data:image/png;base64,${Buffer.from("hero").toString("base64")}`;
    document.header.logoSrc = `data:image/png;base64,${Buffer.from("logo").toString("base64")}`;
    document.footer.socialLinks[0].url = "https://www.linkedin.com/company/example";
    document.footer.address = "9 Lab Way, Dallas, TX";
    document.body = "<p>Weekly</p>";
    return document;
  };

  it("assembles every block in order, in hosted and Outlook-safe form", () => {
    const store = images();
    const { html, text } = compileEmail(filled(), "Hi", { ...base, images: store });
    const order = ["the news, and what it means", "api/assets", "Weekly", "View the Full Trends", "linkedin.com", "9 Lab Way", "Unsubscribe"]
      .map((needle) => html.indexOf(needle));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(store.saved).toHaveLength(2);
    expect(html).not.toContain("data:image");
    expect(html).toMatch(/<td[^>]*bgcolor="#FFC72C"[^>]*padding: 14px 28px/);
    expect(html).toContain('href="https://reports.example.org/trends"');
    expect(html).toContain("{{Current_Year}}");
    expect(text).toContain("https://reports.example.org/trends");
  });

  it("leaves out disabled blocks and blank social links but always keeps unsubscribe", () => {
    const { html } = compileEmail(body("<p>Hi</p>"), "Hi", { ...base, images: images() });
    expect(html).not.toContain("padding: 14px 28px");
    expect(html).not.toContain("linkedin");
    expect(html).toContain("{{UnsubscribeUrl}}");
    const { html: preset2 } = compileEmail({ ...filled(), footer: { ...filled().footer, socialLinks: [{ label: "LinkedIn", url: "" }] } }, "Hi", { ...base, images: images() });
    expect(preset2).not.toContain("LinkedIn");
  });

  it("uses the footer address before the configured one", () => {
    const { html } = compileEmail(filled(), "Hi", { ...base, images: images() });
    expect(html).toContain("9 Lab Way");
    expect(html).not.toContain("1 Main St");
  });

  it("puts the closing note above the footer in its own colors", () => {
    const document = filled();
    document.footer.note = '<p><strong>QUESTIONS?</strong> Visit <a href="https://example.org">example.org</a>.</p>';
    document.footer.noteBackground = "#353536";
    document.footer.noteTextColor = "#ffffff";
    const { html } = compileEmail(document, "Hi", { ...base, images: images() });
    expect(html.indexOf("QUESTIONS?")).toBeGreaterThan(html.indexOf("View the Full Trends"));
    expect(html.indexOf("QUESTIONS?")).toBeLessThan(html.indexOf("Unsubscribe"));
    expect(html).toMatch(/<td[^>]*class="note"[^>]*bgcolor="#353536"/);
    expect(html).toMatch(/<p style="[^"]*color: #ffffff[^"]*"><strong>QUESTIONS/);
    expect(html).toMatch(/<a href="https:\/\/example.org" style="[^"]*color: #8ab4f8/);
  });

  it("leaves an empty note out and ignores a bad color", () => {
    const document = filled();
    document.footer.note = "<p></p>";
    expect(compileEmail(document, "Hi", { ...base, images: images() }).html).not.toContain('class="note"');
    document.footer.note = "<p>Hi</p>";
    document.footer.noteTextColor = "red;}</style><script>";
    expect(compileEmail(document, "Hi", { ...base, images: images() }).html).not.toContain("<script");
  });

  it("keeps a draft saved before the note existed", () => {
    const old = JSON.parse(JSON.stringify(filled()));
    delete old.footer.note;
    delete old.footer.noteBackground;
    delete old.footer.noteTextColor;
    const parsed = parseDocument(old);
    expect(parsed.header.logoSrc).toBe(old.header.logoSrc);
    expect(parsed.footer.note).toBe("");
  });

  it("embeds hosted images for a local test send", () => {
    const store = images();
    const { html } = compileEmail(filled(), "Hi", { ...base, baseUrl: "http://localhost:3000", images: store });
    const embedded = embedHostedImages(html, "http://localhost:3000", store);
    expect(embedded.images).toHaveLength(2);
    expect(embedded.html).not.toContain("localhost:3000/api/assets");
    expect(embedded.html).toContain(`cid:${embedded.images[0].contentId}`);
    expect(embedded.images[0].content).toBe(Buffer.from("logo").toString("base64"));
  });

  it("turns stored image addresses into full public URLs", () => {
    const { html } = compileEmail(body('<p><img src="/api/assets/abc"></p>'), "Hi", { ...base, images: images() });
    expect(html).toContain('src="https://mail.example.org/api/assets/abc"');
  });

  it("escapes field values", () => {
    const document = filled();
    document.cta.text = '<b>"Go"</b>';
    const { html } = compileEmail(document, "Hi", { ...base, images: images() });
    expect(html).toContain("&lt;b&gt;");
  });

  it("stops a send with unfinished sections", () => {
    expect(documentProblems(preset())).toEqual(expect.arrayContaining(["Add a link to the button.", "Replace the sample text in the body."]));
    expect(documentProblems(filled())).toEqual([]);
  });

  it("includes every section's text when checking merge tags", () => {
    const document = filled();
    document.cta.text = "{{Frist}}";
    expect(findUnknownMergeTags(documentText(document))).toEqual(["Frist"]);
  });
});

describe("email fonts", () => {
  it("recognizes a font however the browser quotes it", () => {
    expect(matchFont('"Segoe UI", Tahoma, Arial, sans-serif')).toBe(EMAIL_FONTS[0].stack);
    expect(matchFont("Comic Sans MS")).toBeUndefined();
  });
  it("gives every font a fallback", () => {
    expect(EMAIL_FONTS.every((font) => /(sans-serif|serif)$/.test(font.stack))).toBe(true);
  });
});

describe("shiftIndent", () => {
  it("reads Word's units and steps down to no indent", () => {
    expect(shiftIndent("margin-left: 0.5in; line-height: 1.2", -1)).toBe("line-height: 1.2; margin-left: 24px");
    expect(shiftIndent("margin-left: 18pt", -1)).toBe(null);
    expect(shiftIndent(null, -1)).toBe(null);
    expect(shiftIndent(null, 1)).toBe("margin-left: 24px");
  });
  it("leaves other margins alone", () => {
    expect(shiftIndent("margin-bottom: 8pt; margin-left: 24px", -1)).toBe("margin-bottom: 8pt");
  });
});

describe("merge tags", () => {
  const values = { FirstName: "Ana", LastName: "", Company: "<b>Acme</b>" };

  it("fills values and falls back", () => {
    expect(applyMergeTags("Hi {{FirstName}} {{LastName|friend}}", values, { html: false })).toBe("Hi Ana friend");
  });
  it("escapes recipient values in HTML but not in subjects", () => {
    expect(applyMergeTags("{{Company}}", values, { html: true })).toBe("&lt;b&gt;Acme&lt;/b&gt;");
    expect(applyMergeTags("{{Company}}", values, { html: false })).toBe("<b>Acme</b>");
  });
  it("fills the copyright year", () => {
    expect(applyMergeTags("© {{Current_Year}}", values, { html: true })).toBe(`© ${new Date().getFullYear()}`);
    expect(findUnknownMergeTags("{{Current_Year}}")).toEqual([]);
  });
  it("reports unknown tags and leaves them visible", () => {
    expect(findUnknownMergeTags("{{Frist}} {{FirstName}}")).toEqual(["Frist"]);
    expect(applyMergeTags("{{Frist}}", values, { html: true })).toBe("{{Frist}}");
  });
  it("knows when a tag has a fallback", () => {
    expect(tagNeedsValue("{{FirstName|there}}", "FirstName")).toBe(false);
    expect(tagNeedsValue("{{FirstName}}", "FirstName")).toBe(true);
  });
  it("repairs nested markup", () => {
    expect(repairSplitMergeTags("{{<b>Last</b>Name}}")).toBe("{{LastName}}");
  });
});

describe("unsubscribe tokens", () => {
  it("round-trips and rejects tampering", () => {
    const token = unsubscribeToken("a@b.co", "secret");
    expect(readUnsubscribeToken(token, "secret")).toBe("a@b.co");
    expect(readUnsubscribeToken(token, "other")).toBeNull();
    const forged = `${Buffer.from("x@y.co").toString("base64url")}.${token.split(".")[1]}`;
    expect(readUnsubscribeToken(forged, "secret")).toBeNull();
  });
});

describe("pasted Word content", () => {
  const compileBody = (body: string) =>
    compileEmail({ ...blankDocument(), body }, "Subject", { baseUrl: "http://localhost:3000", images: { putImage() {} } as never, postalAddress: "" }).html;

  it("keeps blank lines typed with Enter", () => {
    const html = compileBody('<p>Intro</p><p style="font-size: 12pt;"></p><p></p><p><br></p><table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>');
    expect(html.match(/&nbsp;<\/p>/g)).toHaveLength(3);
    expect(html).not.toMatch(/<p[^>]*><\/p>/);
  });

  it("adds backup fonts to a font with none, so it never falls back to Times", () => {
    expect(withFontFallbacks('&quot;Public Sans&quot;')).toBe("'Public Sans', 'Segoe UI', Arial, sans-serif");
    expect(withFontFallbacks('"Public Sans SemiBold"')).toBe("'Public Sans SemiBold', 'Public Sans', 'Segoe UI', Arial, sans-serif");
    expect(withFontFallbacks("Aptos")).toBe("Aptos, Arial, Helvetica, sans-serif");
    expect(withFontFallbacks("Cambria")).toBe("Cambria, Georgia, 'Times New Roman', serif");
    expect(withFontFallbacks('&quot;Times New Roman&quot;, serif')).toBe('&quot;Times New Roman&quot;, serif');
    const html = compileBody('<p><span style="color: #333333; font-family: &quot;Public Sans&quot;; font-size: 16pt;">You spoke.</span></p>');
    expect(html).toContain("font-family: 'Public Sans', 'Segoe UI', Arial, sans-serif; font-size: 16pt");
  });
});
