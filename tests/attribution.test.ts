import { describe, expect, it } from "vitest";
import { openDatabase, type DB } from "@/lib/db";
import { FaxStore } from "@/lib/fax/store";
import { buildRecipients, salesforcePersonId } from "@/lib/recipients";
import { attributionSummary, faxVariants, recordCampaignAttribution } from "@/lib/salesforce/attribution";
import { AttributionStore, runPendingAttributions } from "@/lib/salesforce/attribution-runner";
import { SalesforceRequestError, type SalesforceWriteApi } from "@/lib/salesforce/oauth";
import { Store } from "@/lib/store";

const CAMPAIGN = "701000000000001AAA";
const contact = (n: number) => `003${String(n).padStart(12, "0")}`;
const lead = (n: number) => `00Q${String(n).padStart(12, "0")}`;

interface Call { method: string; path: string; soql?: string; body?: { records: Array<Record<string, unknown>> } & Record<string, unknown> }

/**
 * A pretend org. Contacts and Leads have emails and fax numbers, the campaign
 * has members, and every write is recorded so tests can check what was sent.
 */
function fakeOrg(org: {
  contacts?: Array<{ Id: string; Email?: string; Fax?: string }>;
  leads?: Array<{ Id: string; Email?: string; Fax?: string }>;
  members?: Array<{ Id: string; ContactId?: string; LeadId?: string; Status: string; HasResponded?: boolean }>;
  statuses?: string[];
  refuse?: (record: Record<string, unknown>) => string | null;
  failWrites?: SalesforceRequestError;
} = {}) {
  const calls: Call[] = [];
  const statuses = (org.statuses ?? ["Sent", "Responded"]).map((Label, i) => ({ Label, SortOrder: i + 1, HasResponded: Label === "Responded" }));
  const listIn = (soql: string, field: string) => [...(soql.match(new RegExp(`${field} IN \\((.*?)\\)(?= AND| OR| ORDER|\\)|$)`))?.[1].matchAll(/'((?:[^'\\]|\\.)*)'/g) ?? [])].map((m) => m[1]);
  const api: SalesforceWriteApi = {
    apiVersion: "v60.0",
    get: <T,>(path: string) => api.request<T>("GET", path),
    async request<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
      const soql = path.includes("?q=") ? decodeURIComponent(path.split("?q=")[1]) : undefined;
      calls.push({ method, path, soql, body: body as Call["body"] });
      const page = (records: unknown[]) => ({ records, done: true }) as T;
      if (soql?.includes("FROM Campaign ")) return page([{ Id: CAMPAIGN, IsActive: true }]);
      if (soql?.includes("FROM CampaignMemberStatus")) return page(statuses);
      if (soql?.includes("FROM CampaignMember ")) {
        const ids = listIn(soql, "ContactId");
        return page((org.members ?? []).filter((m) => ids.includes(m.ContactId ?? "") || ids.includes(m.LeadId ?? "")).map((m) => ({ ContactId: null, LeadId: null, HasResponded: false, ...m })));
      }
      for (const [object, rows] of [["Contact", org.contacts ?? []], ["Lead", org.leads ?? []]] as const) {
        if (soql?.includes(`FROM ${object} `)) {
          const field = soql.includes("Email IN") ? "Email" : "Fax";
          const wanted = listIn(soql, field).map((v) => v.toLowerCase());
          return page(rows.filter((r) => wanted.includes(String(r[field] ?? "").toLowerCase())));
        }
      }
      if (path.endsWith("/sobjects/CampaignMemberStatus")) { statuses.push({ Label: String((body as { Label: string }).Label), SortOrder: 9, HasResponded: false }); return { id: "01Y", success: true } as T; }
      if (path.endsWith("/composite/sobjects")) {
        if (org.failWrites) throw org.failWrites;
        const records = (body as { records: Array<Record<string, unknown>> }).records;
        return records.map((r, i) => {
          const why = org.refuse?.(r);
          return why ? { success: false, errors: [{ statusCode: "FIELD_CUSTOM_VALIDATION_EXCEPTION", message: why }] } : { id: `00v${i}`, success: true };
        }) as T;
      }
      throw new Error(`Unexpected call ${method} ${path}`);
    },
  };
  const writes = (method: string) => calls.filter((c) => c.method === method && c.path.endsWith("/composite/sobjects"));
  return { api, calls, writes };
}

describe("recordCampaignAttribution", () => {
  it("updates members already in the campaign and adds everyone else as Sent", async () => {
    const org = fakeOrg({ members: [
      { Id: "00v000000000001", ContactId: contact(1), Status: "Planned" },
      { Id: "00v000000000002", ContactId: contact(2), Status: "Sent" },
      { Id: "00v000000000003", LeadId: lead(3), Status: "Responded", HasResponded: true },
    ] });
    const recipients = [contact(1), contact(2), lead(3), contact(4), lead(5)].map((salesforceId) => ({ salesforceId }));
    const result = await recordCampaignAttribution(CAMPAIGN, recipients, "email", "Sent", { api: org.api });
    expect(result).toMatchObject({ considered: 5, matched: 5, updated: 1, added: 2, unchanged: 1, keptResponded: 1, notFound: 0, failed: 0 });

    const [patch] = org.writes("PATCH");
    expect(patch.path).toBe("/services/data/v60.0/composite/sobjects");
    expect(patch.body).toMatchObject({ allOrNone: false, records: [{ attributes: { type: "CampaignMember" }, id: "00v000000000001", Status: "Sent" }] });
    const [post] = org.writes("POST");
    expect(post.body?.records).toEqual([
      { attributes: { type: "CampaignMember" }, CampaignId: CAMPAIGN, ContactId: contact(4), Status: "Sent" },
      { attributes: { type: "CampaignMember" }, CampaignId: CAMPAIGN, LeadId: lead(5), Status: "Sent" },
    ]);
  });

  it("writes in chunks of 200", async () => {
    const org = fakeOrg();
    const recipients = Array.from({ length: 450 }, (_, i) => ({ salesforceId: contact(i + 1) }));
    const result = await recordCampaignAttribution(CAMPAIGN, recipients, "email", "Sent", { api: org.api });
    expect(org.writes("POST").map((c) => c.body?.records.length)).toEqual([200, 200, 50]);
    expect(result.added).toBe(450);
    // Membership checks are chunked too, so SOQL stays under Salesforce's length limit.
    expect(org.calls.filter((c) => c.soql?.includes("FROM CampaignMember ")).length).toBe(3);
  });

  it("finds CSV people by email, Contacts before Leads, and skips anyone not in Salesforce", async () => {
    const org = fakeOrg({
      contacts: [{ Id: contact(10), Email: "Ann@Clinic.test" }],
      leads: [{ Id: lead(11), Email: "bo@clinic.test" }, { Id: lead(12), Email: "ann@clinic.test" }],
    });
    const csv = buildRecipients(
      { columns: ["Email", "First Name"], rows: [{ Email: "ann@clinic.test", "First Name": "Ann" }, { Email: "bo@clinic.test", "First Name": "Bo" }, { Email: "nobody@else.test", "First Name": "N" }] },
      { email: "Email", firstName: "First Name", lastName: null, company: null },
    ).recipients;
    const result = await recordCampaignAttribution(CAMPAIGN, csv.map((r) => ({ email: r.email, salesforceId: salesforcePersonId(r.fields) })), "email", "Sent", { api: org.api });
    expect(result).toMatchObject({ considered: 3, matched: 2, added: 2, notFound: 1 });
    expect(org.writes("POST")[0].body?.records.map((r) => r.ContactId ?? r.LeadId)).toEqual([contact(10), lead(11)]);
    expect(attributionSummary("Flu Season", result)).toBe("Linked to Campaign: Flu Season | 2 added or updated as Sent, 1 not found in Salesforce");
  });

  it("does nothing to Salesforce when nobody on a CSV is in it", async () => {
    const org = fakeOrg();
    const result = await recordCampaignAttribution(CAMPAIGN, [{ email: "a@x.test" }, { email: "" }], "email", "Sent", { api: org.api });
    expect(result).toMatchObject({ matched: 0, notFound: 2, added: 0 });
    expect(org.writes("POST")).toHaveLength(0);
  });

  it("finds fax recipients however the number was typed in Salesforce", async () => {
    expect(faxVariants("+12145552000")).toEqual(expect.arrayContaining(["2145552000", "(214) 555-2000", "214-555-2000", "+12145552000"]));
    const org = fakeOrg({ contacts: [{ Id: contact(20), Fax: "(214) 555-2000" }], leads: [{ Id: lead(21), Fax: "972.555.3000" }] });
    const result = await recordCampaignAttribution(CAMPAIGN, [{ fax: "+12145552000" }, { fax: "+19725553000" }, { fax: "+14695550000" }], "fax", "Sent", { api: org.api });
    expect(result).toMatchObject({ matched: 2, added: 2, notFound: 1 });
  });

  it("adds the Sent status to a campaign that doesn't have it", async () => {
    const org = fakeOrg({ statuses: ["Planned", "Responded"] });
    const result = await recordCampaignAttribution(CAMPAIGN, [{ salesforceId: contact(1) }], "email", "Sent", { api: org.api });
    expect(result.addedStatus).toBe(true);
    expect(org.calls.find((c) => c.path.endsWith("/sobjects/CampaignMemberStatus"))?.body).toMatchObject({ CampaignId: CAMPAIGN, Label: "Sent", HasResponded: false });
  });

  it("counts records Salesforce refuses without stopping the rest", async () => {
    const org = fakeOrg({ refuse: (r) => (r.ContactId === contact(2) ? "Contact is inactive" : null) });
    const result = await recordCampaignAttribution(CAMPAIGN, [1, 2, 3].map((n) => ({ salesforceId: contact(n) })), "email", "Sent", { api: org.api });
    expect(result).toMatchObject({ added: 2, failed: 1, errors: ["Contact is inactive"] });
  });

  it("refuses an id that isn't a campaign before calling Salesforce", async () => {
    const org = fakeOrg();
    await expect(recordCampaignAttribution("701' OR Id != '", [], "email", "Sent", { api: org.api })).rejects.toThrow("valid Salesforce Campaign");
    expect(org.calls).toHaveLength(0);
  });
});

describe("write-back after a send", () => {
  function emailBlast(db: DB, status: "sending" | "completed", rows: Array<{ email: string; id?: string }>) {
    const store = new Store(db);
    const table = { columns: ["Email", "Salesforce Id"], rows: rows.map((r) => ({ Email: r.email, "Salesforce Id": r.id ?? "" })) };
    const recipients = buildRecipients(table, { email: "Email", firstName: null, lastName: null, company: null }).recipients;
    const id = store.createBlast({ subject: "s", senderName: "n", senderEmail: "e@x.test", campaignName: "Flu Season", sourceLabel: null, compiledHtml: "h", compiledText: "t", recipients, batchSize: 100 });
    const claimed = store.claimBatch(id)!;
    store.recordResults(claimed.messages.map((m, i) => ({ id: m.id, ok: i !== 1 })));
    store.setBlastStatus(id, status);
    new AttributionStore(db).create("email", id, CAMPAIGN, "Flu Season", 0);
    return id;
  }

  it("waits for the send to finish, then writes only the people it reached", async () => {
    const db = openDatabase(":memory:");
    const org = fakeOrg({ contacts: [{ Id: contact(7), Email: "c@x.test" }] });
    const id = emailBlast(db, "sending", [{ email: "a@x.test", id: contact(5) }, { email: "b@x.test", id: contact(6) }, { email: "c@x.test" }]);
    expect(await runPendingAttributions(db, { apiSource: () => ({ api: org.api }), now: 1_000 })).toBe(0);
    expect(org.calls).toHaveLength(0);

    db.prepare("UPDATE blasts SET status = 'completed' WHERE id = ?").run(id);
    expect(await runPendingAttributions(db, { apiSource: () => ({ api: org.api }), now: 2_000 })).toBe(1);
    // b@x.test was rejected by the email service, so it isn't marked Sent.
    expect(org.writes("POST")[0].body?.records.map((r) => r.ContactId)).toEqual([contact(5), contact(7)]);
    const row = new AttributionStore(db).get("email", id)!;
    expect(row.status).toBe("done");
    expect(row.summary).toBe("Linked to Campaign: Flu Season | 2 added or updated as Sent");
  });

  it("keeps the write-back waiting while Salesforce is signed out, and skips it for sample data", async () => {
    const db = openDatabase(":memory:");
    const id = emailBlast(db, "completed", [{ email: "a@x.test", id: contact(5) }]);
    await runPendingAttributions(db, { apiSource: () => ({ problem: "Waiting for a Salesforce sign-in to write back.", waiting: true }) });
    expect(new AttributionStore(db).get("email", id)).toMatchObject({ status: "pending", summary: expect.stringContaining("Waiting for a Salesforce sign-in") });
    await runPendingAttributions(db, { apiSource: () => ({ problem: "Sample Salesforce data is in use, so nothing was written back.", waiting: false }) });
    expect(new AttributionStore(db).get("email", id)?.status).toBe("skipped");
  });

  it("tries again later when Salesforce is rate limited, without touching the send", async () => {
    const db = openDatabase(":memory:");
    const org = fakeOrg({ failWrites: new SalesforceRequestError("Salesforce's daily API limit was reached [REQUEST_LIMIT_EXCEEDED].", 403) });
    const id = emailBlast(db, "completed", [{ email: "a@x.test", id: contact(5) }]);
    await runPendingAttributions(db, { apiSource: () => ({ api: org.api }), now: 10_000 });
    const row = new AttributionStore(db).get("email", id)!;
    expect(row).toMatchObject({ status: "pending", attempts: 1, summary: expect.stringContaining("will try again") });
    expect(new Store(db).getBlast(id)?.status).toBe("completed");
    // Not due again until a minute has passed.
    expect(new AttributionStore(db).due(row.updatedAt + 30_000)).toHaveLength(0);
    expect(new AttributionStore(db).due(row.updatedAt + 61_000)).toHaveLength(1);
  });

  it("reads fax sends from the numbers the provider accepted", async () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO fax_documents (id, filename, size, pages, data, created_at) VALUES ('d', 'a.pdf', 1, 1, x'00', 0)").run();
    const faxStore = new FaxStore(db);
    const id = faxStore.createBlast({ reference: "r", fromName: "f", callerId: "+18005550000", campaignName: "Flu Season", audience: null, documentId: "d", cover: null, pdfPages: 1, totalPages: 1,
      recipients: [{ faxNumber: "+12145552000", attention: "", firstName: "", facility: "", salesforceId: lead(9) }, { faxNumber: "+19725553000", attention: "", firstName: "", facility: "" }], skipped: [], batchSize: 10 });
    const wave = faxStore.claimWave(id)!;
    faxStore.recordResults(wave.messages.map((m) => ({ id: m.id, ok: true })));
    faxStore.setStatus(id, "completed");
    const store = new AttributionStore(db);
    store.create("fax", id, CAMPAIGN, "Flu Season", 0);
    expect(store.reached(store.get("fax", id)!)).toEqual([{ fax: "+12145552000", salesforceId: lead(9) }, { fax: "+19725553000", salesforceId: null }]);
  });

  it("runs again for people a retry reaches later", () => {
    const db = openDatabase(":memory:");
    const id = emailBlast(db, "completed", [{ email: "a@x.test" }, { email: "b@x.test" }]);
    const store = new AttributionStore(db);
    store.finish(store.get("email", id)!, "done", "x");
    new Store(db).requeueFailed(id, 100);
    expect(store.get("email", id)?.status).toBe("pending");
  });
});

describe("Salesforce ids on a list", () => {
  it("reads Contact and Lead ids from id columns only", () => {
    expect(salesforcePersonId({ "Salesforce Id": contact(1) })).toBe(contact(1));
    expect(salesforcePersonId({ "Lead ID": lead(2), Email: "x@y.z" })).toBe(lead(2));
    expect(salesforcePersonId({ "Contact Id": "00v000000000001" })).toBeNull();
    expect(salesforcePersonId({ Notes: contact(1) })).toBeNull();
  });
});
