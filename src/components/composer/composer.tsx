"use client";

import type { Editor } from "@tiptap/core";
import { Eye, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BlastLine } from "@/components/blast-line";
import type { ScheduleTiming } from "@/components/schedule/schedule-form";
import type { LinkedAudience } from "@/lib/schedule/store";
import { AppHeader } from "@/components/app-header";
import { usePreferences } from "@/components/branding-provider";
import { fixFontFamilies } from "@/lib/email/fonts";
import { TemplateManager, type SavedTemplate } from "@/components/templates/template-manager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  blankDocument, bodyHasContent, documentProblems, documentText, parseDocument, type EmailDocument,
} from "@/lib/email/document";
import { findUnknownMergeTags, tagNeedsValue } from "@/lib/email/merge";
import { RESEND_SANDBOX_ADDRESS, SANDBOX_RECIPIENT_MESSAGE } from "@/lib/transports/messages";
import { buildRecipients, FIELD_LABELS, isFaxColumn, isValidEmail, type FieldKey, type RecipientTable } from "@/lib/recipients";
import { cn, plural } from "@/lib/utils";
import { api, type AppStatus, type Audience, type BlastState } from "./api";
import { CtaBlock, FooterBlock, HeaderBlock, HeroBlock, SectionBar, type BlockId } from "./blocks";
import { PreviewDialog } from "./preview-dialog";
import { CampaignLinkField, useAutoLinkCampaign, type CampaignLink } from "./campaign-link-field";
import { RecipientsPanel } from "./recipients-panel";
import { ProgressPanel, SendPanel } from "./send-panel";
import { SpreadsheetDialog } from "./spreadsheet-dialog";

const EmailEditor = dynamic(() => import("./email-editor").then((m) => m.EmailEditor), {
  ssr: false,
  loading: () => <div className="min-h-[520px]" aria-hidden />,
});

const EMAIL_FIELDS = (Object.keys(FIELD_LABELS) as FieldKey[]).map((key) => ({ key, label: FIELD_LABELS[key], required: key === "email" }));
const BLANK_AUDIENCE: Audience = {
  table: { columns: ["Email", "First Name", "Last Name", "Company"], rows: [] },
  mapping: { email: "Email", firstName: "First Name", lastName: "Last Name", company: "Company" },
  label: "New list",
};

const DRAFT_KEY = "blastline-draft";
const AUDIENCE_KEY = "blastline-audience";
const BLANK_TEMPLATE = "__blank";

interface Draft {
  subject: string;
  senderName: string;
  senderEmail: string;
  campaignName: string;
  /** Set when the send is linked to a Salesforce Campaign for write-back. */
  salesforceCampaignId?: string;
  document: EmailDocument;
}
const emptyDraft = (): Draft => ({ subject: "", senderName: "", senderEmail: "", campaignName: "", salesforceCampaignId: undefined, document: blankDocument() });

function readDraft(): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "{}");
    const document = saved.document
      ? parseDocument(saved.document)
      : { ...blankDocument(), body: typeof saved.html === "string" ? saved.html : "" };
    return { ...emptyDraft(), ...saved, document };
  } catch {
    return emptyDraft();
  }
}

/** Recipients survive a trip to Sent History, but not closing the tab. */
function readAudience(): Audience | null {
  try {
    return JSON.parse(sessionStorage.getItem(AUDIENCE_KEY) ?? "null");
  } catch {
    return null;
  }
}

function writeAudience(audience: Audience | null) {
  try {
    if (audience) sessionStorage.setItem(AUDIENCE_KEY, JSON.stringify(audience));
    else sessionStorage.removeItem(AUDIENCE_KEY);
  } catch {
    // Too large to keep. The list just needs choosing again.
  }
}

function writeDraft(draft: Draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // A full or blocked store only costs the autosave.
  }
}

function Field({ label, htmlFor, children, className }: { label: string; htmlFor: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid min-w-0 grid-cols-[76px_1fr] items-center border-b border-line", className)}>
      <label htmlFor={htmlFor} className="text-sm text-muted">{label}</label>
      {children}
    </div>
  );
}

const bareInput = "h-11 rounded-none border-0 px-2 focus-visible:outline-offset-[-2px]";

export function Composer({ modeSwitch }: { modeSwitch: ReactNode }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [selected, setSelected] = useState<BlockId>("body");
  const [hydrated, setHydrated] = useState(false);
  const [editorSeed, setEditorSeed] = useState("");
  const [noteSeed, setNoteSeed] = useState({ html: "", version: 0 });
  const [toast, setToast] = useState("");
  const [status, setStatus] = useState<AppStatus>({ provider: "mock", sandbox: false, blockers: [], hasPostalAddress: false, accountEmail: "", dispatchMode: "worker", emailsPerSecond: 330 });
  const [audience, setAudience] = useState<Audience | null>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [suppressed, setSuppressed] = useState<Set<string>>(() => new Set());
  const [listsVersion, setListsVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const [sendError, setSendError] = useState("");
  const [starting, setStarting] = useState(false);
  const [blast, setBlast] = useState<BlastState | null>(null);
  const editorRef = useRef<Editor | null>(null);

  const preferences = usePreferences();
  useEffect(() => {
    const saved = readDraft();
    // Settings fill in a blank sender. Anything typed in this draft wins.
    if (!saved.senderName) saved.senderName = preferences.senderName;
    if (!saved.senderEmail) saved.senderEmail = preferences.senderEmail;
    setDraft(saved);
    setEditorSeed(saved.document.body);
    setAudience(readAudience());
    setNoteSeed({ html: saved.document.footer.note, version: 1 });
    setHydrated(true);
    api<AppStatus>("/api/status").then((next) => {
      setStatus(next);
      // With no verified domain, the sandbox is the only sender that can work.
      if (next.sandbox) setDraft((current) => (current.senderEmail ? current : { ...current, senderEmail: RESEND_SANDBOX_ADDRESS }));
    }).catch(() => {});
    // Runs once, with the settings the page loaded with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (hydrated) writeDraft(draft);
  }, [draft, hydrated]);

  useEffect(() => {
    if (hydrated) writeAudience(audience);
  }, [audience, hydrated]);

  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const updateDocument = useCallback((patch: Partial<EmailDocument>) => {
    setDraft((current) => ({ ...current, document: { ...current.document, ...patch } }));
  }, []);
  // Checked whenever the list changes, so new unsubscribes are caught before sending.
  useEffect(() => {
    if (!audience) return;
    api<{ entries: Array<{ value: string }> }>("/api/suppressions")
      .then((data) => setSuppressed(new Set(data.entries.map((entry) => entry.value))))
      .catch(() => {});
  }, [audience]);

  const onNote = useCallback((note: string) => {
    setDraft((current) => ({
      ...current,
      document: { ...current.document, footer: { ...current.document.footer, note } },
    }));
  }, []);
  const setCampaignLink = useCallback((link: CampaignLink) => {
    setDraft((current) => ({ ...current, campaignName: link.campaignName, salesforceCampaignId: link.salesforceCampaignId }));
  }, []);
  useAutoLinkCampaign({
    source: audience?.source,
    label: audience?.label,
    current: { campaignName: draft.campaignName, salesforceCampaignId: draft.salesforceCampaignId },
    ready: hydrated && !blast,
    apply: setCampaignLink,
  });
  const previousSender = useRef("");
  const usingSandbox = draft.senderEmail === RESEND_SANDBOX_ADDRESS;
  const toggleSandbox = () => {
    if (usingSandbox) update({ senderEmail: previousSender.current });
    else {
      previousSender.current = draft.senderEmail;
      update({ senderEmail: RESEND_SANDBOX_ADDRESS });
    }
  };
  const onHtml = useCallback((body: string) => updateDocument({ body }), [updateDocument]);
  const onEditorReady = useCallback((editor: Editor) => { editorRef.current = editor; }, []);

  const report = useMemo(
    () => (audience ? buildRecipients(audience.table, audience.mapping, suppressed) : null),
    [audience, suppressed],
  );
  const count = report?.recipients.length ?? 0;

  const hasBody = bodyHasContent(draft.document) || Boolean(draft.document.hero.enabled && draft.document.hero.imageSrc);
  const blockers = useMemo(() => {
    const items: string[] = [...status.blockers];
    if (!draft.subject.trim()) items.push("Add a subject line.");
    if (!draft.senderName.trim()) items.push("Add a sender name.");
    if (!isValidEmail(draft.senderEmail)) items.push("Add a sender email address.");
    items.push(...documentProblems(draft.document));
    if (status.provider !== "mock" && !status.sandbox && !status.hasPostalAddress && !draft.document.footer.address.trim()) {
      items.push("Add a mailing address to the footer.");
    }
    if (status.sandbox && draft.senderEmail !== RESEND_SANDBOX_ADDRESS) {
      items.push("Turn on Resend Sandbox next to From email. Other senders need a verified domain.");
    }
    if (!audience) items.push("Choose recipients.");
    else if (!audience.mapping.email) items.push("Choose which column holds the email address.");
    const unknown = findUnknownMergeTags(`${draft.subject} ${documentText(draft.document)}`);
    if (unknown.length) items.push(`Fix ${unknown.map((t) => `{{${t}}}`).join(", ")}. That tag doesn't exist.`);
    return items;
  }, [draft, audience, status]);

  const warnings = useMemo(() => {
    if (!report) return [];
    const source = `${draft.subject} ${documentText(draft.document)}`;
    const checks: Array<[string, string, number]> = [
      ["FirstName", "first name", report.missingFirstName],
      ["LastName", "last name", report.missingLastName],
      ["Company", "company", report.missingCompany],
    ];
    return checks
      .filter(([tag, , missing]) => missing > 0 && tagNeedsValue(source, tag))
      .map(([tag, label, missing]) => `${plural(missing, "person", "people")} ha${missing === 1 ? "s" : "ve"} no ${label}, so {{${tag}}} will be blank. Use {{${tag}|fallback}} to fill the gap.`);
  }, [report, draft.subject, draft.document]);

  const sendActive = blast?.status === "queued" || blast?.status === "sending";

  // Live progress. The server sends updates until the send finishes or pauses.
  useEffect(() => {
    if (!blast || !sendActive) return;
    const source = new EventSource(`/api/blasts/${blast.id}/stream`);
    source.onmessage = (event) => setBlast(JSON.parse(event.data));
    return () => source.close();
  }, [blast?.id, sendActive]);

  // On serverless hosts the page drives the send, one short request at a time.
  useEffect(() => {
    if (!sendActive || status.dispatchMode !== "chunked") return;
    let stopped = false;
    void (async () => {
      while (!stopped) {
        const { more } = await api<{ more: boolean }>("/api/dispatch/tick", {});
        if (!more) break;
      }
    })().catch(() => {});
    return () => { stopped = true; };
  }, [sendActive, status.dispatchMode]);

  useEffect(() => {
    if (blast?.error === SANDBOX_RECIPIENT_MESSAGE || blast?.failures.some((f) => f.error === SANDBOX_RECIPIENT_MESSAGE)) {
      setToast(SANDBOX_RECIPIENT_MESSAGE);
    }
  }, [blast?.error, blast?.failures]);

  const clearTemplate = () => {
    editorRef.current?.commands.clearContent();
    updateDocument({ ...blankDocument(), body: "" });
    setNoteSeed((seed) => ({ html: "", version: seed.version + 1 }));
  };

  const applyTemplate = (template: SavedTemplate) => {
    const { document } = template;
    if (!document) return;
    editorRef.current?.commands.setContent(fixFontFamilies(document.body));
    setNoteSeed((seed) => ({ html: fixFontFamilies(document.footer.note), version: seed.version + 1 }));
    setDraft((current) => ({ ...current, document, subject: current.subject || template.subject }));
    setSelected("body");
  };

  const saveList = async (table: RecipientTable, name: string) => {
    if (!audience) return;
    const { id } = await api<{ id: string }>("/api/lists", { id: audience.listId, name, table });
    setAudience({ ...audience, table, listId: id, listName: name, label: name });
    setListsVersion((v) => v + 1);
  };

  const blastPayload = (current: NonNullable<typeof audience>) => ({
    subject: draft.subject,
    senderName: draft.senderName,
    senderEmail: draft.senderEmail,
    campaignName: draft.campaignName,
    salesforceCampaignId: draft.salesforceCampaignId,
    sourceLabel: current.label,
    document: draft.document,
    table: current.table,
    mapping: current.mapping,
  });

  const schedule = (timing: ScheduleTiming, link: LinkedAudience) => {
    if (!audience) throw new Error("Choose recipients first.");
    return api<{ sends: number }>("/api/schedules", { ...timing, audience: link, job: { mode: "email", payload: blastPayload(audience) } });
  };

  const send = async () => {
    if (!audience) return;
    setStarting(true);
    setSendError("");
    try {
      const { id } = await api<{ id: string }>("/api/blasts", blastPayload(audience));
      setBlast(await api<BlastState>(`/api/blasts/${id}`));
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "The send did not start.");
    } finally {
      setStarting(false);
    }
  };

  const blastAction = async (action: "cancel" | "resume" | "retry-failed") => {
    if (!blast) return;
    await api(`/api/blasts/${blast.id}`, { action });
    setBlast(await api<BlastState>(`/api/blasts/${blast.id}`));
  };

  const startNew = () => {
    setBlast(null);
    setAudience(null);
    editorRef.current?.commands.clearContent();
    update({ subject: "", campaignName: "", salesforceCampaignId: undefined, document: blankDocument() });
    setNoteSeed((seed) => ({ html: "", version: seed.version + 1 }));
  };

  const steps = [
    { label: "Subject & sender", done: Boolean(draft.subject.trim() && draft.senderName.trim() && isValidEmail(draft.senderEmail)), next: "Next: subject and sender" },
    { label: "Message", done: hasBody, next: "Next: write the email" },
    { label: "Recipients", done: count > 0, next: "Next: choose recipients" },
  ];
  const stepsDone = steps.filter((step) => step.done).length;
  const handled = blast ? blast.sent + blast.failed : 0;
  const lineProgress = blast ? (blast.total ? handled / blast.total : 0) : stepsDone / steps.length;
  const lineCaption = blast
    ? `${sendActive ? "Sending" : blast.status === "completed" ? "Sent" : "Stopped at"} ${handled.toLocaleString("en-US")} of ${blast.total.toLocaleString("en-US")}`
    : steps.find((step) => !step.done)?.next ?? "Ready to send";

  const firstRecipient = report?.recipients[0];
  const sample = firstRecipient ?? { firstName: "Ana", lastName: "Reyes", company: "Northgate Clinic" };
  const locked = Boolean(blast);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 bg-surface">
        <AppHeader actions={<Button aria-label="Preview and test" onClick={() => setPreviewOpen(true)} disabled={!hasBody}><Eye /> <span className="hidden sm:inline">Preview and test</span></Button>}>
          {modeSwitch}
          {status.provider === "mock" && (
            <span className="hidden text-[13px] text-muted xl:inline">Mock sending. Nothing leaves this computer.</span>
          )}
          {status.sandbox && (
            <span className="hidden text-[13px] text-muted xl:inline">Resend sandbox. Email only reaches your Resend account address.</span>
          )}
        </AppHeader>
        <BlastLine progress={lineProgress} caption={lineCaption} sending={Boolean(blast)} steps={steps} />
      </header>

      <main className="mx-auto grid max-w-[1280px] items-start px-4 pb-8 pt-2 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 lg:pr-8">
          <div className="pb-2 pt-4">
            <h1 className="text-xl font-semibold">Compose email</h1>
            <p className="text-sm text-muted">Write it, personalize it, and pick who gets it.</p>
          </div>
          <Field label="Subject" htmlFor="subject">
            <Input id="subject" className={`${bareInput} text-base font-medium`} placeholder="What's this email about?" value={draft.subject} disabled={locked} onChange={(e) => update({ subject: e.target.value })} />
          </Field>
          <div className="grid md:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] md:gap-x-6">
            <Field label="From" htmlFor="sender-name">
              <div className="flex min-w-0 items-center">
                <Input id="sender-name" aria-label="From name" className={`${bareInput} w-[38%] shrink-0`} placeholder="Your name or team" autoComplete="off" value={draft.senderName} disabled={locked} onChange={(e) => update({ senderName: e.target.value })} />
                <span aria-hidden className="h-5 border-l border-line" />
                <Input id="sender-email" aria-label="From email" type="email" className={bareInput} placeholder="you@company.com" autoComplete="off" value={draft.senderEmail} disabled={locked || usingSandbox} onChange={(e) => update({ senderEmail: e.target.value })} />
                {status.provider === "resend" && (
                  <Button size="sm" variant={usingSandbox ? "primary" : "ghost"} aria-pressed={usingSandbox} title="Resend Sandbox" disabled={locked} onClick={toggleSandbox}>Sandbox</Button>
                )}
              </div>
            </Field>
            <Field label="Campaign" htmlFor="campaign">
              <CampaignLinkField id="campaign" value={{ campaignName: draft.campaignName, salesforceCampaignId: draft.salesforceCampaignId }} disabled={locked} onChange={setCampaignLink} />
            </Field>
          </div>
          {notice && (
            <div role="status" className="mt-2 flex items-center justify-between gap-3 rounded-md bg-brand-soft px-3 py-2 text-sm">
              {notice}
              <button type="button" className="underline" onClick={() => setNotice("")}>Dismiss</button>
            </div>
          )}
          {locked && (
            <p role="status" className="mt-2 rounded-md bg-brand-soft px-3 py-2 text-sm">
              This email is locked because it was sent. Use {blast?.status === "completed" || blast?.status === "canceled" ? "New email" : "the panel on the right"} to continue.
            </p>
          )}
          <SectionBar document={draft.document} update={updateDocument} onEnable={setSelected}>
            <TemplateManager
              mode="email"
              disabled={locked}
              onLoad={applyTemplate}
              onBlank={clearTemplate}
              currentContent={() => ({ subject: draft.subject, document: draft.document })}
            />
          </SectionBar>
          {/* The one container that earns its place: the email itself, sitting on a desk. */}
          <div className="rounded-lg bg-canvas p-2 sm:p-5">
            <fieldset disabled={locked} className="email-page mx-auto min-w-0 max-w-[680px] bg-surface shadow-[0_0_0_1px_var(--color-line)]">
              <HeaderBlock document={draft.document} update={updateDocument} selected={selected === "header"} onSelect={() => setSelected("header")} />
              <HeroBlock document={draft.document} update={updateDocument} selected={selected === "hero"} onSelect={() => setSelected("hero")} />
              <div onFocusCapture={() => setSelected("body")} onMouseDownCapture={() => setSelected("body")}>
                {hydrated && <EmailEditor editable={!locked} initialHtml={editorSeed} onChange={onHtml} onReady={onEditorReady} onNotice={setNotice} />}
              </div>
              <CtaBlock document={draft.document} update={updateDocument} selected={selected === "cta"} onSelect={() => setSelected("cta")} />
              <FooterBlock document={draft.document} update={updateDocument} selected={selected === "footer"} onSelect={() => setSelected("footer")} postalAddressSet={status.hasPostalAddress}
                noteEditor={hydrated && (
                  <EmailEditor
                    key={noteSeed.version}
                    compact
                    editable={!locked}
                    label="Closing note"
                    placeholder="Add a closing note, like how to reach you. Optional."
                    showToolbar={selected === "footer"}
                    initialHtml={noteSeed.html}
                    onChange={onNote}
                    onNotice={setNotice}
                  />
                )}
              />
            </fieldset>
          </div>
        </div>

        <aside className="mt-6 border-t border-line pt-5 lg:sticky lg:top-[100px] lg:mt-0 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-3">
          {blast ? (
            <ProgressPanel blast={blast} onAction={blastAction} onNewEmail={startNew} />
          ) : (
            <>
              <RecipientsPanel
                audience={audience}
                summary={report && {
                  count: report.recipients.length,
                  suppressed: report.suppressed,
                  skipped: [
                    report.invalid && plural(report.invalid, "invalid address", "invalid addresses"),
                    report.duplicates && plural(report.duplicates, "duplicate"),
                    report.blankEmail && `${plural(report.blankEmail, "row")} with no address`,
                  ].filter(Boolean) as string[],
                }}
                fields={EMAIL_FIELDS}
                hideColumn={isFaxColumn}
                channel="email"
                blank={BLANK_AUDIENCE}
                setAudience={(next) => {
                  setAudience(next);
                  if (next && next.table.rows.length === 0) setGridOpen(true);
                }}
                onEdit={() => setGridOpen(true)}
                listsVersion={listsVersion}
              />
              <SendPanel
                blockers={blockers}
                warnings={warnings}
                count={count}
                subject={draft.subject}
                from={`${draft.senderName} <${draft.senderEmail}>`}
                campaign={draft.campaignName}
                emailsPerSecond={status.emailsPerSecond}
                isReal={status.provider !== "mock"}
                sending={starting}
                error={sendError}
                onSend={send}
                audienceLabel={audience?.label ?? ""}
                source={audience?.source ?? (audience?.listId ? { kind: "list", sourceId: audience.listId } : undefined)}
                onSchedule={schedule}
              />
            </>
          )}
        </aside>
      </main>

      {audience && (
        <SpreadsheetDialog
          open={gridOpen}
          onOpenChange={setGridOpen}
          table={audience.table}
          keyColumn={audience.mapping.email}
          hideColumn={isFaxColumn}
          listName={audience.listName}
          canUpdateList={Boolean(audience.listId)}
          onApply={(table) => setAudience({ ...audience, table })}
          onSave={saveList}
        />
      )}
      <PreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        subject={draft.subject}
        document={draft.document}
        senderName={draft.senderName}
        senderEmail={draft.senderEmail}
        sample={sample}
        sandbox={status.sandbox}
        senderBlocked={status.sandbox && !usingSandbox}
        defaultTestTo={usingSandbox ? status.accountEmail : draft.senderEmail}
        onSendError={(message) => { if (message === SANDBOX_RECIPIENT_MESSAGE) setToast(message); }}
      />
      {toast && (
        <div role="alert" className="fixed bottom-4 left-1/2 z-[70] flex w-[calc(100vw-24px)] max-w-lg -translate-x-1/2 items-start gap-3 rounded-lg bg-ink px-4 py-3 text-sm text-surface shadow-[0_12px_32px_rgb(22_24_29/0.3)]">
          <p className="flex-1">{toast}</p>
          <button type="button" aria-label="Dismiss" onClick={() => setToast("")}><X className="size-4" /></button>
        </div>
      )}
    </div>
  );
}
