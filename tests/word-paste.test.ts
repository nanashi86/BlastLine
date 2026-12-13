import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { cleanStyle, cleanWordHtml, extractRtfImages, looksLikeWordHtml } from "@/lib/word-paste";

const { DOMParser } = new JSDOM("").window;
const clean = (html: string, rtf = "") => cleanWordHtml(html, rtf, new DOMParser() as unknown as globalThis.DOMParser);

/** Shaped like the fragment Word 365 for Windows puts on the clipboard. */
const WORD_DOC = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta name=ProgId content=Word.Document><style><!--
p.MsoNormal, li.MsoNormal, div.MsoNormal {margin:0in; margin-bottom:8.0pt; line-height:107%; font-size:11.0pt; font-family:"Calibri",sans-serif;}
p.MsoListParagraph {margin-left:.5in; font-size:11.0pt; font-family:"Calibri",sans-serif;}
span.Emphasis {color:#C00000;}
@page WordSection1 {size:8.5in 11.0in;}
--></style></head><body lang=EN-US style='tab-interval:.5in'>
<!--StartFragment-->
<p class=MsoNormal><b style='mso-bidi-font-weight:normal'><span style='font-size:14.0pt;color:#1F4E79'>Quarterly update<o:p></o:p></span></b></p>
<p class=MsoNormal>Plain <i>italic</i> and <span class=Emphasis>red</span><o:p></o:p></p>
<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]>First bullet<o:p></o:p></p>
<p class=MsoListParagraph style='mso-list:l0 level2 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>o<span>&nbsp;</span></span><![endif]>Nested bullet<o:p></o:p></p>
<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>·</span><![endif]>Second bullet<o:p></o:p></p>
<p class=MsoNormal>Between lists<o:p></o:p></p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>1.<span>&nbsp;</span></span><![endif]>Step one<o:p></o:p></p>
<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0 style='border-collapse:collapse;border:none;mso-border-alt:solid windowtext .5pt'>
<tr><td width=312 valign=top style='width:233.75pt;border:solid windowtext 1.0pt;background:#D9E2F3;padding:0in 5.4pt 0in 5.4pt'><p class=MsoNormal>Cell<o:p></o:p></p></td></tr></table>
<p class=MsoNormal><span style='mso-no-proof:yes'><!--[if gte vml 1]><v:shape id="Pic"><v:imagedata src="file:///C:/Users/x/image001.png"/></v:shape><![endif]--><![if !vml]><img width=100 height=50 src="file:///C:/Users/x/image001.png" v:shapes="Pic"><![endif]></span></p>
<!--EndFragment--></body></html>`;

describe("cleanWordHtml", () => {
  const { html, missingImages } = clean(WORD_DOC);
  const doc = new DOMParser().parseFromString(html, "text/html");

  it("detects Word", () => expect(looksLikeWordHtml(WORD_DOC)).toBe(true));

  it("removes all Office residue", () => {
    expect(html).not.toMatch(/mso-|<o:p|class=|v:shapes|\[if |<style|@page/i);
  });

  it("keeps bold, italics, colors, and sizes", () => {
    expect(doc.querySelector("b")?.textContent).toContain("Quarterly update");
    expect(html).toContain("font-size: 14.0pt");
    expect(html).toContain("color: #1F4E79");
    expect(doc.querySelector("i")?.textContent).toBe("italic");
  });

  it("applies Word's private stylesheet classes", () => {
    expect(html).toMatch(/color: #C00000/);
    expect(html).toMatch(/font-family: Calibri, sans-serif/);
    expect(html).toContain("line-height: 107%");
  });

  it("rebuilds nested and ordered lists", () => {
    const ul = doc.querySelector("body > ul")!;
    expect(ul.children.length).toBe(2);
    expect(ul.children[0].textContent).toContain("First bullet");
    expect(ul.children[0].querySelector("ul > li")?.textContent).toContain("Nested bullet");
    expect(ul.children[1].textContent?.trim()).toBe("Second bullet");
    expect(doc.querySelector("body > ol > li")?.textContent?.trim()).toBe("Step one");
    expect(html).not.toContain("·");
  });

  it("keeps the document's font on list items without Word's fake indent", () => {
    const style = doc.querySelector("li p")?.getAttribute("style") ?? "";
    expect(style).toContain("font-family: Calibri, sans-serif");
    expect(style).toContain("font-size: 11.0pt");
    expect(style).not.toContain("margin-left");
  });

  it("keeps table shading, borders, and widths", () => {
    const style = doc.querySelector("td")?.getAttribute("style") ?? "";
    expect(style).toContain("background-color: #D9E2F3");
    expect(style).toContain("border: 1.0pt solid #000000");
    expect(style).toContain("width: 100%");
  });

  it("reports images it cannot recover instead of leaving broken ones", () => {
    expect(missingImages).toBe(1);
    expect(html).not.toContain("file:///");
  });

  it("recovers images from the clipboard RTF", () => {
    const hex = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("hex");
    const rtf = `{\\rtf1{\\*\\shppict{\\pict{\\*\\picprop}\\picw10\\pich10\\pngblip ${hex}${hex}}}{\\nonshppict{\\pict\\wmetafile8 ${hex}${hex}}}}`;
    expect(extractRtfImages(rtf)).toHaveLength(1);
    const result = clean(WORD_DOC, rtf);
    expect(result.missingImages).toBe(0);
    expect(result.html).toContain('src="data:image/png;base64,iVBOR');
    expect(result.html).toContain('width="100"');
  });

  it("removes event handlers and scripts", () => {
    const { html: safe } = clean('<p class=MsoNormal onclick="x()">Hi</p><script>alert(1)</script>');
    expect(safe).toBe("<p>Hi</p>");
  });
});

/** The shapes Word really writes for a Pardot-style bulletin: nested marker spans, symbol fonts, shaded headers. */
const BULLETIN = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment-->
<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0 width=672 style='width:504.0pt;margin-left:-5.4pt;border-collapse:collapse;border:none'>
<tr style='mso-yfti-irow:0;height:20.0pt'>
<td width=336 valign=top style='width:252.0pt;border:solid #1F3864 1.0pt;background:#1F3864;padding:4.0pt 5.4pt'><p class=MsoNormal><b><span style='color:white'>WHAT'S NOT WORKING<o:p></o:p></span></b></p></td>
<td width=336 valign=top style='width:252.0pt;border:solid #1F3864 1.0pt;background:#00B050;padding:4.0pt 5.4pt'><p class=MsoNormal><b><span style='color:white'>OUR RESPONSE<o:p></o:p></span></b></p></td>
</tr><tr>
<td width=336 valign=top style='width:252.0pt;border:solid #BFBFBF 1.0pt'>
<p class=MsoListParagraph style='text-indent:-.25in;mso-list:l1 level1 lfo2'><![if !supportLists]><span style='font-family:Symbol;mso-fareast-font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]>Slow turnaround<o:p></o:p></p>
</td>
<td width=336 valign=top style='width:252.0pt;border:solid #BFBFBF 1.0pt'>
<p class=MsoListParagraph style='text-indent:-.25in;mso-list:l2 level1 lfo3'><![if !supportLists]><span style='font-family:Wingdings;mso-fareast-font-family:Wingdings;color:#00B050'><span style='mso-list:Ignore'>ü<span style='font:7.0pt "Times New Roman"'>&nbsp;</span></span></span><![endif]>Same-day results<o:p></o:p></p>
<p class=MsoListParagraph style='text-indent:-.25in;mso-list:l2 level1 lfo3'><![if !supportLists]><span style='font-family:Wingdings;color:#00B050'><span style='mso-list:Ignore'>ü<span>&nbsp;</span></span></span><![endif]>Real-time data<o:p></o:p></p>
</td></tr>
<tr><td colspan=2 width=672 style='width:504.0pt;border:solid #BFBFBF 1.0pt;background:#F2F2F2'><p class=MsoNormal>Status: <span style='font-family:Wingdings;mso-char-type:symbol;mso-symbol-font-family:Wingdings'><span style='mso-char-type:symbol'>ü</span></span> ready<o:p></o:p></p></td></tr>
</table>
<p class=MsoListParagraph style='mso-list:l3 level1 lfo4'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span></span><![endif]>Plain bullet<o:p></o:p></p>
<p class=MsoListParagraph style='mso-list:l4 level1 lfo5'><![if !supportLists]><span style='font-family:Wingdings'><span style='mso-list:Ignore'>ü<span>&nbsp;</span></span></span><![endif]>Check right after<o:p></o:p></p>
<table border=0 cellpadding=0><tr><td width=100><p class=MsoNormal>Layout<o:p></o:p></p></td></tr></table>
<!--EndFragment--></body></html>`;

describe("Word bulletin tables and lists", () => {
  const { html } = clean(BULLETIN);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const cells = doc.querySelectorAll("td");

  it("keeps header shading and white text side by side", () => {
    expect(cells[0].getAttribute("style")).toContain("background-color: #1F3864");
    expect(cells[1].getAttribute("style")).toContain("background-color: #00B050");
    expect(cells[0].innerHTML).toContain("color: white");
    expect(cells[0].closest("tr")?.children).toHaveLength(2);
  });

  it("fits print-sized tables to the email with proportional columns", () => {
    const table = doc.querySelector("table")?.getAttribute("style") ?? "";
    expect(table).toContain("width: 100%");
    expect(table).not.toContain("504");
    expect(table).not.toContain("margin-left");
    expect(cells[0].getAttribute("style")).toContain("width: 50%");
  });

  it("keeps merged cells and vertical alignment", () => {
    expect(doc.querySelector("td[colspan='2']")?.textContent).toContain("Status");
    expect(cells[0].getAttribute("style")).toContain("vertical-align: top");
  });

  it("turns Wingdings bullets into green checkmarks, not the letter ü", () => {
    expect(html).not.toContain("ü");
    expect(html).not.toMatch(/Wingdings|Symbol/);
    const items = cells[3].querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("✓");
    expect(items[0].querySelector("span")?.getAttribute("style")).toContain("color: #00B050");
    expect(cells[3].querySelector("ul")?.getAttribute("style")).toContain("list-style-type: none");
  });

  it("keeps ordinary bullets real, inside a cell, with no leftover marker", () => {
    expect(cells[2].querySelector("ul li")?.textContent?.trim()).toBe("Slow turnaround");
    expect(cells[2].querySelector("ul")?.getAttribute("style") ?? "").not.toContain("none");
    expect(cells[2].querySelector("li p")?.getAttribute("style") ?? "").not.toContain("text-indent");
  });

  it("replaces a check typed in the text", () => {
    expect(doc.querySelector("td[colspan='2']")?.textContent).toContain("✓");
  });

  it("splits adjacent lists of different types", () => {
    const lists = doc.querySelectorAll("body > ul");
    expect(lists).toHaveLength(2);
    expect(lists[0].textContent).toContain("Plain bullet");
    expect(lists[1].textContent).toContain("✓");
  });

  it("keeps borderless layout tables borderless", () => {
    expect(doc.querySelectorAll("table")[1].querySelector("td")?.getAttribute("style")).toContain("border: none");
  });
});

describe("cleanStyle", () => {
  it("drops defaults and mso properties", () => {
    expect(cleanStyle("mso-fareast-font-family:Calibri;color:windowtext;font-weight:normal")).toBe("");
  });
  it("converts background to background-color", () => {
    expect(cleanStyle("background:yellow")).toBe("background-color: yellow");
  });
  it("keeps semicolon-free quoted fonts intact", () => {
    expect(cleanStyle(`font-family:"Segoe UI",sans-serif`)).toBe("font-family: 'Segoe UI', sans-serif");
  });
});
