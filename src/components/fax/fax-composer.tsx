"use client";

import { ChevronDown, FileText, Printer, Send, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { BlastLine } from "@/components/blast-line";
import { api, decodeCsv, type Audience } from "@/components/composer/api";
import { RecipientsPanel } from "@/components/composer/recipients-panel";
import { CountdownButton } from "@/components/composer/countdown-button";
import { DispatchChoice } from "@/components/schedule/dispatch-choice";
import type { ScheduleTiming } from "@/components/schedule/schedule-form";
import { AppHeader } from "@/components/app-header";
import { usePreferences } from "@/components/branding-provider";
import { TemplateManager, type SavedTemplate } from "@/components/templates/template-manager";
import { SpreadsheetDialog, type KeyCheck } from "@/components/composer/spreadsheet-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { applyFaxTags, emptyCoverSheet, totalFaxPages, unknownFaxTags, type CoverSheet } from "@/lib/fax/document";
import { autoMapFaxFields, buildFaxRecipients, FAX_FIELDS, formatFaxNumber, normalizeFaxNumber, withFaxColumn, type FaxMapping } from "@/lib/fax/numbers";
import type { FaxFailure, FaxProgress } from "@/lib/fax/store";
import { isEmailColumn, type RecipientTable } from "@/lib/recipients";
import type { LinkedAudience } from "@/lib/schedule/store";
import { cn, formatCount, plural } from "@/lib/utils";
import { CampaignLinkField, useAutoLinkCampaign, type CampaignLink } from "@/components/composer/campaign-link-field";
import { renderPdfThumbnail } from "./pdf-thumbnail";

interface FaxStatus {
  provider: string;
  setupProblem: string | null;
  defaultCallerId: string;
  faxesPerSecond: number;
  dispatchMode: "worker" | "chunked";
}

interface FaxDocument {
  id: string;
  filename: string;
  size: number;
  pages: number;
}

interface FaxDraft {
  callerId: string;
  fromName: string;
  reference: string;
  campaign: string;
  /** Set when the send is linked to a Salesforce Campaign for write-back. */
  salesforceCampaignId?: string;
  includeCover: boolean;
  cover: CoverSheet;
  document: FaxDocument | null;
}

type FaxState = FaxProgress & { failures: FaxFailure[] };

const DRAFT_KEY = "blastline-fax-draft";
const AUDIENCE_KEY = "blastline-fax-audience";

const emptyDraft = (): FaxDraft => ({ callerId: "", fromName: "", reference: "", campaign: "", includeCover: true, cover: emptyCoverSheet(), document: null });

const BLANK_AUDIENCE: Audience<FaxMapping> = {
  table: { columns: ["Fax Number", "Attention", "First Name", "Facility"], rows: [] },
  mapping: { fax: "Fax Number", attention: "Attention", firstName: "First Name", facility: "Facility" },
  label: "New fax list",
};

const checkFax = (raw: string): KeyCheck => {
  const number = normalizeFaxNumber(raw);
  return number.ok ? { key: number.e164 } : { problem: number.reason };
};

/** Fax lists can share rows with email lists, but the address has no place here. */

const readStored = <T,>(storage: () => Storage, key: string, fallback: T): T => {
  try {
    return { ...fallback, ...JSON.parse(storage().getItem(key) ?? "null") };
  } catch {
    return fallback;
  }
};

const writeStored = (storage: () => Storage, key: string, value: unknown) => {
  try {
    if (value) storage().setItem(key, JSON.stringify(value));
    else storage().removeItem(key);
  } catch {
    // Storage is a convenience here. The work on screen is unaffected.
  }
};

const formatBytes = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[110px_1fr] items-center border-b border-line">
      <label htmlFor={htmlFor} className="text-sm text-muted">{label}</label>
      {children}
    </div>
  );
}

const bareInput = "h-11 rounded-none border-0 px-2 focus-visible:outline-offset-[-2px]";

function PdfBlock({ document, onChange, disabled }: {
  document: FaxDocument | null;
  onChange: (document: FaxDocument | null) => void;
  disabled: boolean;
}) {
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [thumbnail, setThumbnail] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setThumbnail("");
    if (!document) return;
    let stale = false;
    void fetch(`/api/fax/documents/${document.id}`)
      .then((response) => {
        if (!response.ok) throw new Error("gone");
        return response.arrayBuffer();
      })
      .then((data) => renderPdfThumbnail(data))
      .then((image) => { if (!stale) setThumbnail(image); })
      .catch(() => {}); // The card still works, with an icon in place of the page.
    return () => { stale = true; };
  }, [document?.id]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      setError("That isn't a PDF. In Word, use Save As and choose PDF.");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const response = await fetch("/api/fax/documents", {
        method: "POST",
        headers: { "Content-Type": "application/pdf", "x-filename": encodeURIComponent(file.name) },
        body: file,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The PDF did not upload.");
      onChange(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The PDF did not upload.");
    } finally {
      setUploading(false);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    void upload(event.dataTransfer.files[0]);
  };

  return (
    <section aria-label="PDF document" className="border-b border-line py-4">
      <h2 className="mb-2 text-[15px] font-semibold">Document</h2>
      {document ? (
        <div className="flex items-center gap-4">
          <div className="grid h-[150px] w-[116px] shrink-0 place-items-center overflow-hidden border border-line bg-canvas">
            {thumbnail
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={thumbnail} alt="First page of the PDF" className="max-h-full max-w-full" />
              : <FileText className="size-7 text-muted" />}
          </div>
          <div className="min-w-0">
            <p className="truncate font-medium" title={document.filename}>{document.filename}</p>
            <p className="text-sm text-muted">{formatBytes(document.size)}, {plural(document.pages, "page")}</p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" disabled={disabled} onClick={() => input.current?.click()}>Replace</Button>
              <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(null)}>Remove</Button>
            </div>
          </div>
        </div>
      ) : (
        <div
          onDragOver={(event) => { event.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          className={cn("flex flex-col items-center rounded-md border-2 border-dashed border-line px-4 py-9 text-center", over && "border-brand bg-brand-soft")}
        >
          <Upload className="mb-2 size-5 text-muted" />
          <p className="text-sm font-medium">{uploading ? "Uploading" : "Drop a PDF here"}</p>
          <button type="button" disabled={uploading} onClick={() => input.current?.click()} className="mt-0.5 text-sm text-link underline">or choose a file</button>
        </div>
      )}
      <input ref={input} type="file" hidden aria-label="PDF file" accept="application/pdf,.pdf" onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </section>
  );
}

const displayFax = (value: string) => {
  const number = normalizeFaxNumber(value);
  return number.ok ? formatFaxNumber(number.e164) : value;
};

function CoverBlock({ draft, set, totalPages, sample, disabled }: {
  draft: FaxDraft;
  set: (patch: Partial<CoverSheet>) => void;
  totalPages: number;
  sample: { attention: string; firstName: string; facility: string; faxNumber?: string };
  disabled: boolean;
}) {
  const { cover } = draft;
  const field = (key: keyof CoverSheet, label: string, placeholder: string) => (
    <label className="grid gap-1 text-sm text-muted">
      {label}
      <Input value={cover[key]} placeholder={placeholder} disabled={disabled} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]">
      <div className="grid content-start gap-3">
        {field("attention", "Attention line", "{{Attention}}")}
        <p className="-mt-2 text-[13px] text-muted">Tags you can use: {"{{Attention}}"}, {"{{FirstName}}"}, {"{{Facility}}"}</p>
        <label className="grid gap-1 text-sm text-muted">
          <span className="flex items-center justify-between gap-2">
            Urgent notes / memo
            <CountdownButton onInsert={(tag) => set({ memo: cover.memo ? `${cover.memo.trimEnd()} ${tag}` : tag })} />
          </span>
          <textarea
            rows={3}
            value={cover.memo}
            disabled={disabled}
            onChange={(e) => set({ memo: e.target.value })}
            className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-sm text-muted">
          Opt-out notice
          <textarea
            rows={2}
            value={cover.optOutNotice}
            disabled={disabled}
            placeholder="Required on fax advertisements. Printed at the bottom of the cover."
            onChange={(e) => set({ optOutNotice: e.target.value })}
            className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
          />
        </label>
        {/* Opened automatically when something is already filled in, so nothing set is ever hidden. */}
        <details className="group" open={Boolean(cover.department || cover.callbackPhone) || undefined}>
          <summary className="flex cursor-pointer list-none items-center gap-1 text-sm text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
            More cover options
            {(cover.department || cover.callbackPhone) && <span className="text-[13px]">(in use)</span>}
          </summary>
          <div className="mt-3 grid gap-3">
            {field("department", "Sender department", "Client Services")}
            {field("callbackPhone", "Callback phone", "(800) 555-2000")}
          </div>
        </details>
      </div>
      <div aria-label="Cover sheet preview" className="flex aspect-[8.5/11] flex-col self-start border border-line bg-white p-4 text-[11px] leading-snug text-black" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
        <p className="border-b-2 border-black pb-1 text-[22px] font-bold leading-none">FAX</p>
        <dl className="mt-2 grid grid-cols-[56px_1fr] gap-x-2 gap-y-0.5">
          {[
            ["To", applyFaxTags(cover.attention, sample)],
            ["Facility", sample.facility],
            ["Fax", sample.faxNumber ? displayFax(sample.faxNumber) : ""],
            ["From", [draft.fromName, cover.department].filter(Boolean).join(", ")],
            ["Fax from", displayFax(draft.callerId)],
            ["Callback", cover.callbackPhone],
            ["Ref", draft.reference],
            ["Pages", String(totalPages)],
          ].filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-bold">{label}:</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
        {cover.memo && <p className="mt-2 whitespace-pre-wrap">{applyFaxTags(cover.memo, sample)}</p>}
        {cover.optOutNotice && <p className="mt-auto text-[9px]">{cover.optOutNotice}</p>}
      </div>
    </div>
  );
}

function ProgressPanel({ fax, onAction, onNew }: {
  fax: FaxState;
  onAction: (action: "cancel" | "resume" | "retry-failed") => void;
  onNew: () => void;
}) {
  const active = fax.status === "queued" || fax.status === "sending";
  const handled = fax.enqueued + fax.failed + fax.invalid + fax.canceled;
  const percent = fax.total ? Math.round((handled / fax.total) * 100) : 0;
  const counters: Array<[string, number]> = [
    ["Queued", fax.queued],
    ["In-Flight", fax.inFlight],
    ["Failed validations", fax.invalid],
  ];
  return (
    <section aria-label="Fax progress" aria-live="polite" className="p-4">
      <h2 className="text-[15px] font-semibold">
        {active && "Sending faxes"}
        {fax.status === "completed" && "Queue finished"}
        {fax.status === "paused" && "Paused"}
        {fax.status === "canceled" && "Canceled"}
      </h2>
      <p className="mt-1 text-lg font-semibold">Enqueued {formatCount(fax.enqueued)} of {formatCount(fax.total)}</p>
      <div role="progressbar" aria-label="Faxes handled" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 overflow-hidden rounded-full bg-line">
        <div className="line-fill h-full bg-brand" style={{ width: `${percent}%` }} />
      </div>
      <dl className="mt-3 grid gap-1 text-sm">
        {counters.map(([label, value]) => (
          <div key={label} className="flex justify-between">
            <dt className="text-muted">{label}</dt>
            <dd className={cn(label === "Failed validations" && value > 0 && "text-danger")}>{formatCount(value)}</dd>
          </div>
        ))}
        {fax.failed > 0 && (
          <div className="flex justify-between"><dt className="text-muted">Refused by provider</dt><dd className="text-danger">{formatCount(fax.failed)}</dd></div>
        )}
        <div className="flex justify-between"><dt className="text-muted">Pages sent</dt><dd>{formatCount(fax.enqueued * fax.pagesEach)}</dd></div>
      </dl>
      {fax.error && <p role="alert" className="mt-2 text-sm text-danger">{fax.error}</p>}
      {fax.failures.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted">See {plural(fax.failures.length, "skipped or failed number")}</summary>
          <ul className="mt-1 grid max-h-40 gap-1 overflow-auto">
            {fax.failures.map((f, index) => <li key={index} className="truncate" title={f.reason}>{f.faxNumber || "Blank"}: {f.reason}</li>)}
          </ul>
        </details>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {active && <Button onClick={() => onAction("cancel")}>Stop sending</Button>}
        {fax.status === "paused" && <Button variant="primary" onClick={() => onAction("resume")}>Resume</Button>}
        {fax.status === "paused" && <Button onClick={() => onAction("cancel")}>Cancel the rest</Button>}
        {fax.status === "completed" && fax.failed > 0 && <Button variant="primary" onClick={() => onAction("retry-failed")}>Retry {formatCount(fax.failed)} refused</Button>}
        {(fax.status === "completed" || fax.status === "canceled") && <Button onClick={onNew}>New fax</Button>}
      </div>
    </section>
  );
}

export function FaxComposer({ modeSwitch, active }: { modeSwitch: ReactNode; active: boolean }) {
  const [draft, setDraft] = useState<FaxDraft>(emptyDraft);
  const [hydrated, setHydrated] = useState(false);
  const [status, setStatus] = useState<FaxStatus | null>(null);
  const [audience, setAudience] = useState<Audience<FaxMapping> | null>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [listsVersion, setListsVersion] = useState(0);
  const [starting, setStarting] = useState(false);
  const [sendError, setSendError] = useState("");
  const [fax, setFax] = useState<FaxState | null>(null);

  const preferences = usePreferences();
  useEffect(() => {
    const saved = readStored(() => localStorage, DRAFT_KEY, emptyDraft());
    setDraft({
      ...saved,
      fromName: saved.fromName || preferences.faxFromName,
      callerId: saved.callerId || preferences.callerId,
      cover: { ...emptyCoverSheet(), ...saved.cover },
    });
    try {
      const stored = JSON.parse(sessionStorage.getItem(AUDIENCE_KEY) ?? "null");
      setAudience(stored ? withFaxColumn(stored) : null);
    } catch {
      // The list just needs choosing again.
    }
    setHydrated(true);
    api<FaxStatus>("/api/fax/status").then((next) => {
      setStatus(next);
      setDraft((current) => (current.callerId || !next.defaultCallerId ? current : { ...current, callerId: next.defaultCallerId }));
    }).catch(() => {});
  }, []);

  useEffect(() => { if (hydrated) writeStored(() => localStorage, DRAFT_KEY, draft); }, [draft, hydrated]);
  useEffect(() => { if (hydrated) writeStored(() => sessionStorage, AUDIENCE_KEY, audience); }, [audience, hydrated]);

  const update = (patch: Partial<FaxDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const setCampaignLink = useCallback((link: CampaignLink) => {
    setDraft((current) => ({ ...current, campaign: link.campaignName, salesforceCampaignId: link.salesforceCampaignId }));
  }, []);
  useAutoLinkCampaign({
    source: audience?.source,
    label: audience?.label,
    current: { campaignName: draft.campaign, salesforceCampaignId: draft.salesforceCampaignId },
    ready: hydrated && !fax,
    apply: setCampaignLink,
  });
  const setCover = (patch: Partial<CoverSheet>) => setDraft((current) => ({ ...current, cover: { ...current.cover, ...patch } }));

  const [suppressed, setSuppressed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!audience) return;
    api<{ entries: Array<{ value: string }> }>("/api/fax/suppressions")
      .then((data) => setSuppressed(new Set(data.entries.map((entry) => entry.value))))
      .catch(() => {});
  }, [audience]);
  const report = useMemo(() => (audience ? buildFaxRecipients(audience.table, audience.mapping, suppressed) : null), [audience, suppressed]);
  const count = report?.recipients.length ?? 0;
  const totalPages = totalFaxPages(draft.document?.pages ?? 0, draft.includeCover);

  const blockers = useMemo(() => {
    const items: string[] = [];
    if (status?.setupProblem) items.push(status.setupProblem);
    if (!normalizeFaxNumber(draft.callerId).ok) items.push("Add a valid Caller ID / Sender Fax number.");
    if (!draft.fromName.trim()) items.push("Add a From Name.");
    if (!draft.reference.trim()) items.push("Add a Fax Reference.");
    if (!draft.document) items.push("Add a PDF.");
    if (!audience) items.push("Choose recipients.");
    else if (!audience.mapping.fax) items.push("Choose which column holds the fax number.");
    else if (count === 0) items.push("Add fax numbers in Edit recipients.");
    if (draft.includeCover) {
      const unknown = unknownFaxTags(`${draft.cover.attention} ${draft.cover.memo}`);
      if (unknown.length) items.push(`Fix {{${unknown[0]}}}. That tag doesn't exist.`);
    }
    return items;
  }, [draft, audience, status, count]);

  const sendActive = fax?.status === "queued" || fax?.status === "sending";

  useEffect(() => {
    if (!fax || !sendActive) return;
    const source = new EventSource(`/api/fax/blasts/${fax.id}/stream`);
    source.onmessage = (event) => setFax(JSON.parse(event.data));
    return () => source.close();
  }, [fax?.id, sendActive]);

  useEffect(() => {
    if (!sendActive || status?.dispatchMode !== "chunked") return;
    let stopped = false;
    void (async () => {
      while (!stopped) {
        const { more } = await api<{ more: boolean }>("/api/dispatch/tick", {});
        if (!more) break;
      }
    })().catch(() => {});
    return () => { stopped = true; };
  }, [sendActive, status?.dispatchMode]);

  const faxPayload = (current: NonNullable<typeof audience>, documentId: string) => ({
    callerId: draft.callerId,
    fromName: draft.fromName,
    reference: draft.reference,
    campaignName: draft.campaign,
    salesforceCampaignId: draft.salesforceCampaignId,
    sourceLabel: current.label,
    documentId,
    includeCover: draft.includeCover,
    cover: draft.cover,
    table: current.table,
    mapping: current.mapping,
  });

  const schedule = (timing: ScheduleTiming, link: LinkedAudience) => {
    if (!audience || !draft.document) throw new Error("Add a PDF and recipients first.");
    return api<{ sends: number }>("/api/schedules", { ...timing, audience: link, job: { mode: "fax", payload: faxPayload(audience, draft.document.id) } });
  };

  const send = async () => {
    if (!audience || !draft.document) return;
    setConfirming(false);
    setStarting(true);
    setSendError("");
    try {
      const { id } = await api<{ id: string }>("/api/fax/blasts", faxPayload(audience, draft.document.id));
      setFax({ ...(await api<FaxState>(`/api/fax/blasts/${id}`)), failures: [] });
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "The send did not start.");
    } finally {
      setStarting(false);
    }
  };

  const act = useCallback(async (action: "cancel" | "resume" | "retry-failed") => {
    if (!fax) return;
    await api(`/api/fax/blasts/${fax.id}`, { action });
    setFax(await api<FaxState>(`/api/fax/blasts/${fax.id}`));
  }, [fax]);

  const applyTemplate = (template: SavedTemplate) => {
    const content = template.fax;
    if (!content) return;
    setDraft((current) => ({
      ...current,
      fromName: content.fromName || current.fromName,
      reference: current.reference || template.subject,
      includeCover: content.includeCover,
      cover: { ...emptyCoverSheet(), ...content.cover },
    }));
  };

  const startNew = () => {
    setFax(null);
    setAudience(null);
    update({ reference: "", campaign: "", salesforceCampaignId: undefined, document: null, cover: emptyCoverSheet() });
  };

  const saveList = async (table: RecipientTable, name: string) => {
    if (!audience) return;
    const { id } = await api<{ id: string }>("/api/lists", { id: audience.listId, name, table });
    setAudience({ ...audience, table, listId: id, listName: name, label: name });
    setListsVersion((version) => version + 1);
  };

  const locked = Boolean(fax);
  const first = report?.recipients[0];
  const sample = first ?? { attention: "Dr. Ana Reyes", firstName: "Ana", facility: "Northgate Clinic" };
  const skipped = report ? [
    report.invalid && (count === 0 ? "every row until it has a fax number" : plural(report.invalid, "invalid number")),
    report.duplicates && plural(report.duplicates, "duplicate"),
  ].filter(Boolean) as string[] : [];
  const steps = [
    { label: "Sender & reference", done: Boolean(normalizeFaxNumber(draft.callerId).ok && draft.fromName.trim() && draft.reference.trim()), next: "Next: sender and reference" },
    { label: "Document", done: Boolean(draft.document), next: "Next: add a PDF" },
    { label: "Recipients", done: count > 0, next: "Next: choose recipients" },
  ];
  const handled = fax ? fax.enqueued + fax.failed + fax.invalid + fax.canceled : 0;
  const lineProgress = fax ? (fax.total ? handled / fax.total : 0) : steps.filter((step) => step.done).length / steps.length;
  const lineCaption = fax
    ? `${sendActive ? "Sending" : fax.status === "completed" ? "Queued" : "Stopped at"} ${fax.enqueued.toLocaleString("en-US")} of ${fax.total.toLocaleString("en-US")}`
    : steps.find((step) => !step.done)?.next ?? "Ready to send";
  const seconds = count / Math.max(status?.faxesPerSecond ?? 300, 1);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 bg-surface">
        <AppHeader>
          {modeSwitch}
          {status?.provider === "mock" && <span className="hidden text-[13px] text-muted xl:inline">Mock faxing. Nothing is transmitted.</span>}
        </AppHeader>
        <BlastLine progress={lineProgress} caption={lineCaption} sending={Boolean(fax)} steps={steps} />
      </header>

      <main className="mx-auto grid max-w-[1280px] items-start px-4 pb-8 pt-2 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 lg:pr-8">
          <div className="pb-2 pt-4">
            <h1 className="text-xl font-semibold">Compose fax</h1>
            <p className="text-sm text-muted">Add a PDF, set the cover sheet, and pick who gets it.</p>
          </div>
          <fieldset disabled={locked} className="min-w-0">
            <Field label="Reference" htmlFor="fax-reference">
              <Input id="fax-reference" className={`${bareInput} text-base font-medium`} placeholder="What this fax is about" value={draft.reference} onChange={(e) => update({ reference: e.target.value })} />
            </Field>
            <div className="grid md:grid-cols-2 md:gap-x-6">
              <Field label="From name" htmlFor="fax-from">
                <Input id="fax-from" className={bareInput} placeholder="Sender or department" autoComplete="off" value={draft.fromName} onChange={(e) => update({ fromName: e.target.value })} />
              </Field>
              <Field label="Caller ID" htmlFor="fax-caller">
                <Input id="fax-caller" title="Caller ID / Sender Fax #" className={bareInput} inputMode="tel" placeholder="Sender fax #, like a toll-free line" autoComplete="off" value={draft.callerId} onChange={(e) => update({ callerId: e.target.value })} />
              </Field>
            </div>
            <div className="grid md:grid-cols-[minmax(0,1fr)_auto] md:gap-x-6">
              <Field label="Campaign" htmlFor="fax-campaign">
                <CampaignLinkField id="fax-campaign" value={{ campaignName: draft.campaign, salesforceCampaignId: draft.salesforceCampaignId }} onChange={setCampaignLink} />
              </Field>
              <div className="flex items-center border-b border-line py-1.5">
                <TemplateManager
                  mode="fax"
                  disabled={locked}
                  onLoad={applyTemplate}
                  currentContent={() => ({
                    subject: draft.reference,
                    fax: { fromName: draft.fromName, includeCover: draft.includeCover, cover: draft.cover },
                  })}
                />
              </div>
            </div>
          </fieldset>

          <PdfBlock document={draft.document} onChange={(document) => update({ document })} disabled={locked} />

          <section aria-label="Cover sheet" className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-[15px] font-semibold">
                <input type="checkbox" className="size-4 accent-brand" checked={draft.includeCover} disabled={locked} onChange={(e) => update({ includeCover: e.target.checked })} />
                Include Cover Sheet
              </label>
              <span className="rounded-md bg-canvas px-2.5 py-1 text-sm font-medium">
                <Printer className="mr-1 inline size-4 align-[-3px]" />Total: {plural(totalPages, "Page")}
                {draft.document && draft.includeCover && <span className="font-normal"> (1 cover + {draft.document.pages} PDF)</span>}
              </span>
            </div>
            {draft.includeCover && (
              <fieldset disabled={locked} className="mt-3 min-w-0">
                <CoverBlock draft={draft} set={setCover} totalPages={totalPages} sample={sample} disabled={locked} />
              </fieldset>
            )}
          </section>
        </div>

        <aside className="mt-6 border-t border-line pt-5 lg:sticky lg:top-[100px] lg:mt-0 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-3">
          {fax ? (
            <ProgressPanel fax={fax} onAction={act} onNew={startNew} />
          ) : (
            <>
              <RecipientsPanel
                audience={audience}
                summary={report && { count, skipped, suppressed: report.suppressed }}
                setAudience={(next) => {
                  const ready = next && withFaxColumn(next);
                  setAudience(ready);
                  // A list with no fax numbers goes straight to where they can be added.
                  if (ready && (ready.table.rows.length === 0 || ready.mapping.fax !== next?.mapping.fax)) setGridOpen(true);
                }}
                onEdit={() => setGridOpen(true)}
                listsVersion={listsVersion}
                fields={FAX_FIELDS}
                channel="fax"
                autoMap={autoMapFaxFields}
                blank={BLANK_AUDIENCE}
                hideColumn={isEmailColumn}
                unit={["fax will be sent", "faxes will be sent"]}
              />
              <section aria-label="Send" className="pt-5">
                {blockers.length > 0 && <ul className="mb-3 grid gap-1 text-sm text-muted">{blockers.map((item) => <li key={item}>{item}</li>)}</ul>}
                <DispatchChoice
                  ready={blockers.length === 0 && count > 0}
                  audienceLabel={audience?.label ?? ""}
                  source={audience?.source ?? (audience?.listId ? { kind: "list", sourceId: audience.listId } : undefined)}
                  sendsLabel={`${draft.reference}, to ${plural(count, "fax number")} right now. The do-not-fax list is checked again at each send.`}
                  onSchedule={schedule}
                  sendButton={(
                    <Button variant="send" size="lg" className="w-full" disabled={blockers.length > 0 || count === 0 || starting} onClick={() => setConfirming(true)}>
                      <Send /> {count > 0 ? `Send ${formatCount(count)} ${count === 1 ? "fax" : "faxes"}` : "Send"}
                    </Button>
                  )}
                />
                {sendError && <p role="alert" className="mt-2 text-sm text-danger">{sendError}</p>}
              </section>
            </>
          )}
        </aside>
      </main>

      {audience && active && (
        <SpreadsheetDialog
          open={gridOpen}
          onOpenChange={setGridOpen}
          table={audience.table}
          keyColumn={audience.mapping.fax}
          checkKey={checkFax}
          hideColumn={isEmailColumn}
          listName={audience.listName}
          canUpdateList={Boolean(audience.listId)}
          onApply={(table) => setAudience(withFaxColumn({ ...audience, table }))}
          onSave={saveList}
        />
      )}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="gap-4 p-6">
          <div className="grid gap-1 pr-6">
            <DialogTitle>Send {plural(count, "fax", "faxes")}?</DialogTitle>
            <DialogDescription>
              {status?.provider === "mock" ? "The mock provider is on, so nothing will be transmitted." : "This can be stopped partway, but sent faxes can't be recalled."}
            </DialogDescription>
          </div>
          <dl className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">Reference</dt><dd className="truncate">{draft.reference}</dd>
            <dt className="text-muted">Caller ID</dt><dd>{normalizeFaxNumber(draft.callerId).ok ? formatFaxNumber((normalizeFaxNumber(draft.callerId) as { e164: string }).e164) : draft.callerId}</dd>
            <dt className="text-muted">Each fax</dt><dd>{plural(totalPages, "page")}</dd>
            <dt className="text-muted">Total pages</dt><dd>{formatCount(totalPages * count)}</dd>
            <dt className="text-muted">Queue time</dt><dd>{seconds < 60 ? "Under a minute" : `About ${plural(Math.ceil(seconds / 60), "minute")}`}</dd>
          </dl>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirming(false)}>Keep editing</Button>
            <Button variant="send" onClick={() => void send()}>Send now</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
