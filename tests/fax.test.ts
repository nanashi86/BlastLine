import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { openDatabase } from "@/lib/db";
import type { Clock } from "@/lib/dispatch/rate-limiter";
import { getFaxConfig } from "@/lib/fax/config";
import { applyFaxTags, emptyCoverSheet, totalFaxPages, unknownFaxTags } from "@/lib/fax/document";
import { autoMapFaxFields, buildFaxRecipients, normalizeFaxNumber, withFaxColumn } from "@/lib/fax/numbers";
import { inspectPdf, PdfRejected, renderCoverSheetPdf } from "@/lib/fax/pdf";
import { FaxQueue } from "@/lib/fax/queue";
import { FaxStore } from "@/lib/fax/store";
import { createFaxTransport } from "@/lib/fax/transports";
import { EfaxCorporateTransport } from "@/lib/fax/transports/efax";
import { MockFaxTransport } from "@/lib/fax/transports/mock";
import type { FaxBatchResult, FaxDocumentPayload, FaxOptions, FaxRecipient, FaxResult, FaxTransportService } from "@/lib/fax/types";
import { SendFailure } from "@/lib/transports/types";

class FakeClock implements Clock {
  time = 0;
  sleeps: number[] = [];
  now = () => this.time;
  sleep = async (ms: number) => { this.time += ms; this.sleeps.push(ms); };
}

const samplePdf = async (pages: number) => {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) pdf.addPage();
  return Buffer.from(await pdf.save());
};

const people = (count: number) => Array.from({ length: count }, (_, i) => ({
  faxNumber: `+1214555${String(1000 + i).padStart(4, "0")}`.replace("+1214555", "+1214777"),
  attention: `Dr ${i}`, firstName: `F${i}`, facility: "Clinic",
}));

function setup(transport: FaxTransportService, recipients = 250, options: { mode?: "worker" | "chunked"; skipped?: number } = {}) {
  const store = new FaxStore(openDatabase(":memory:"));
  const document = store.saveDocument({ filename: "a.pdf", pages: 3, data: Buffer.from("x") });
  const id = store.createBlast({
    reference: "Ref", fromName: "Ops", callerId: "+18005552000", campaignName: null, audience: "List",
    documentId: document.id, cover: emptyCoverSheet(), pdfPages: 3, totalPages: 4,
    recipients: people(recipients),
    skipped: Array.from({ length: options.skipped ?? 0 }, (_, i) => ({ raw: `bad${i}`, reason: "Wrong number of digits", attention: "", facility: "" })),
    batchSize: 100,
  });
  const clock = new FakeClock();
  const queue = new FaxQueue({ store, transport, waveDelayMs: 300, maxAttempts: 3, mode: options.mode, clock });
  return { store, queue, id, clock };
}

class ScriptedFax implements FaxTransportService {
  readonly id = "scripted";
  readonly maxBatchSize = 500;
  calls: Array<{ size: number; key: string; document: FaxDocumentPayload }> = [];
  sent = new Map<string, number>();
  constructor(private readonly script: (call: number, recipients: FaxRecipient[]) => FaxResult[] | Error | void = () => {}) {}
  setupProblem() { return null; }
  async sendFaxBatch(recipients: FaxRecipient[], document: FaxDocumentPayload, options: FaxOptions): Promise<FaxBatchResult> {
    const call = this.calls.length;
    this.calls.push({ size: recipients.length, key: options.idempotencyKey, document });
    const outcome = this.script(call, recipients);
    if (outcome instanceof Error) throw outcome;
    const results = outcome ?? recipients.map((r) => ({ ok: true as const, jobId: `job-${r.id}` }));
    recipients.forEach((r, i) => { if (results[i].ok) this.sent.set(r.faxNumber, (this.sent.get(r.faxNumber) ?? 0) + 1); });
    return { results, acceptedFaxes: results.filter((r) => r.ok).length, acceptedPages: 0 };
  }
}

describe("normalizeFaxNumber", () => {
  it.each([
    ["(214) 555-2000", "+12145552000"],
    ["214.555.2000", "+12145552000"],
    ["214 555 2000", "+12145552000"],
    ["214-555-2000", "+12145552000"],
    ["1-214-555-2000", "+12145552000"],
    ["+1 (214) 555-2000", "+12145552000"],
    ["+44 20 7946 0958", "+442079460958"],
  ])("cleans %s", (raw, e164) => {
    expect(normalizeFaxNumber(raw)).toEqual({ ok: true, e164 });
  });
  it.each(["", "555-12", "214-555-20000", "call me", "114-555-2000", "214-155-2000", "214-555-2000 x12"])("rejects %j", (raw) => {
    expect(normalizeFaxNumber(raw).ok).toBe(false);
  });
});

describe("autoMapFaxFields", () => {
  it.each([
    [["Fax Number", "Attention", "Facility"], "Fax Number", "Attention", "Facility"],
    [["FAX", "Attn", "Account Name"], "FAX", "Attn", "Account Name"],
    [["Office Fax #", "Contact", "Practice"], "Office Fax #", "Contact", "Practice"],
  ])("maps %j", (columns, fax, attention, facility) => {
    expect(autoMapFaxFields(columns)).toMatchObject({ fax, attention, facility });
  });
  it("does not treat a phone column as a fax column", () => {
    expect(autoMapFaxFields(["Phone"]).fax).toBeNull();
  });
});

describe("withFaxColumn", () => {
  const mapping = { fax: null, attention: "First Name", firstName: null, facility: "Company" };
  const table = { columns: ["Email", "First Name", "Company"], rows: [{ Email: "a@b.co", "First Name": "Ann", Company: "North" }] };

  it("adds and maps a fax column to a list that has none, keeping the rows and choices", () => {
    const ready = withFaxColumn({ table, mapping, label: "Sample" });
    expect(ready.table.columns[0]).toBe("Fax Number");
    expect(ready.mapping).toEqual({ ...mapping, fax: "Fax Number", firstName: "First Name" });
    expect(ready.table.rows).toEqual(table.rows);
  });
  it("uses a fax column added by hand", () => {
    const ready = withFaxColumn({ table: { ...table, columns: [...table.columns, "Office Fax"] }, mapping, label: "S" });
    expect(ready.mapping.fax).toBe("Office Fax");
    expect(ready.table.columns).not.toContain("Fax Number");
  });
  it("addresses the cover to the first name when there's no attention column", () => {
    const report = buildFaxRecipients({ columns: ["Fax", "First"], rows: [{ Fax: "617-549-5955", First: "Ann" }] }, { fax: "Fax", attention: null, firstName: "First", facility: null });
    expect(report.recipients[0].attention).toBe("Ann");
  });
  it("leaves a mapped list alone", () => {
    const audience = { table, mapping: { ...mapping, fax: "Email" }, label: "S" };
    expect(withFaxColumn(audience)).toBe(audience);
  });
  it("turns into real recipients once a number is typed in", () => {
    const ready = withFaxColumn({ table, mapping, label: "S" });
    expect(buildFaxRecipients(ready.table, ready.mapping).recipients).toHaveLength(0);
    const filled = { ...ready.table, rows: [{ ...ready.table.rows[0], "Fax Number": "617-549-5955" }] };
    expect(buildFaxRecipients(filled, ready.mapping).recipients[0]).toMatchObject({ faxNumber: "+16175495955", attention: "Ann", facility: "North" });
  });
});

describe("buildFaxRecipients", () => {
  const mapping = { fax: "Fax", attention: "Attn", firstName: null, facility: null };
  const row = (Fax: string, Attn = "A") => ({ Fax, Attn });

  it("flags and skips bad rows while keeping the good ones", () => {
    const report = buildFaxRecipients({ columns: ["Fax", "Attn"], rows: [
      row("214-555-2000"), row("bad"), row("(214) 555-2000"), row("214-555-3000"), row("214-555-4000"), { Fax: "", Attn: "" },
    ] }, mapping, new Set(["+12145554000"]));
    expect(report.recipients.map((r) => r.faxNumber)).toEqual(["+12145552000", "+12145553000"]);
    expect(report).toMatchObject({ invalid: 1, duplicates: 1, suppressed: 1 });
    expect(report.skipped.map((s) => s.reason)).toEqual(["Contains letters or symbols", "Duplicate number", "On the do-not-fax list"]);
  });
});

describe("cover sheet", () => {
  const values = { attention: "Dr. Reyes", firstName: "Ana", facility: "Northgate" };
  it("fills tags and fallbacks", () => {
    expect(applyFaxTags("{{Attention}} / {{FirstName}} / {{Facility}}", values)).toBe("Dr. Reyes / Ana / Northgate");
    expect(applyFaxTags("{{Attention|Office Manager}}", { ...values, attention: "" })).toBe("Office Manager");
  });
  it("reports unknown tags", () => {
    expect(unknownFaxTags("{{Attn}} {{Attention}}")).toEqual(["Attn"]);
  });
  it("counts pages", () => {
    expect(totalFaxPages(5, true)).toBe(6);
    expect(totalFaxPages(5, false)).toBe(5);
  });
  it("renders a real one-page PDF, surviving characters fax fonts lack", async () => {
    const data = await renderCoverSheetPdf({
      cover: { ...emptyCoverSheet(), memo: `Urgent ✓ ${"word ".repeat(200)}`, optOutNotice: "To stop faxes, call 1-800-555-2000." },
      recipient: { ...values, faxNumber: "+12145552000" }, fromName: "Ops", callerId: "+18005552000", reference: "Ref", totalPages: 4, sentAt: new Date(0),
    });
    expect((await inspectPdf(data)).pages).toBe(1);
  });
});

describe("inspectPdf", () => {
  it("counts pages", async () => {
    expect((await inspectPdf(await samplePdf(7))).pages).toBe(7);
  });
  it("rejects files that aren't PDFs, and damaged PDFs", async () => {
    await expect(inspectPdf(Buffer.from("not a pdf"))).rejects.toBeInstanceOf(PdfRejected);
    await expect(inspectPdf(Buffer.from("%PDF-1.7 broken"))).rejects.toBeInstanceOf(PdfRejected);
    await expect(inspectPdf(Buffer.alloc(0))).rejects.toThrow("empty");
  });
});

describe("FaxQueue", () => {
  it("sends 3,000 in sequential waves of 100 with a 300ms pause, exactly once", async () => {
    const transport = new ScriptedFax();
    const { queue, store, id, clock } = setup(transport, 3000);
    await queue.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", total: 3000, enqueued: 3000, failed: 0, queued: 0, inFlight: 0 });
    expect(transport.calls).toHaveLength(30);
    expect(transport.calls.every((call) => call.size === 100)).toBe(true);
    expect(clock.sleeps).toEqual(Array(29).fill(300));
    expect(new Set(transport.calls.map((call) => call.key)).size).toBe(30);
    expect([...transport.sent.values()].every((count) => count === 1)).toBe(true);
    expect(transport.sent.size).toBe(3000);
  });

  it("passes the PDF by reference, loading bytes only on request", async () => {
    const transport = new ScriptedFax();
    const { queue } = setup(transport, 1);
    await queue.kick();
    const { document } = transport.calls[0];
    expect(JSON.stringify(document).length).toBeLessThan(500);
    expect((await document.loadPdf()).toString()).toBe("x");
  });

  it("counts invalid rows as skipped and never sends them", async () => {
    const transport = new ScriptedFax();
    const { queue, store, id } = setup(transport, 150, { skipped: 7 });
    await queue.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", total: 157, enqueued: 150, invalid: 7 });
    expect(store.failures(id)[0]).toMatchObject({ kind: "invalid", faxNumber: "bad0", reason: "Wrong number of digits" });
  });

  it("keeps going past refused numbers, and retries only those", async () => {
    const transport = new ScriptedFax((call, recipients) =>
      call === 0 ? recipients.map((r, i) => (i < 2 ? { ok: false as const, error: "Refused" } : { ok: true as const, jobId: String(r.id) })) : undefined);
    const { queue, store, id } = setup(transport, 150);
    await queue.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", enqueued: 148, failed: 2 });
    expect(store.requeueFailed(id, 100)).toBe(2);
    await queue.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", enqueued: 150, failed: 0 });
    expect(transport.calls.at(-1)?.size).toBe(2);
  });

  it("retries a wave with the same key, then pauses during an outage and resumes cleanly", async () => {
    let down = true;
    const transport = new ScriptedFax(() => (down ? new SendFailure("503", "retry") : undefined));
    const { queue, store, id } = setup(transport, 250);
    await queue.kick();
    expect(transport.calls).toHaveLength(3);
    expect(new Set(transport.calls.map((call) => call.key)).size).toBe(1);
    expect(store.progress(id)).toMatchObject({ status: "paused", enqueued: 0, queued: 250, inFlight: 0 });
    down = false;
    store.setStatus(id, "queued");
    await queue.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", enqueued: 250 });
  });

  it("stops at once on an account problem", async () => {
    const transport = new ScriptedFax((call) => (call === 1 ? new SendFailure("Bad token", "stop") : undefined));
    const { queue, store, id } = setup(transport, 250);
    await queue.kick();
    expect(store.progress(id)).toMatchObject({ status: "paused", enqueued: 100, queued: 150, error: "Bad token" });
  });

  it("cancels between waves", async () => {
    let context: ReturnType<typeof setup>;
    const transport = new ScriptedFax((call) => { if (call === 0) context.store.setStatus(context.id, "canceled"); });
    context = setup(transport, 250);
    await context.queue.kick();
    expect(context.store.progress(context.id)).toMatchObject({ status: "canceled", enqueued: 100, canceled: 150 });
  });

  it("recovers a wave cut off by a crash without losing anyone", () => {
    const { store, id } = setup(new ScriptedFax(), 150);
    store.setStatus(id, "sending");
    const wave = store.claimWave(id);
    expect(store.progress(id)).toMatchObject({ inFlight: 100, queued: 50 });
    store.recoverInterrupted();
    expect(store.progress(id)).toMatchObject({ status: "queued", inFlight: 0, queued: 150 });
    expect(store.claimWave(id)?.waveNo).toBe(wave?.waveNo);
  });

  it("in chunked mode sends only in time slices", async () => {
    const transport = new ScriptedFax();
    const { queue, store, id } = setup(transport, 3000, { mode: "chunked" });
    await queue.kick();
    expect(transport.calls).toHaveLength(0);
    let slices = 0;
    for (let more = true; more; slices += 1) more = await queue.runSlice(2000);
    expect(slices).toBeGreaterThan(1);
    expect(store.progress(id)).toMatchObject({ status: "completed", enqueued: 3000 });
    expect([...transport.sent.values()].every((count) => count === 1)).toBe(true);
  });
});

describe("Fax history", () => {
  it("filters by campaign", () => {
    const store = new FaxStore(openDatabase(":memory:"));
    const document = store.saveDocument({ filename: "a.pdf", pages: 1, data: Buffer.from("x") });
    const make = (campaignName: string | null) => store.createBlast({ reference: "R", fromName: "O", callerId: "+18005552000", campaignName, audience: null, documentId: document.id, cover: null, pdfPages: 1, totalPages: 1, recipients: people(1), skipped: [], batchSize: 100 });
    make("Fall");
    make(null);
    expect(store.campaignNames()).toEqual(["Fall"]);
    expect(store.listBlasts()).toHaveLength(2);
    expect(store.listBlasts({ campaign: "Fall" })).toHaveLength(1);
    expect(store.listBlasts({ campaign: "__none" })[0].campaignName).toBeNull();
  });
});

describe("fax transports", () => {
  const document: FaxDocumentPayload = { documentId: "d", filename: "a.pdf", pdfPages: 3, totalPages: 4, coverSheet: emptyCoverSheet(), loadPdf: async () => Buffer.from("") };
  const options: FaxOptions = { callerId: "+18005552000", fromName: "Ops", reference: "Ref", campaign: "Fall", idempotencyKey: "b/0/0" };
  const recipients: FaxRecipient[] = [
    { id: 1, faxNumber: "+12145552001", attention: "Dr. A", firstName: "A", facility: "North" },
    { id: 2, faxNumber: "+12145550000", attention: "Dr. B", firstName: "B", facility: "South" },
  ];

  it("mock returns job ids, accurate page counts, and a log line", async () => {
    const log = vi.fn();
    const result = await new MockFaxTransport({ latencyMs: 0, log }).sendFaxBatch(recipients, document, options);
    expect(result).toMatchObject({ acceptedFaxes: 1, acceptedPages: 4 });
    expect(result.results[0]).toMatchObject({ ok: true, jobId: "mockfax-b/0/0-0" });
    expect(result.results[1].ok).toBe(false);
    expect(log.mock.calls[0][0]).toContain("4 pages");
  });

  it("chooses the provider from FAX_PROVIDER, defaulting to mock", () => {
    expect(createFaxTransport({}).id).toBe("mock");
    expect(createFaxTransport({ FAX_PROVIDER: "efax" }).id).toBe("efax");
    expect(createFaxTransport({ FAX_PROVIDER: "something-else" }).id).toBe("mock");
    expect(getFaxConfig({})).toMatchObject({ batchSize: 100, waveDelayMs: 300, provider: "mock" });
    expect(getFaxConfig({ FAX_BATCH_SIZE: "50" }).batchSize).toBe(50);
  });

  it("eFax skeleton shapes a payload and refuses to pretend it sent", async () => {
    const transport = new EfaxCorporateTransport({ apiUrl: "", apiToken: "" });
    expect(transport.buildPayload(recipients, document, options)).toMatchObject({ caller_id: "+18005552000", page_count: 4 });
    expect(transport.setupProblem()).toBeTruthy();
    await expect(transport.sendFaxBatch(recipients, document, options)).rejects.toMatchObject({ action: "stop" });
  });
});
