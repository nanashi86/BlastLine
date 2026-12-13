import { describe, expect, it, vi } from "vitest";
import { brandVariables, contrast, DEFAULT_BRANDING, textOnColor } from "@/lib/branding";
import { countdownPhrase, invalidCountdownTags, isCalendarDate, resolveCountdownTags } from "@/lib/countdown";
import { openDatabase } from "@/lib/db";
import { applyFaxTags, unknownFaxTags } from "@/lib/fax/document";
import { applyMergeTags, findUnknownMergeTags } from "@/lib/email/merge";
import { isEmailColumn, isFaxColumn } from "@/lib/recipients";
import { LATE_LIMIT_MS, ScheduleRunner } from "@/lib/schedule/runner";
import { ScheduleStore } from "@/lib/schedule/store";
import { ruleDates, zonedTimeToUtc } from "@/lib/schedule/time";
import { getBranding, saveBranding } from "@/lib/settings";

const noon = (date: string) => new Date(`${date}T18:00:00Z`);

describe("countdown tags", () => {
  it("counts days from the send date", () => {
    const text = "Starts {{DaysUntil:2026-11-20}}";
    expect(resolveCountdownTags(text, noon("2026-11-15"))).toBe("Starts in 5 days");
    expect(resolveCountdownTags(text, noon("2026-11-19"))).toBe("Starts tomorrow");
    expect(resolveCountdownTags(text, noon("2026-11-20"))).toBe("Starts today");
    expect(resolveCountdownTags("{{Countdown:2026-11-20}}", noon("2026-11-23"))).toBe("3 days ago");
    expect(countdownPhrase(-1)).toBe("yesterday");
  });

  it("uses the calendar day in the send's time zone", () => {
    const lateEvening = new Date("2026-11-20T03:00:00Z"); // 9 PM on Nov 19 in Chicago.
    expect(resolveCountdownTags("{{DaysUntil:2026-11-20}}", lateEvening, "America/Chicago")).toBe("tomorrow");
    expect(resolveCountdownTags("{{DaysUntil:2026-11-20}}", lateEvening, "UTC")).toBe("today");
  });

  it("flags impossible dates instead of sending them", () => {
    expect(isCalendarDate("2026-02-30")).toBe(false);
    expect(invalidCountdownTags("{{DaysUntil:2026-02-30}}")).toHaveLength(1);
    expect(findUnknownMergeTags("{{Countdown:soon}} {{DaysUntil:2026-11-20}}")).toEqual(["Countdown:soon"]);
    expect(unknownFaxTags("{{DaysUntil:next week}}")).toHaveLength(1);
    expect(findUnknownMergeTags("{{DaysUntil:2026-11-20}}")).toEqual([]);
  });

  it("resolves in email and fax merging", () => {
    const values = { FirstName: "Ana", LastName: "", Company: "" };
    expect(applyMergeTags("Hi {{FirstName}} {{DaysUntil:2000-01-01}}", values, { html: false })).toMatch(/^Hi Ana \d+ days ago$/);
    expect(applyFaxTags("{{DaysUntil:2000-01-01}}", { attention: "", firstName: "", facility: "" })).toMatch(/days ago$/);
  });
});

describe("schedule dates", () => {
  it("keeps the local send time across daylight saving", () => {
    expect(new Date(zonedTimeToUtc("2026-10-30", "09:00", "America/Chicago")).toISOString()).toBe("2026-10-30T14:00:00.000Z");
    expect(new Date(zonedTimeToUtc("2026-11-02", "09:00", "America/Chicago")).toISOString()).toBe("2026-11-02T15:00:00.000Z");
  });

  it("expands picked dates and intervals", () => {
    expect(ruleDates({ kind: "dates", dates: ["2026-11-20", "2026-11-18", "2026-11-20"] })).toEqual(["2026-11-18", "2026-11-20"]);
    expect(ruleDates({ kind: "interval", start: "2026-11-10", everyDays: 3, count: 3, skipWeekends: false })).toEqual(["2026-11-10", "2026-11-13", "2026-11-16"]);
  });

  it("skips weekends without losing sends", () => {
    const dates = ruleDates({ kind: "interval", start: "2026-11-13", everyDays: 1, count: 3, skipWeekends: true });
    expect(dates).toEqual(["2026-11-13", "2026-11-16", "2026-11-17"]);
  });
});

describe("schedule runner", () => {
  const T = 1_800_000_000_000;
  const job = { mode: "email" as const, name: "Bulletin", subject: "Hello", payload: {}, audience: { kind: "static" as const, label: "List" }, rule: { kind: "dates" as const, dates: [] }, sendTime: "09:00", timeZone: "America/Chicago" };
  const setup = (instants: number[]) => {
    const store = new ScheduleStore(openDatabase(":memory:"));
    const id = store.createJob(job, instants);
    const fire = vi.fn(async () => ({ blastId: "blast-1" }));
    return { store, id, fire, runner: new ScheduleRunner(store, fire) };
  };

  it("sends each date once and finishes", async () => {
    const { store, id, fire, runner } = setup([T, T + 1000]);
    await runner.check(T);
    await runner.check(T);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(store.getJob(id)?.status).toBe("active");
    await runner.check(T + 1000);
    expect(fire).toHaveBeenCalledTimes(2);
    expect(store.getJob(id)?.status).toBe("completed");
    expect(store.listJobs()[0]).toMatchObject({ sent: 2, total: 2, nextRunAt: null });
  });

  it("does nothing early, while paused, or after cancel", async () => {
    const { store, id, fire, runner } = setup([T]);
    await runner.check(T - 1);
    store.setStatus(id, "paused");
    await runner.check(T);
    store.setStatus(id, "active");
    store.cancelJob(id);
    await runner.check(T);
    expect(fire).not.toHaveBeenCalled();
    expect(store.getJob(id)?.status).toBe("canceled");
  });

  it("skips a send that is too late rather than blasting hours off schedule", async () => {
    const { store, fire, runner } = setup([T]);
    await runner.check(T + LATE_LIMIT_MS + 1);
    expect(fire).not.toHaveBeenCalled();
    expect(store.listJobs()[0].problem).toMatch(/Skipped/);
  });

  it("records a failed send and keeps later dates", async () => {
    const { store, id, fire, runner } = setup([T, T + 1000]);
    fire.mockRejectedValueOnce(new Error("Salesforce is down"));
    await runner.check(T);
    expect(store.listJobs()[0].problem).toBe("Salesforce is down");
    expect(store.getJob(id)?.status).toBe("active");
    await runner.check(T + 1000);
    expect(fire).toHaveBeenCalledTimes(2);
  });

  it("never repeats a send interrupted by a restart", async () => {
    const { store, fire, runner } = setup([T]);
    const [run] = store.dueRuns(T);
    store.claimRun(run.id);
    store.recoverInterrupted();
    await runner.check(T);
    expect(fire).not.toHaveBeenCalled();
    expect(store.listJobs()[0].problem).toMatch(/restarted/);
  });

  it("replaces future sends when edited and keeps made ones", async () => {
    const { store, id, runner } = setup([T, T + 1000]);
    await runner.check(T);
    store.reschedule(id, { rule: job.rule, sendTime: "10:00", timeZone: "UTC" }, [T + 5000]);
    expect(store.listJobs()[0]).toMatchObject({ total: 2, sent: 1, nextRunAt: T + 5000, sendTime: "10:00" });
  });
});

describe("branding", () => {
  it("picks readable text for any color", () => {
    expect(textOnColor("#007A87")).toBe("#ffffff");
    expect(textOnColor("#FFD400")).toBe("#16181d");
    // The default yellow is too light for white text, so buttons use the brand gray.
    expect(brandVariables(DEFAULT_BRANDING)["--brand-on-primary"].toLowerCase()).toBe("#16181d");
    expect(contrast("#34BFC2", "#333333")).toBeGreaterThan(4.5);
  });

  it("defaults to a placeholder company with no logo, and saves changes", () => {
    const db = openDatabase(":memory:");
    expect(getBranding(db)).toMatchObject({ companyName: "Your Company", logoUrl: "" });
    saveBranding(db, { companyName: "Acme", logoUrl: "/api/assets/abc", primaryColor: "#112233", secondaryColor: "#445566", neutralColor: "#222222" });
    expect(getBranding(db).primaryColor).toBe("#112233");
  });

  it("keeps a removed logo removed", () => {
    const db = openDatabase(":memory:");
    saveBranding(db, { companyName: "Acme", logoUrl: "", primaryColor: "#112233", secondaryColor: "#445566", neutralColor: "#222222" });
    expect(getBranding(db)).toMatchObject({ companyName: "Acme", logoUrl: "" });
  });

  it("loads settings saved before secondary colors existed", () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO settings (key, value) VALUES ('branding', ?)").run(JSON.stringify({ companyName: "Acme Labs", logoUrl: "/brand/acme.png", primaryColor: "#007A87" }));
    expect(getBranding(db)).toMatchObject({ primaryColor: "#007A87", secondaryColor: "#F5B400", neutralColor: "#16181D" });
  });
});

describe("recipient columns per mode", () => {
  it("tells fax and email columns apart", () => {
    expect(["FaxNumber", "Fax Number", "fax"].every(isFaxColumn)).toBe(true);
    expect(isFaxColumn("Company")).toBe(false);
    expect(isEmailColumn("E-mail")).toBe(true);
  });
});

describe("fault tolerance", () => {
  it("falls back to default settings when the table is missing or holds bad data", async () => {
    const { default: Database } = await import("better-sqlite3");
    const bare = new Database(":memory:");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getBranding(bare).companyName).toBe("Your Company");
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO settings (key, value) VALUES ('branding', '{not json')").run();
    expect(getBranding(db).primaryColor).toBe("#FFD400");
    warn.mockRestore();
  });

  it("adds missing tables to a database opened by older code", async () => {
    const { ensureSchema } = await import("@/lib/db");
    const db = openDatabase(":memory:");
    db.exec("DROP TABLE scheduled_runs; DROP TABLE settings");
    ensureSchema(db);
    expect(() => new ScheduleStore(db).dueRuns(Date.now())).not.toThrow();
    expect(getBranding(db).companyName).toBe("Your Company");
  });

  it("keeps the scheduler alive when a tick fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { dueRuns: () => { throw new Error("no such table: scheduled_runs"); } } as unknown as ScheduleStore;
    const runner = new ScheduleRunner(broken, vi.fn());
    await expect(runner.check()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
