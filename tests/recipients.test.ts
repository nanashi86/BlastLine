import { describe, expect, it } from "vitest";
import { CsvProvider, parseCsv } from "@/lib/providers/csv";
import { SalesforceProvider } from "@/lib/providers/salesforce";
import { MockSalesforceAudienceService } from "@/lib/salesforce/mock";
import { createSalesforceAudienceService } from "@/lib/salesforce";
import { autoMapFaxFields } from "@/lib/fax/numbers";
import { autoMapFields, buildRecipients, isValidEmail } from "@/lib/recipients";

describe("autoMapFields", () => {
  it.each([
    [["Email", "First Name", "Last Name"], "Email", "First Name", "Last Name"],
    [["E-mail Address", "FNAME", "LNAME"], "E-mail Address", "FNAME", "LNAME"],
    [["email_address", "first_name", "surname"], "email_address", "first_name", "surname"],
    [["Work Email (primary)", "Given Name", "Family Name"], "Work Email (primary)", "Given Name", "Family Name"],
  ])("maps %j", (columns, email, first, last) => {
    expect(autoMapFields(columns)).toMatchObject({ email, firstName: first, lastName: last });
  });
  it("maps Salesforce's Account Name to Company", () => {
    expect(autoMapFields(["Account Name"]).company).toBe("Account Name");
  });
  it("leaves unknown columns unmapped", () => {
    expect(autoMapFields(["Region"]).email).toBeNull();
  });
});

describe("parseCsv", () => {
  it("handles BOMs, quotes, blank lines, and short rows", () => {
    const table = parseCsv('\uFEFFEmail,Name\r\n"a@b.co","Reyes, Ana"\r\n\r\nc@d.co\r\n');
    expect(table.columns).toEqual(["Email", "Name"]);
    expect(table.rows).toEqual([{ Email: "a@b.co", Name: "Reyes, Ana" }, { Email: "c@d.co", Name: "" }]);
  });
  it("handles semicolon-delimited Excel exports", () => {
    expect(parseCsv("Email;Name\na@b.co;Ana").rows[0].Name).toBe("Ana");
  });
  it("names blank and repeated headers", () => {
    expect(parseCsv("Email,,Email\na,b,c").columns).toEqual(["Email", "Column 2", "Email 2"]);
  });
  it("loads through the provider interface", async () => {
    expect((await new CsvProvider().load({ text: "Email\na@b.co" })).rows).toHaveLength(1);
  });
});

describe("buildRecipients", () => {
  const mapping = { email: "Email", firstName: "First", lastName: null, company: null };
  it("removes duplicates and invalid addresses and counts each", () => {
    const report = buildRecipients({
      columns: ["Email", "First"],
      rows: [
        { Email: "A@B.co ", First: "Ann" },
        { Email: "a@b.co", First: "Dup" },
        { Email: "not-an-email", First: "Bad" },
        { Email: "", First: "No address" },
        { Email: "", First: "" },
        { Email: "c@d.co", First: "" },
      ],
    }, mapping);
    expect(report.recipients.map((r) => r.email)).toEqual(["a@b.co", "c@d.co"]);
    expect(report).toMatchObject({ duplicates: 1, invalid: 1, blankEmail: 1, missingFirstName: 1 });
  });
  it.each(["a@b", "a b@c.co", "@b.co", "a@b.c"])("rejects %s", (email) => expect(isValidEmail(email)).toBe(false));
  it.each(["a+tag@b.co", "first.last@sub.example.org"])("accepts %s", (email) => expect(isValidEmail(email)).toBe(true));
});

describe("buildRecipients suppression", () => {
  it("excludes suppressed addresses and counts them", () => {
    const report = buildRecipients(
      { columns: ["Email"], rows: [{ Email: "Stay@B.co" }, { Email: "gone@b.co" }] },
      { email: "Email", firstName: null, lastName: null, company: null },
      new Set(["gone@b.co"]),
    );
    expect(report.recipients.map((r) => r.email)).toEqual(["stay@b.co"]);
    expect(report.suppressed).toBe(1);
  });
});

describe("Salesforce audiences", () => {
  const service = new MockSalesforceAudienceService();
  const campaigns = new SalesforceProvider("salesforce-campaign", "campaign", service);
  const reports = new SalesforceProvider("salesforce-report", "report", service);

  it("offers campaigns and reports of 2,000 to 3,000 members", async () => {
    const sizes = [...(await campaigns.listSources()), ...(await reports.listSources())].map((s) => s.rowCount ?? 0);
    expect(sizes.some((size) => size >= 2000 && size <= 3000)).toBe(true);
    expect(sizes.length).toBeGreaterThan(3);
  });

  it("returns the requested fields, which map for both email and fax", async () => {
    const table = await campaigns.load({ sourceId: "701MOCK0002" }, { channel: "email" });
    expect(table.columns).toEqual(expect.arrayContaining(["Email", "FirstName", "LastName", "Company", "FaxNumber"]));
    expect(autoMapFields(table.columns)).toMatchObject({ email: "Email", firstName: "FirstName", lastName: "LastName", company: "Company" });
    expect(autoMapFaxFields(table.columns)).toMatchObject({ fax: "FaxNumber", firstName: "FirstName", facility: "Company" });
  });

  it("applies the right opt-out for each channel", async () => {
    const raw = await service.getCampaignMembers("701MOCK0002");
    const email = await campaigns.load({ sourceId: "701MOCK0002" }, { channel: "email" });
    const fax = await campaigns.load({ sourceId: "701MOCK0002" }, { channel: "fax" });
    expect(email.optedOut).toBe(raw.filter((m) => m.optedOutOfEmail).length);
    expect(fax.optedOut).toBe(raw.filter((m) => m.optedOutOfFax).length);
    expect(email.rows.length + (email.optedOut ?? 0)).toBe(raw.length);
    expect(email.optedOut).not.toBe(fax.optedOut);
  });

  it("loads reports in their own columns, which still map for email and fax", async () => {
    const table = await reports.load({ sourceId: "00OMOCK0001" }, { channel: "fax" });
    expect(autoMapFields(table.columns)).toMatchObject({ email: "Email", firstName: "First Name", lastName: "Last Name", company: "Account Name" });
    expect(autoMapFaxFields(table.columns)).toMatchObject({ fax: "Fax" });
    expect(table.warning).toBeUndefined();
  });

  it("uses sample data only when no Salesforce app is set up", () => {
    expect(createSalesforceAudienceService({}).id).toBe("mock");
    expect(createSalesforceAudienceService({ SALESFORCE_MODE: "live" }).id).toBe("live");
    expect(createSalesforceAudienceService({ SALESFORCE_CLIENT_ID: "x" }).id).toBe("live");
  });

  it("explains a live connection that isn't set up", async () => {
    const provider = new SalesforceProvider("salesforce-campaign", "campaign", createSalesforceAudienceService({ SALESFORCE_CLIENT_ID: "x" }));
    await expect(provider.listSources()).rejects.toThrow("SALESFORCE_CLIENT_SECRET");
  });
});

