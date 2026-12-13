import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "@/lib/db";
import { DispatchEngine, renderMessage } from "@/lib/dispatch/engine";
import { RateLimiter, type Clock } from "@/lib/dispatch/rate-limiter";
import { emptyCoverSheet } from "@/lib/fax/document";
import { FaxStore } from "@/lib/fax/store";
import { listHistory, recipientsCsv } from "@/lib/history";
import { MockTransport } from "@/lib/transports/mock";
import { ResendTransport } from "@/lib/transports/resend";
import { SesTransport } from "@/lib/transports/ses";
import { SANDBOX_RECIPIENT_MESSAGE } from "@/lib/transports/messages";
import { applyResendEvent, verifyResendWebhook } from "@/lib/transports/resend-webhook";
import { SendFailure, type DeliveryResult, type EmailTransportService, type OutboundEmail } from "@/lib/transports/types";
import { Store, type MessageRow } from "@/lib/store";

/** Virtual time: sleeps return immediately and advance the clock, so the tests measure pacing exactly. */
class FakeClock implements Clock {
  time = 0;
  now = () => this.time;
  sleep = async (ms: number) => {
    this.time += ms;
  };
}

const people = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    email: `user${i}@example.com`, firstName: `F${i}`, lastName: `L${i}`, company: "Acme", fields: {},
  }));

function setup(transport: EmailTransportService, options: { recipients?: number; delayMs?: number; mode?: "worker" | "chunked"; concurrency?: number; maxAttempts?: number; realClock?: boolean; campaignName?: string | null } = {}) {
  const store = new Store(openDatabase(":memory:"));
  const clock = new FakeClock();
  const id = store.createBlast({
    subject: "Hi {{FirstName}}",
    senderName: 'Eric "E" L',
    senderEmail: "eric@example.org",
    campaignName: options.campaignName ?? null,
    sourceLabel: null,
    compiledHtml: "<p>Hi {{FirstName}}, {{Company}}</p><a href='{{UnsubscribeUrl}}'>x</a>",
    compiledText: "Hi {{FirstName}}",
    recipients: people(options.recipients ?? 250),
    batchSize: 100,
  });
  const usedClock = options.realClock ? undefined : clock;
  const engine = new DispatchEngine({
    store, transport, mode: options.mode,
    limiter: new RateLimiter(options.delayMs ?? 500, usedClock),
    baseUrl: "https://app.example.org",
    concurrency: options.concurrency ?? 2,
    maxAttempts: options.maxAttempts ?? 6,
    clock: usedClock,
    random: () => 0,
  });
  return { store, engine, id, clock };
}

class ScriptedSender implements EmailTransportService {
  readonly id = "scripted";
  readonly maxBatchSize = 100;
  calls: Array<{ key: string; to: string[]; subject: string }> = [];
  delivered = new Map<string, number>();
  constructor(private readonly script: (call: number, emails: OutboundEmail[], key: string) => DeliveryResult[] | Error | void = () => {}) {}
  async sendBatch(emails: OutboundEmail[], { idempotencyKey }: { idempotencyKey: string }) {
    const call = this.calls.length;
    this.calls.push({ key: idempotencyKey, to: emails.map((e) => e.to), subject: emails[0].subject });
    const outcome = this.script(call, emails, idempotencyKey);
    if (outcome instanceof Error) throw outcome;
    if (outcome) return outcome;
    for (const e of emails) this.delivered.set(e.to, (this.delivered.get(e.to) ?? 0) + 1);
    return emails.map((_, i) => ({ ok: true as const, providerId: `${idempotencyKey}-${i}` }));
  }
}

describe("RateLimiter", () => {
  it("spaces every caller evenly and honors holds", async () => {
    const clock = new FakeClock();
    const limiter = new RateLimiter(500, clock);
    const stamps: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      await limiter.acquire();
      stamps.push(clock.time);
    }
    expect(stamps).toEqual([0, 500, 1000, 1500]);
    limiter.holdFor(5000);
    await limiter.acquire();
    expect(clock.time).toBe(6500);
  });
});

describe("DispatchEngine", () => {
  it("sends 2,500 recipients exactly once, in batches of 100 at the rate limit", async () => {
    const sender = new ScriptedSender();
    const { engine, store, id, clock } = setup(sender, { recipients: 2500, delayMs: 500 });
    await engine.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", sent: 2500, failed: 0, pending: 0 });
    expect(sender.calls).toHaveLength(25);
    expect(sender.calls.every((c) => c.to.length <= 100)).toBe(true);
    expect(new Set(sender.calls.map((c) => c.key)).size).toBe(25);
    expect(sender.delivered.size).toBe(2500);
    expect([...sender.delivered.values()].every((n) => n === 1)).toBe(true);
    // 25 calls at 2 per second means at least 12 seconds of pacing.
    expect(clock.time).toBeGreaterThanOrEqual(12000);
  });

  it("sends 3,200 in batches of 100 at least 300ms apart, under 10 requests per second", async () => {
    const stamps: number[] = [];
    let context: ReturnType<typeof setup>;
    const transport = new ScriptedSender(() => { stamps.push(context.clock.time); });
    context = setup(transport, { recipients: 3200, delayMs: 300, concurrency: 1 });
    await context.engine.kick();
    expect(context.store.progress(context.id)).toMatchObject({ status: "completed", sent: 3200, failed: 0 });
    expect(transport.calls).toHaveLength(32);
    expect(Math.max(...transport.calls.map((c) => c.to.length))).toBe(100);
    const gaps = stamps.slice(1).map((time, index) => time - stamps[index]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(300);
    expect(new Set(transport.delivered.keys()).size).toBe(3200);
  });

  it("keeps requests spaced when two workers run on real timers", async () => {
    const stamps: number[] = [];
    const transport = new ScriptedSender(() => { stamps.push(performance.now()); });
    const { engine } = setup(transport, { recipients: 1000, delayMs: 25, concurrency: 2, realClock: true });
    await engine.kick();
    expect(stamps).toHaveLength(10);
    // Timers can jitter one gap, so this measures the pace of the whole run.
    expect(stamps[9] - stamps[0]).toBeGreaterThanOrEqual(25 * 9 * 0.9);
  });

  it("in chunked mode sends only in time slices, and finishes with nothing resent", async () => {
    const transport = new ScriptedSender();
    const { engine, store, id } = setup(transport, { recipients: 3000, delayMs: 300, mode: "chunked", concurrency: 1 });
    await engine.kick();
    expect(transport.calls).toHaveLength(0);
    let slices = 0;
    for (let more = true; more; slices += 1) more = await engine.runSlice(2000);
    expect(slices).toBeGreaterThan(1);
    expect(store.progress(id)).toMatchObject({ status: "completed", sent: 3000, pending: 0 });
    expect([...transport.delivered.values()].every((n) => n === 1)).toBe(true);
  });

  it("merges each recipient and sets unsubscribe headers", () => {
    const store = new Store(openDatabase(":memory:"));
    const id = store.createBlast({ subject: "Hi {{FirstName}}", senderName: 'Eric "E" L', senderEmail: "e@x.org", campaignName: null, sourceLabel: null, compiledHtml: "{{Company}} <a href='{{UnsubscribeUrl}}'>u</a>", compiledText: "t", recipients: people(1), batchSize: 100 });
    const message = store.claimBatch(id)!.messages[0] as MessageRow;
    const email = renderMessage(store.getBlast(id)!, message, "https://app.example.org");
    expect(email.subject).toBe("Hi F0");
    expect(email.from).toBe('"Eric E L" <e@x.org>');
    expect(email.html).toContain("Acme");
    expect(email.html).toContain("https://app.example.org/unsubscribe?t=");
    expect(email.headers?.["List-Unsubscribe"]).toContain("/api/unsubscribe?t=");
    expect(email.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("embeds hosted images in every email of a send from a local computer", async () => {
    const store = new Store(openDatabase(":memory:"));
    const hash = "a".repeat(32);
    store.putImage(hash, "image/png", Buffer.from("logo"));
    const id = store.createBlast({ subject: "S", senderName: "E", senderEmail: "e@x.org", campaignName: null, sourceLabel: null, compiledHtml: `<img src="http://localhost:3000/api/assets/${hash}"> {{FirstName}}`, compiledText: "t", recipients: people(3), batchSize: 100 });
    const seen: OutboundEmail[] = [];
    const transport = new ScriptedSender((_c, emails) => { seen.push(...emails); });
    const engine = new DispatchEngine({ store, transport, limiter: new RateLimiter(1), baseUrl: "http://localhost:3000", concurrency: 1, maxAttempts: 2 });
    await engine.kick();
    expect(store.progress(id)?.sent).toBe(3);
    expect(seen).toHaveLength(3);
    expect(seen[1].html).toBe(`<img src="cid:${hash}"> F1`);
    expect(seen[1].inlineImages?.[0]).toMatchObject({ contentId: hash, content: Buffer.from("logo").toString("base64") });
  });

  it("leaves image links alone on a public server", async () => {
    const seen: OutboundEmail[] = [];
    const { engine } = setup(new ScriptedSender((_c, emails) => { seen.push(...emails); }), { recipients: 1 });
    await engine.kick();
    expect(seen[0].inlineImages).toBeUndefined();
  });

  it("works with no campaign, and with one", async () => {
    const a = setup(new ScriptedSender(), { recipients: 1 });
    await a.engine.kick();
    expect(a.store.progress(a.id)).toMatchObject({ status: "completed", campaignName: null });
    const b = setup(new ScriptedSender(), { recipients: 1, campaignName: "Fall" });
    await b.engine.kick();
    expect(b.store.progress(b.id)?.campaignName).toBe("Fall");
  });

  it("retries with the same key after a 429 and waits as long as it was told", async () => {
    const sender = new ScriptedSender((call) => (call === 0 ? new SendFailure("slow down", "retry", 30_000) : undefined));
    const { engine, store, id, clock } = setup(sender, { recipients: 50, concurrency: 1 });
    await engine.kick();
    expect(sender.calls.map((c) => c.key)).toEqual([sender.calls[0].key, sender.calls[0].key]);
    expect(clock.time).toBeGreaterThanOrEqual(30_000);
    expect(store.progress(id)).toMatchObject({ status: "completed", sent: 50 });
  });

  it("pauses on a fatal error, keeps the rest queued, and resumes without resending", async () => {
    let broken = true;
    const sender = new ScriptedSender((call) => (call === 1 && broken ? new SendFailure("Quota used up", "stop") : undefined));
    const { engine, store, id } = setup(sender, { recipients: 300, concurrency: 1 });
    await engine.kick();
    expect(store.progress(id)).toMatchObject({ status: "paused", sent: 100, pending: 200, error: "Quota used up" });
    broken = false;
    store.setBlastStatus(id, "queued");
    await engine.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", sent: 300, error: null });
    expect([...sender.delivered.values()].every((n) => n === 1)).toBe(true);
  });

  it("pauses after a long outage rather than burning through the list", async () => {
    const sender = new ScriptedSender(() => new SendFailure("503", "retry"));
    const { engine, store, id } = setup(sender, { recipients: 500, concurrency: 1, maxAttempts: 3 });
    await engine.kick();
    expect(sender.calls).toHaveLength(3);
    const progress = store.progress(id)!;
    expect(progress).toMatchObject({ status: "paused", sent: 0, failed: 0, pending: 500 });
    expect(progress.error).toContain("Gave up after 3 tries");
  });

  it("records per-recipient failures and retries only those", async () => {
    const sender = new ScriptedSender((call, emails) =>
      call === 0
        ? emails.map((e, i) => (i < 2 ? { ok: false as const, error: "Bad address" } : { ok: true as const, providerId: e.to }))
        : undefined,
    );
    const { engine, store, id } = setup(sender, { recipients: 10, concurrency: 1 });
    await engine.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", sent: 8, failed: 2 });
    expect(store.failures(id)[0].error).toBe("Bad address");
    const firstKey = sender.calls[0].key;
    expect(store.requeueFailed(id, 100)).toBe(2);
    await engine.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", sent: 10, failed: 0 });
    expect(sender.calls[1].to).toHaveLength(2);
    expect(sender.calls[1].key).not.toBe(firstKey);
  });

  it("cancels promptly, and in-flight batches still finish cleanly", async () => {
    let store: Store;
    let id: string;
    const sender = new ScriptedSender((call) => {
      if (call === 1) store.setBlastStatus(id, "canceled");
    });
    const context = setup(sender, { recipients: 500, concurrency: 1 });
    store = context.store;
    id = context.id;
    await context.engine.kick();
    expect(store.progress(id)).toMatchObject({ status: "canceled", sent: 200, canceled: 300, pending: 0 });
  });

  it("recovers a crash mid-batch with the same idempotency key and same content", async () => {
    const store = new Store(openDatabase(":memory:"));
    const id = store.createBlast({ subject: "S", senderName: "E", senderEmail: "e@x.org", campaignName: null, sourceLabel: null, compiledHtml: "h", compiledText: "t", recipients: people(150), batchSize: 100 });
    store.setBlastStatus(id, "sending");
    const interrupted = store.claimBatch(id)!;
    store.recoverInterrupted();
    expect(store.getBlast(id)?.status).toBe("queued");
    const again = store.claimBatch(id)!;
    expect(again.batchNo).toBe(interrupted.batchNo);
    expect(again.messages.map((m) => m.email)).toEqual(interrupted.messages.map((m) => m.email));
  });

  it("runs the mock sender on real timers", async () => {
    const { engine, store, id } = setup(new MockTransport({ latencyMs: 1 }), { recipients: 200, delayMs: 2, realClock: true });
    await engine.kick();
    expect(store.progress(id)).toMatchObject({ status: "completed", sent: 200 });
  });

  it("processes queued blasts one after another", async () => {
    const sender = new ScriptedSender();
    const { engine, store, id } = setup(sender, { recipients: 10 });
    const second = store.createBlast({ subject: "Two", senderName: "E", senderEmail: "e@x.org", campaignName: null, sourceLabel: null, compiledHtml: "h", compiledText: "t", recipients: people(5), batchSize: 100 });
    await engine.kick();
    expect(store.progress(id)?.status).toBe("completed");
    expect(store.progress(second)?.status).toBe("completed");
  });
});

describe("SesTransport", () => {
  const email = (to: string, extra: Partial<OutboundEmail> = {}): OutboundEmail => ({ from: '"Acme" <a@mail.x.org>', to, subject: "Hi", html: "<p>h</p>", text: "t", headers: { "List-Unsubscribe": "<https://u>" }, ...extra });
  const named = (name: string, message = name) => Object.assign(new Error(message), { name });
  type Command = { input: { Destination: { ToAddresses: string[] }; Content: { Simple: { Headers: unknown[]; Attachments?: Array<Record<string, unknown>> } } } };
  const transport = (reply: (to: string, call: number) => unknown, rate = 1000) => {
    const clock = new FakeClock();
    const commands: Command[] = [];
    const client = { send: async (command: Command) => {
      commands.push(command);
      const outcome = reply(command.input.Destination.ToAddresses[0], commands.length - 1);
      if (outcome instanceof Error) throw outcome;
      return { MessageId: `id-${command.input.Destination.ToAddresses[0]}` };
    } };
    return { ses: new SesTransport({ client: client as never, maxPerSecond: rate, clock }), commands, clock };
  };

  it("sends one personalized email per recipient with unsubscribe headers", async () => {
    const { ses, commands } = transport(() => undefined);
    expect(await ses.sendBatch([email("a@x.co"), email("b@x.co")], { idempotencyKey: "k" })).toEqual([
      { ok: true, providerId: "id-a@x.co" },
      { ok: true, providerId: "id-b@x.co" },
    ]);
    expect(commands[0].input.Content.Simple.Headers).toEqual([{ Name: "List-Unsubscribe", Value: "<https://u>" }]);
  });

  it("holds to the account's send rate", async () => {
    const { ses, clock } = transport(() => undefined, 10);
    await ses.sendBatch(Array.from({ length: 11 }, (_, i) => email(`u${i}@x.co`)), { idempotencyKey: "k" });
    expect(clock.time).toBeGreaterThanOrEqual(1000);
  });

  it("embeds inline images", async () => {
    const { ses, commands } = transport(() => undefined);
    await ses.sendBatch([email("a@x.co", { inlineImages: [{ contentId: "abc", filename: "a.png", mime: "image/png", content: "aGk=" }] })], { idempotencyKey: "k" });
    expect(commands[0].input.Content.Simple.Attachments?.[0]).toMatchObject({ ContentDisposition: "INLINE", ContentId: "abc", FileName: "a.png" });
  });

  it("reports a rejected recipient and carries on", async () => {
    const { ses } = transport((to) => (to === "bad@x.co" ? named("MessageRejected", "Address not verified") : undefined));
    expect(await ses.sendBatch([email("bad@x.co"), email("b@x.co")], { idempotencyKey: "k" })).toEqual([
      { ok: false, error: "Address not verified" },
      { ok: true, providerId: "id-b@x.co" },
    ]);
  });

  it("waits out throttling without failing the email", async () => {
    const { ses, commands } = transport((_to, call) => (call < 2 ? named("TooManyRequestsException") : undefined));
    expect((await ses.sendBatch([email("a@x.co")], { idempotencyKey: "k" }))[0].ok).toBe(true);
    expect(commands).toHaveLength(3);
  });

  it("stops the send on an account problem before anything went out", async () => {
    const { ses } = transport(() => named("SendingPausedException"));
    await expect(ses.sendBatch([email("a@x.co")], { idempotencyKey: "k" })).rejects.toMatchObject({ action: "stop", message: "Sending is paused on this Amazon SES account." });
  });

  it("keeps accepted emails when the account fails partway, so none are resent", async () => {
    const { ses, commands } = transport((_to, call) => (call === 1 ? named("LimitExceededException") : undefined));
    const results = await ses.sendBatch([email("a@x.co"), email("b@x.co"), email("c@x.co")], { idempotencyKey: "k" });
    expect(results.map((r) => r.ok)).toEqual([true, false, false]);
    expect(commands).toHaveLength(2);
    expect(results[2]).toMatchObject({ error: expect.stringContaining("daily sending limit") });
  });

  it("retries a connection problem when nothing was sent", async () => {
    const { ses } = transport(() => named("InternalFailure", "SES hiccup"));
    await expect(ses.sendBatch([email("a@x.co")], { idempotencyKey: "k" })).rejects.toMatchObject({ action: "retry" });
  });
});

describe("Sent History", () => {
  const sendTo = async (store: Store, count: number, campaignName: string | null, script?: ConstructorParameters<typeof ScriptedSender>[0]) => {
    const id = store.createBlast({ subject: `S ${campaignName}`, senderName: "E", senderEmail: "e@x.org", campaignName, sourceLabel: "Fall list", compiledHtml: "h", compiledText: "t", recipients: people(count), batchSize: 100 });
    const transport = new ScriptedSender(script);
    const engine = new DispatchEngine({ store, transport, limiter: new RateLimiter(1), baseUrl: "https://a.b", concurrency: 1, maxAttempts: 2, random: () => 0 });
    await engine.kick();
    return id;
  };
  const rejectFirst = (_call: number, emails: OutboundEmail[]) =>
    emails.map((e, i) => (i === 0 ? { ok: false as const, error: "Bad address" } : { ok: true as const, providerId: `p-${e.to}` }));

  it("counts confirmed delivery separately from acceptance", async () => {
    const store = new Store(openDatabase(":memory:"));
    await sendTo(store, 5, "Fall", rejectFirst);
    expect(store.listBlasts()[0]).toMatchObject({ total: 5, delivered: 0, failed: 1, awaiting: 4, audience: "Fall list", campaignName: "Fall" });
    store.recordDelivery("p-user1@example.com", "delivered");
    store.recordDelivery("p-user2@example.com", "bounced", "Permanent: no such user");
    store.recordDelivery("p-user3@example.com", "complained");
    expect(store.listBlasts()[0]).toMatchObject({ delivered: 1, failed: 3, awaiting: 1 });
  });

  it("explains each failure and only offers a retry on send rejections", async () => {
    const store = new Store(openDatabase(":memory:"));
    const id = await sendTo(store, 3, null, rejectFirst);
    store.recordDelivery("p-user1@example.com", "bounced", "Permanent: no such user");
    expect(store.failureDetails(id)).toEqual([
      { email: "user0@example.com", kind: "rejected", reason: "Bad address", retryable: true },
      { email: "user1@example.com", kind: "bounced", reason: "Permanent: no such user", retryable: false },
    ]);
  });

  it("suppresses bounces and complaints, and a late delivered can't erase them", async () => {
    const store = new Store(openDatabase(":memory:"));
    const id = await sendTo(store, 2, null, (_c, emails) => emails.map((e) => ({ ok: true as const, providerId: `p-${e.to}` })));
    store.recordDelivery("p-user0@example.com", "bounced");
    store.recordDelivery("p-user0@example.com", "delivered");
    expect(store.failureDetails(id)).toHaveLength(1);
    expect(store.suppressedAmong(["user0@example.com"]).size).toBe(1);
    expect(store.recordDelivery("unknown", "bounced")).toBe(false);
  });

  it("won't retry an address that has since been suppressed", async () => {
    const store = new Store(openDatabase(":memory:"));
    const id = await sendTo(store, 2, null, rejectFirst);
    store.suppress("user0@example.com", "unsubscribed");
    expect(store.requeueFailed(id, 100)).toBe(0);
  });

  it("filters by campaign, and by no campaign", async () => {
    const store = new Store(openDatabase(":memory:"));
    await sendTo(store, 1, "Fall");
    await sendTo(store, 1, "Winter");
    await sendTo(store, 1, null);
    expect(store.campaignNames()).toEqual(["Fall", "Winter"]);
    expect(store.listBlasts()).toHaveLength(3);
    expect(store.listBlasts({ campaign: "Winter" }).map((b) => b.campaignName)).toEqual(["Winter"]);
    expect(store.listBlasts({ campaign: "__none" }).map((b) => b.campaignName)).toEqual([null]);
  });

  it("applies Resend webhook events and rejects forged ones", async () => {
    const store = new Store(openDatabase(":memory:"));
    const id = await sendTo(store, 1, null, (_c, emails) => emails.map((e) => ({ ok: true as const, providerId: "em_1" })));
    const secret = `whsec_${Buffer.from("secret-secret-secret").toString("base64")}`;
    const payload = JSON.stringify({ type: "email.bounced", created_at: "2026-11-05T00:00:00Z", data: { email_id: "em_1", bounce: { message: "No such user", type: "Permanent", subType: "General" } } });
    const stamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", Buffer.from("secret-secret-secret")).update(`msg_1.${stamp}.${payload}`).digest("base64");
    const headers = new Headers({ "svix-id": "msg_1", "svix-timestamp": stamp, "svix-signature": `v1,${signature}` });
    applyResendEvent(verifyResendWebhook(payload, headers, secret), store);
    expect(store.failureDetails(id)[0]).toMatchObject({ kind: "bounced", reason: "Permanent / General: No such user" });
    headers.set("svix-signature", "v1,forged");
    expect(() => verifyResendWebhook(payload, headers, secret)).toThrow();
  });
});

describe("Template library", () => {
  it("includes the presets, sorted by mode", () => {
    const store = new Store(openDatabase(":memory:"));
    expect(store.listTemplates({ mode: "email" }).map((t) => t.name)).toEqual(expect.arrayContaining(["Clinical Bulletin", "Operational Announcement"]));
    expect(store.listTemplates({ mode: "fax" }).map((t) => t.name)).toEqual(["Operational Announcement (Fax)"]);
  });

  it("saves, loads, and deletes a fax template, and protects presets", () => {
    const store = new Store(openDatabase(":memory:"));
    const id = store.saveTemplate({ name: "Mine", mode: "fax", subject: "Ref", fax: { fromName: "Ops", includeCover: false, cover: emptyCoverSheet() } });
    expect(store.listTemplates({ mode: "fax" }).find((t) => t.id === id)).toMatchObject({ name: "Mine", subject: "Ref", builtIn: false, fax: { fromName: "Ops", includeCover: false } });
    expect(store.deleteTemplate(id)).toBe(true);
    expect(store.deleteTemplate("tpl-clinical-bulletin")).toBe(false);
  });
});

describe("Recipient statuses and suppression", () => {
  it("sorts each recipient into one bucket, showing later unsubscribes", async () => {
    const store = new Store(openDatabase(":memory:"));
    const id = store.createBlast({ subject: "S", senderName: "E", senderEmail: "e@x.org", campaignName: null, sourceLabel: null, compiledHtml: "h", compiledText: "t", recipients: people(4), batchSize: 100 });
    const transport = new ScriptedSender((_c, emails) => emails.map((e, i) => (i === 0 ? { ok: false as const, error: "Rejected" } : { ok: true as const, providerId: `p${i}` })));
    await new DispatchEngine({ store, transport, limiter: new RateLimiter(1), baseUrl: "https://a.b", concurrency: 1, maxAttempts: 2 }).kick();
    store.recordDelivery("p1", "delivered");
    store.recordDelivery("p2", "delivered");
    store.suppress("user2@example.com", "unsubscribed");
    expect(store.recipientStatuses(id).map((r) => r.bucket)).toEqual(["bounced", "delivered", "unsubscribed", "awaiting"]);
    expect(store.recipientStatuses(id, { bucket: "bounced" })[0]).toMatchObject({ address: "user0@example.com", reason: "Rejected", name: "F0 L0" });
    expect(store.listBlasts()[0]).toMatchObject({ unsubscribed: 1, bounced: 0, failed: 1 });
  });

  it("manages the suppression list", () => {
    const store = new Store(openDatabase(":memory:"));
    store.suppress("A@b.co", "manual");
    expect(store.listSuppressions()[0]).toMatchObject({ value: "a@b.co", reason: "manual" });
    expect(store.removeSuppression("a@B.co")).toBe(true);
    expect(store.listSuppressions()).toHaveLength(0);
  });
});

describe("Unified history", () => {
  const fixture = () => {
    const db = openDatabase(":memory:");
    const email = new Store(db);
    const fax = new FaxStore(db);
    const doc = fax.saveDocument({ filename: "a.pdf", pages: 1, data: Buffer.from("x") });
    email.createBlast({ subject: "Mail", senderName: "E", senderEmail: "e@x.org", campaignName: "Fall", sourceLabel: "List", compiledHtml: "h", compiledText: "t", recipients: people(2), batchSize: 100 });
    fax.createBlast({ reference: "Fax", fromName: "O", callerId: "+18005552000", campaignName: "Winter", audience: "L", documentId: doc.id, cover: null, pdfPages: 1, totalPages: 1, recipients: [{ faxNumber: "+12145552000", attention: "A", firstName: "A", facility: "F" }], skipped: [{ raw: "bad", reason: "Wrong number of digits", attention: "", facility: "" }], batchSize: 100 });
    return { email, fax };
  };

  it("merges both modes, and filters by mode and campaign", () => {
    const { email, fax } = fixture();
    expect(listHistory(email, fax).rows.map((r) => r.mode).sort()).toEqual(["email", "fax"]);
    expect(listHistory(email, fax).campaigns).toEqual(["Fall", "Winter"]);
    expect(listHistory(email, fax, { mode: "fax" }).rows[0]).toMatchObject({ subject: "Fax", total: 2, failed: 1, pending: 1 });
    expect(listHistory(email, fax, { campaign: "Fall" }).rows.map((r) => r.subject)).toEqual(["Mail"]);
  });

  it("exports safe CSV, with names unable to run as Excel formulas", () => {
    const csv = recipientsCsv([{ address: "+12145552000", name: "=HYPERLINK(1)", company: 'Acme, "Inc"', bucket: "bounced", reason: "x" }]);
    expect(csv).toContain("+12145552000,'=HYPERLINK(1),\"Acme, \"\"Inc\"\"\",bounced,x");
  });
});

describe("Store", () => {
  it("seeds a template and a list, and suppresses case-insensitively", () => {
    const store = new Store(openDatabase(":memory:"));
    expect(store.listTemplates().length).toBeGreaterThan(0);
    expect(store.listLists()[0].rowCount).toBe(5);
    store.suppress("Ana@Example.com", "unsubscribed");
    expect(store.suppressedAmong(["ana@example.com", "b@example.com"])).toEqual(new Set(["ana@example.com"]));
  });

  it("upgrades a database from before sections, keeping its templates and lists", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "blastline-")), "old.db");
    const old = new Database(file);
    old.exec(`CREATE TABLE templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '',
      html TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO templates VALUES ('mine', 'Mine', 'S', '<p>Old body</p>', 1, 1);`);
    old.close();
    const store = new Store(openDatabase(file));
    const templates = store.listTemplates();
    expect(templates[0].name).toBe("Client Bulletin / Trends Report");
    expect(templates.find((t) => t.id === "mine")).toMatchObject({ document: { body: "<p>Old body</p>" } });
    expect(store.listLists()).toHaveLength(0);
  });

  it("saves edits back to a list", () => {
    const store = new Store(openDatabase(":memory:"));
    store.saveList({ id: "list-sample", name: "Edited", table: { columns: ["Email"], rows: [{ Email: "a@b.co" }] } });
    expect(store.getList("list-sample")).toMatchObject({ name: "Edited", rows: [{ Email: "a@b.co" }] });
  });
});

describe("ResendSender against a stubbed API", () => {
  afterEach(() => vi.unstubAllGlobals());

  const email = (to: string): OutboundEmail => ({ from: "a@b.co", to, subject: "s", html: "h", text: "t" });
  const stub = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("sends permissive batches with an idempotency key and aligns partial failures", async () => {
    const fetchMock = stub(200, { data: [{ id: "one" }, { id: "three" }], errors: [{ index: 1, message: "bad to" }] });
    const results = await new ResendTransport("re_test").sendBatch([email("a@x.co"), email("b@x.co"), email("c@x.co")], { idempotencyKey: "key-1" });
    expect(results).toEqual([
      { ok: true, providerId: "one" },
      { ok: false, error: "bad to" },
      { ok: true, providerId: "three" },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init.headers);
    expect(url).toContain("/emails/batch");
    expect(headers.get("idempotency-key")).toBe("key-1");
    expect(headers.get("x-batch-validation")).toBe("permissive");
  });

  it("turns a 429 into a retry with the server's wait time", async () => {
    stub(429, { name: "rate_limit_exceeded", message: "Too many", statusCode: 429 }, { "retry-after": "3" });
    await expect(new ResendTransport("re_test").sendBatch([email("a@x.co")], { idempotencyKey: "k" }))
      .rejects.toMatchObject({ action: "retry", retryAfterMs: 3000 });
  });

  it("stops on a used-up quota rather than retrying", async () => {
    stub(429, { name: "daily_quota_exceeded", message: "Quota", statusCode: 429 });
    await expect(new ResendTransport("re_test").sendBatch([email("a@x.co")], { idempotencyKey: "k" }))
      .rejects.toMatchObject({ action: "stop" });
  });

  it("explains the free-tier restriction when Resend refuses a recipient", async () => {
    stub(403, { name: "validation_error", statusCode: 403, message: "You can only send testing emails to your own email address (me@x.co). To send emails to other recipients, please verify a domain at resend.com/domains." });
    await expect(new ResendTransport("re_test").sendBatch([email("a@x.co")], { idempotencyKey: "k" }))
      .rejects.toMatchObject({ action: "stop", message: SANDBOX_RECIPIENT_MESSAGE });
  });

  it("treats a batch refused one by one the same way", async () => {
    const message = "You can only send testing emails to your own email address (me@x.co).";
    stub(200, { data: [], errors: [{ index: 0, message }, { index: 1, message }] });
    await expect(new ResendTransport("re_test").sendBatch([email("a@x.co"), email("b@x.co")], { idempotencyKey: "k" }))
      .rejects.toMatchObject({ message: SANDBOX_RECIPIENT_MESSAGE });
  });

  it("delivers the owner's copy when only the others are refused", async () => {
    stub(200, { data: [{ id: "mine" }], errors: [{ index: 1, message: "You can only send testing emails to your own email address." }] });
    expect(await new ResendTransport("re_test").sendBatch([email("me@x.co"), email("b@x.co")], { idempotencyKey: "k" })).toEqual([
      { ok: true, providerId: "mine" },
      { ok: false, error: SANDBOX_RECIPIENT_MESSAGE },
    ]);
  });

  it("reads delivery from Resend's last event", async () => {
    stub(200, { id: "x", last_event: "opened" });
    expect(await new ResendTransport("re_test").getDeliveryStatus("x")).toBe("delivered");
    stub(200, { id: "x", last_event: "bounced" });
    expect(await new ResendTransport("re_test").getDeliveryStatus("x")).toBe("bounced");
    stub(200, { id: "x", last_event: "sent" });
    expect(await new ResendTransport("re_test").getDeliveryStatus("x")).toBeNull();
  });

  it("keeps going past one refused address when sending individually", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const refused = JSON.parse(String(init.body)).to.includes("example.com");
      return new Response(JSON.stringify(refused ? { name: "validation_error", statusCode: 422, message: "Invalid `to` field." } : { id: "mine" }), { status: refused ? 422 : 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const image = [{ contentId: "abc", filename: "abc.png", mime: "image/png", content: "aGk=" }];
    const results = await new ResendTransport("re_test").sendBatch(
      [{ ...email("fake@example.com"), inlineImages: image }, { ...email("me@x.co"), inlineImages: image }],
      { idempotencyKey: "k" },
    );
    expect(results).toEqual([{ ok: false, error: "Invalid `to` field." }, { ok: true, providerId: "mine" }]);
  });

  it("sends embedded images one email at a time, as inline attachments", async () => {
    const fetchMock = stub(200, { id: "one" });
    const results = await new ResendTransport("re_test").sendBatch(
      [{ ...email("a@x.co"), html: '<img src="cid:abc">', inlineImages: [{ contentId: "abc", filename: "abc.png", mime: "image/png", content: "aGk=" }] }],
      { idempotencyKey: "k" },
    );
    expect(results).toEqual([{ ok: true, providerId: "one" }]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).not.toContain("/batch");
    expect(JSON.parse(String(init.body)).attachments[0]).toMatchObject({ content_id: "abc", filename: "abc.png" });
  });

  it("retries on server errors and stops on an unverified domain", async () => {
    stub(500, { name: "internal_server_error", message: "boom", statusCode: 500 });
    await expect(new ResendTransport("re_test").sendBatch([email("a@x.co")], { idempotencyKey: "k" }))
      .rejects.toMatchObject({ action: "retry" });
    stub(403, { name: "invalid_from_address", message: "nope", statusCode: 403 });
    await expect(new ResendTransport("re_test").sendBatch([email("a@x.co")], { idempotencyKey: "k" }))
      .rejects.toMatchObject({ action: "stop" });
  });
});
