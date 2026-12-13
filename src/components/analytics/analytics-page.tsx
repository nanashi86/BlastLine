"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AppHeader } from "@/components/app-header";
import { api } from "@/components/composer/api";
import { AppShell } from "@/components/shell/app-shell";
import { Select } from "@/components/ui/select";
import type { HistoryRow } from "@/lib/history";
import { cn, formatCount } from "@/lib/utils";

const RANGES = [
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
  { value: "all", label: "All time" },
];
const MODES = [
  { value: "all", label: "Email and fax" },
  { value: "email", label: "Email" },
  { value: "fax", label: "Fax" },
];
const DAY_MS = 86_400_000;

interface Totals {
  sends: number;
  recipients: number;
  delivered: number;
  bounced: number;
  failed: number;
  unsubscribed: number;
  awaiting: number;
}

const empty = (): Totals => ({ sends: 0, recipients: 0, delivered: 0, bounced: 0, failed: 0, unsubscribed: 0, awaiting: 0 });

function add(totals: Totals, row: HistoryRow) {
  totals.sends += 1;
  totals.recipients += row.total;
  totals.delivered += row.delivered;
  totals.bounced += row.bounced;
  totals.failed += row.failed;
  totals.unsubscribed += row.unsubscribed;
  totals.awaiting += row.awaiting;
}

const percent = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "None yet");

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 py-1">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-0.5 text-[28px] font-semibold leading-tight">{value}</p>
      {note && <p className="mt-0.5 text-[13px] text-muted">{note}</p>}
    </div>
  );
}

function monthKey(time: number) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function AnalyticsContent() {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState("");
  const [range, setRange] = useState("90");
  const [mode, setMode] = useState("all");

  useEffect(() => {
    api<{ rows: HistoryRow[] }>("/api/history").then((data) => setRows(data.rows)).catch((cause: Error) => setError(cause.message));
  }, []);

  const view = useMemo(() => {
    if (!rows) return null;
    const since = range === "all" ? 0 : Date.now() - Number(range) * DAY_MS;
    const picked = rows.filter((row) => row.sentAt >= since && (mode === "all" || row.mode === mode));
    const totals = empty();
    const campaigns = new Map<string, Totals>();
    const months = new Map<string, number>();
    for (const row of picked) {
      add(totals, row);
      const name = row.campaign ?? "No campaign";
      if (!campaigns.has(name)) campaigns.set(name, empty());
      add(campaigns.get(name)!, row);
      months.set(monthKey(row.sentAt), (months.get(monthKey(row.sentAt)) ?? 0) + row.total);
    }
    const byCampaign = [...campaigns.entries()].sort((a, b) => b[1].recipients - a[1].recipients);
    const byMonth = [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12);
    return { totals, byCampaign, byMonth };
  }, [rows, range, mode]);

  const t = view?.totals;
  const problems = t ? t.bounced + t.failed : 0;
  const peak = Math.max(1, ...(view?.byMonth.map(([, value]) => value) ?? [1]));
  const emailOnly = mode === "email";

  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-surface"><AppHeader>{null}</AppHeader></header>
      <main className="mx-auto max-w-[1100px] px-4 pb-10 pt-4">
        <div className="flex flex-wrap items-end gap-3 pb-4">
          <div className="mr-auto">
            <h1 className="text-xl font-semibold">Analytics</h1>
            <p className="text-sm text-muted">Totals from your sends. Opens and clicks aren&apos;t tracked.</p>
          </div>
          <Select label="Date range" className="w-40" value={range} onChange={setRange} options={RANGES} />
          <Select label="Mode" className="w-40" value={mode} onChange={setMode} options={MODES} />
        </div>

        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {view && t && t.sends === 0 && (
          <p className="border-t border-line py-12 text-center text-sm text-muted">No sends in this range yet. <Link href="/" className="text-link underline">Start a send</Link>.</p>
        )}

        {view && t && t.sends > 0 && (
          <>
            <section aria-label="Totals" className="grid grid-cols-2 gap-x-8 gap-y-4 border-y border-line py-5 md:grid-cols-4">
              <Stat label="Sends" value={formatCount(t.sends)} />
              <Stat label="Recipients" value={formatCount(t.recipients)} />
              <Stat label={emailOnly ? "Delivered" : "Delivered or accepted"} value={percent(t.delivered, t.recipients)} note={t.awaiting ? `${formatCount(t.awaiting)} still awaiting confirmation` : formatCount(t.delivered)} />
              <Stat label="Bounced or failed" value={percent(problems, t.recipients)} note={`${formatCount(problems)} recipients`} />
            </section>
            {mode !== "fax" && (
              <p className="pt-3 text-sm text-muted">{formatCount(t.unsubscribed)} unsubscribed from these emails ({percent(t.unsubscribed, t.recipients)}).</p>
            )}

            {view.byMonth.length > 1 && (
              <section aria-labelledby="by-month" className="pt-8">
                <h2 id="by-month" className="mb-3 text-sm font-semibold">Recipients by month</h2>
                <ol className="flex h-40 items-end gap-2">
                  {view.byMonth.map(([month, value]) => (
                    <li key={month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                      <span className="text-[12px] text-muted">{formatCount(value)}</span>
                      <span className="w-full max-w-12 rounded-t bg-brand" style={{ height: `${Math.max(2, (value / peak) * 100)}%` }} />
                      <span className="text-[12px] text-muted">{new Date(`${month}-01T12:00:00`).toLocaleDateString("en-US", { month: "short" })}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <section aria-labelledby="by-campaign" className="pt-8">
              <h2 id="by-campaign" className="mb-2 text-sm font-semibold">By campaign</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-line text-[13px] text-muted">
                    <tr>
                      <th scope="col" className="py-2 pr-3 font-medium">Campaign</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Sends</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Recipients</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Delivered</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Bounced or failed</th>
                      {mode !== "fax" && <th scope="col" className="py-2 pl-3 text-right font-medium">Unsubscribed</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {view.byCampaign.map(([name, c]) => (
                      <tr key={name} className="border-b border-line last:border-0">
                        <td className={cn("max-w-[260px] truncate py-2.5 pr-3", name === "No campaign" && "text-muted")}>{name}</td>
                        <td className="px-3 py-2.5 text-right">{formatCount(c.sends)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCount(c.recipients)}</td>
                        <td className="px-3 py-2.5 text-right">{percent(c.delivered, c.recipients)}</td>
                        <td className={cn("px-3 py-2.5 text-right", c.bounced + c.failed > 0 && "text-danger")}>{percent(c.bounced + c.failed, c.recipients)}</td>
                        {mode !== "fax" && <td className="py-2.5 pl-3 text-right">{formatCount(c.unsubscribed)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="pt-3 text-[13px] text-muted">For fax, Delivered means the fax provider accepted it. With mock sending, email stays at Awaiting because nothing is really delivered.</p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

export function AnalyticsPage() {
  return <AppShell><AnalyticsContent /></AppShell>;
}
