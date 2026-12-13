"use client";

import { Ban, Cloud, Download, RefreshCw, Send } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppHeader } from "@/components/app-header";
import { AppShell } from "@/components/shell/app-shell";
import { api } from "@/components/composer/api";
import { ScheduledQueue } from "@/components/schedule/scheduled-queue";
import { renderPdfThumbnail } from "@/components/fax/pdf-thumbnail";
import { ModeSwitch, useWorkspaceMode } from "@/components/mode-switch";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import type { HistoryRow, RecipientStatusRow } from "@/lib/history";
import { cn, formatCount, plural } from "@/lib/utils";
import { SuppressionDialog } from "./suppression-dialog";

const ALL = "__all";
const NO_CAMPAIGN = "__none";
const REFRESH_MS = 1500;

interface Details {
  subject: string;
  from: string;
  sampleRecipient?: string | null;
  html?: string;
  pagesEach?: number;
  hasCover?: boolean;
  counts: Record<string, number>;
  recipients: RecipientStatusRow[];
  retryable: number;
  canCheckDelivery?: boolean;
  attribution?: { status: "pending" | "running" | "done" | "failed" | "skipped"; summary: string | null; campaignId: string } | null;
}

/** "Linked to Campaign: Flu Season | 2,150 added or updated as Sent" as a heading and a result line. */
function CampaignLink({ attribution }: { attribution: NonNullable<Details["attribution"]> }) {
  const [head, ...rest] = (attribution.summary ?? "").split(" | ");
  const tone = attribution.status === "failed" ? "text-danger" : attribution.status === "done" ? "text-success" : "text-muted";
  return (
    <div className="flex items-start gap-2 rounded-md border border-line px-3 py-2 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
      <Cloud aria-hidden className={tone} />
      <div className="min-w-0">
        <p className="font-medium">{head.replace(/^Linked to Campaign: /, "Salesforce campaign: ")}</p>
        {rest.length > 0 && <p className={cn("text-[13px]", attribution.status === "failed" ? "text-danger" : "text-muted")}>{rest.join(" | ")}</p>}
      </div>
    </div>
  );
}

const formatDate = (time: number) =>
  new Date(time).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

const isActive = (row: HistoryRow) => row.state === "queued" || row.state === "sending";
const actionUrl = (row: HistoryRow) => (row.mode === "fax" ? `/api/fax/blasts/${row.id}` : `/api/blasts/${row.id}`);

const STATE_LABELS: Record<string, string> = { queued: "Queued", sending: "Sending", paused: "Paused", canceled: "Canceled" };

function StatusChip({ label, value, tone }: { label: string; value: number; tone?: "good" | "bad" }) {
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-[13px]", tone === "good" && "bg-[#e3f4ec] text-success dark:bg-[#12332a] dark:text-[#5fd3a5]", tone === "bad" && "bg-danger-soft text-danger", !tone && "bg-canvas text-muted")}>
      {label} {formatCount(value)}
    </span>
  );
}

function RowStatus({ row }: { row: HistoryRow }) {
  return (
    <div className="flex flex-wrap gap-1">
      {STATE_LABELS[row.state] && <span className={cn("rounded px-1.5 py-0.5 text-[13px] font-medium", row.state === "paused" ? "bg-danger-soft text-danger" : "bg-brand-soft")}>{STATE_LABELS[row.state]}</span>}
      <StatusChip label={row.mode === "fax" ? "Accepted" : "Delivered"} value={row.delivered} tone="good" />
      {row.awaiting > 0 && <StatusChip label="Awaiting" value={row.awaiting} />}
      {row.pending > 0 && <StatusChip label="Left" value={row.pending} />}
      {row.bounced > 0 && <StatusChip label="Bounced" value={row.bounced} tone="bad" />}
      {row.failed > 0 && <StatusChip label="Failed" value={row.failed} tone="bad" />}
      {row.unsubscribed > 0 && <StatusChip label="Unsubscribed" value={row.unsubscribed} />}
    </div>
  );
}

function FaxSnapshot({ id }: { id: string }) {
  const [image, setImage] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    setImage("");
    void fetch(`/api/fax/blasts/${id}/preview`)
      .then((response) => response.arrayBuffer())
      .then((data) => renderPdfThumbnail(data, 620))
      .then((url) => { if (!stale) setImage(url); })
      .catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [id]);
  if (failed) return <p className="p-4 text-sm text-muted">This preview couldn't be drawn.</p>;
  // eslint-disable-next-line @next/next/no-img-element
  return image ? <img src={image} alt="First page of the fax" className="mx-auto max-w-full border border-line" /> : <p className="p-4 text-sm text-muted">Drawing the preview</p>;
}

function SendDetails({ row, onClose, onChanged }: { row: HistoryRow; onClose: () => void; onChanged: () => void }) {
  const [details, setDetails] = useState<Details | null>(null);
  const [bucket, setBucket] = useState("all");
  const [working, setWorking] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const isFax = row.mode === "fax";

  const load = useCallback(async () => {
    const query = bucket === "all" ? "" : `?bucket=${bucket}`;
    setDetails(await api<Details>(`/api/history/${row.mode}/${row.id}${query}`));
  }, [row.mode, row.id, bucket]);

  useEffect(() => {
    load().catch((cause: Error) => setMessage({ ok: false, text: cause.message }));
  }, [load, row.delivered, row.failed, row.bounced, row.awaiting, row.pending, row.unsubscribed]);

  const act = async (action: string, label: string, done: (result: { checked?: number; updated?: number }) => string) => {
    setWorking(label);
    setMessage(null);
    try {
      const result = await api<{ checked?: number; updated?: number }>(actionUrl(row), { action });
      setMessage({ ok: true, text: done(result) });
      onChanged();
      await load();
    } catch (cause) {
      setMessage({ ok: false, text: cause instanceof Error ? cause.message : "That didn't work. Try again." });
    } finally {
      setWorking("");
    }
  };

  const counts = details?.counts ?? {};
  const tabs = [
    { id: "all", label: "All", value: row.total },
    { id: "delivered", label: isFax ? "Accepted" : "Delivered", value: counts.delivered ?? 0 },
    { id: "bounced", label: isFax ? "Rejected" : "Bounced/Rejected", value: counts.bounced ?? 0 },
    ...(isFax ? [] : [{ id: "unsubscribed", label: "Unsubscribed", value: counts.unsubscribed ?? 0 }]),
    ...((counts.awaiting ?? 0) > 0 ? [{ id: "awaiting", label: "Awaiting", value: counts.awaiting ?? 0 }] : []),
    ...((counts.queued ?? 0) > 0 ? [{ id: "queued", label: "Queued", value: counts.queued ?? 0 }] : []),
  ];
  const failedCount = counts.bounced ?? 0;
  const shown = details?.recipients.length ?? 0;
  const tabTotal = tabs.find((tab) => tab.id === bucket)?.value ?? 0;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="h-[calc(100dvh-24px)] max-w-[1180px]">
        <div className="border-b border-line px-5 py-3.5 pr-14">
          <DialogTitle className="truncate">{details?.subject ?? row.subject}</DialogTitle>
          <DialogDescription className="truncate">
            {isFax ? "Fax" : "Email"}, {formatDate(row.sentAt)}{row.campaign ? `, ${row.campaign}` : ""}{details?.from ? `, from ${details.from}` : ""}
          </DialogDescription>
        </div>
        <div className="grid min-h-0 flex-1 overflow-auto lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:overflow-hidden">
          <div className="min-h-[380px] overflow-auto bg-canvas p-3 lg:min-h-0">
            {!isFax && details?.html && <iframe title="Email as sent" sandbox="" srcDoc={details.html} className="h-full min-h-[360px] w-full bg-white" />}
            {isFax && <FaxSnapshot id={row.id} />}
          </div>
          <div className="flex min-h-0 flex-col gap-3 border-l border-line p-4">
            {row.error && <p role="alert" className="text-sm text-danger">{row.error}</p>}
            {details?.attribution && <CampaignLink attribution={details.attribution} />}
            <div className="flex flex-wrap gap-2">
              {(details?.retryable ?? 0) > 0 && row.state !== "sending" && row.state !== "queued" && (
                <Button variant="primary" disabled={Boolean(working)} onClick={() => act("retry-failed", "retry", () => `Retrying ${plural(details?.retryable ?? 0, isFax ? "fax" : "email", isFax ? "faxes" : "emails")}.`)}>
                  <Send /> {working === "retry" ? "Retrying" : `Retry ${formatCount(details?.retryable ?? 0)} failed`}
                </Button>
              )}
              {failedCount > 0 && (
                <Button asChild><a href={`/api/history/${row.mode}/${row.id}/export`}><Download /> Export failed</a></Button>
              )}
              {row.state === "paused" && <Button disabled={Boolean(working)} onClick={() => act("resume", "resume", () => "Sending resumed.")}>Resume send</Button>}
              {row.awaiting > 0 && details?.canCheckDelivery && (
                <Button disabled={Boolean(working)} onClick={() => act("check-delivery", "check", (r) => `Checked ${plural(r.checked ?? 0, "email")}. ${formatCount(r.updated ?? 0)} updated.`)}>
                  <RefreshCw /> {working === "check" ? "Checking" : "Check delivery"}
                </Button>
              )}
            </div>
            {message && <p role="status" className={cn("text-sm", message.ok ? "text-success" : "text-danger")}>{message.text}</p>}
            {isFax && <p className="text-[13px] text-muted">Accepted means the fax provider took it. Delivery results come from the real provider later.</p>}

            <div role="tablist" aria-label="Recipient status" className="flex flex-wrap gap-1">
              {tabs.map((tab) => (
                <button key={tab.id} type="button" role="tab" aria-selected={bucket === tab.id} onClick={() => setBucket(tab.id)} className={cn("rounded-md px-2 py-1 text-[13px]", bucket === tab.id ? "bg-brand text-on-brand" : "bg-canvas text-muted hover:text-ink")}>
                  {tab.label} {formatCount(tab.value)}
                </button>
              ))}
            </div>
            <div className="min-h-[220px] flex-1 overflow-auto rounded-md border border-line">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-canvas text-[13px] text-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">{isFax ? "Fax number" : "Email"}</th>
                    <th scope="col" className="px-3 py-2 font-medium">Name</th>
                    <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {details?.recipients.map((recipient, index) => (
                    <tr key={`${recipient.address}-${index}`} className="border-t border-line align-top">
                      <td className="max-w-[220px] truncate px-3 py-1.5" title={recipient.address}>{recipient.address || "Blank"}</td>
                      <td className="max-w-[140px] truncate px-3 py-1.5">{recipient.name}</td>
                      <td className="px-3 py-1.5">
                        <span className={cn(recipient.bucket === "bounced" && "text-danger")}>{tabs.find((tab) => tab.id === recipient.bucket)?.label ?? recipient.bucket}</span>
                        {recipient.reason && <span className="block text-[13px] text-muted">{recipient.reason}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {details && shown === 0 && <p className="p-4 text-sm text-muted">Nobody in this group.</p>}
            </div>
            {shown < tabTotal && <p className="text-[13px] text-muted">Showing the first {formatCount(shown)}. Export has every failed recipient.</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function HistoryContent() {
  const [mode, setMode] = useWorkspaceMode();
  const [view, setView] = useState<"sent" | "queue">("sent");
  const [modeFilter, setModeFilter] = useState(ALL);
  const [campaign, setCampaign] = useState(ALL);
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [campaigns, setCampaigns] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [suppressionOpen, setSuppressionOpen] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (modeFilter !== ALL) params.set("mode", modeFilter);
    if (campaign !== ALL) params.set("campaign", campaign);
    try {
      const data = await api<{ rows: HistoryRow[]; campaigns: string[] }>(`/api/history?${params}`);
      setRows(data.rows);
      setCampaigns(data.campaigns);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sent history could not be loaded.");
    }
  }, [modeFilter, campaign]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("view") === "queue") setView("queue");
  }, []);

  const anyActive = rows?.some(isActive);
  useEffect(() => {
    if (!anyActive) return;
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [anyActive, load]);

  const open = rows?.find((row) => row.id === openId);
  const filtered = modeFilter !== ALL || campaign !== ALL;

  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-surface">
        <AppHeader>
          <ModeSwitch mode={mode} onChange={(next) => { setMode(next); setModeFilter(next); }} />
        </AppHeader>
      </header>

      <main className="mx-auto max-w-[1280px] p-3 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="History views" className="mr-auto flex gap-1">
            {([["sent", "Sent history"], ["queue", "Scheduled Queue"]] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className={cn("rounded-md px-3 py-1.5 text-[15px] font-semibold", view === id ? "bg-brand-soft" : "text-muted hover:text-ink")}>{label}</button>
            ))}
          </div>
          {view === "sent" && <>
          <Select
            label="Filter by mode"
            className="w-full sm:w-36"
            value={modeFilter}
            onChange={setModeFilter}
            options={[{ value: ALL, label: "All modes" }, { value: "email", label: "Email" }, { value: "fax", label: "Fax" }]}
          />
          <Select
            label="Filter by campaign"
            className="w-full sm:w-56"
            value={campaign}
            onChange={setCampaign}
            options={[{ value: ALL, label: "All campaigns" }, { value: NO_CAMPAIGN, label: "No campaign" }, ...campaigns.map((name) => ({ value: name, label: name }))]}
          />
          <Button onClick={() => setSuppressionOpen(true)}><Ban /> Suppression list</Button>
          </>}
        </div>

        {view === "queue" ? <ScheduledQueue /> : <>

        {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}

        <div className="relative overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="border-b border-line bg-canvas text-[13px] text-muted">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">Sent Date/Time</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Subject/Reference</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Mode</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Campaign</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Recipients</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows?.map((row) => (
                <tr key={row.id} onClick={() => setOpenId(row.id)} className="cursor-pointer border-b border-line last:border-0 hover:bg-canvas">
                  <td className="whitespace-nowrap px-4 py-3">{formatDate(row.sentAt)}</td>
                  <td className="max-w-[260px] px-3 py-3">
                    <span className="block truncate font-medium" title={row.subject}>{row.subject}</span>
                    {row.audience && <span className="block truncate text-[13px] text-muted">{row.audience}</span>}
                  </td>
                  <td className="px-3 py-3">{row.mode === "fax" ? "Fax" : "Email"}</td>
                  <td className="max-w-[150px] truncate px-3 py-3">{row.campaign ?? <span className="text-muted">None</span>}</td>
                  <td className="px-3 py-3 text-right">{formatCount(row.total)}</td>
                  <td className="px-3 py-3"><RowStatus row={row} /></td>
                  <td className="px-4 py-3 text-right">
                    <Button size="sm" onClick={(event) => { event.stopPropagation(); setOpenId(row.id); }}>View details</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows?.length === 0 && (
            <div className="px-4 py-12 text-center text-sm text-muted">
              {filtered ? <p>No sends match these filters.</p> : <p>Nothing sent yet. <Link href="/" className="text-link underline">Start a send</Link>.</p>}
            </div>
          )}
        </div>
        </>}
      </main>

      {open && <SendDetails key={open.id} row={open} onClose={() => setOpenId(null)} onChanged={() => void load()} />}
      <SuppressionDialog open={suppressionOpen} onOpenChange={setSuppressionOpen} />
    </div>
  );
}

export function HistoryPage() {
  return <AppShell><HistoryContent /></AppShell>;
}
