"use client";

import { ChevronDown, Cloud, FileChartColumn, FileUp, ListChecks, LogIn, Pencil, TableProperties, TriangleAlert, Users } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { SourceCombobox } from "@/components/ui/source-combobox";
import { SALESFORCE_CHANGED, useSalesforce } from "@/components/salesforce-connection";
import { cn, formatCount, plural } from "@/lib/utils";
import { api, decodeCsv, type Audience, type LoadedTable, type SourceSummary } from "./api";

type SourceTab = "csv" | "list" | "salesforce-campaign" | "salesforce-report";

const TABS: Array<{ id: SourceTab; label: string; icon: typeof FileUp }> = [
  { id: "csv", label: "Import CSV", icon: FileUp },
  { id: "list", label: "Saved list", icon: ListChecks },
  { id: "salesforce-report", label: "Salesforce Report", icon: FileChartColumn },
  { id: "salesforce-campaign", label: "Salesforce Campaign", icon: Cloud },
];
const NOT_USED = "__none";

export interface RecipientField {
  key: string;
  label: string;
  required?: boolean;
}

export interface AudienceSummary {
  count: number;
  /** Phrases like "2 duplicates" describing rows that won't be sent to. */
  skipped: string[];
  /** How many people the suppression list removed. */
  suppressed?: number;
}

export function RecipientsPanel<M extends Record<string, string | null>>({ audience, summary, setAudience, onEdit, listsVersion, fields, autoMap, blank, hideColumn, channel, unit = ["person will get this", "people will get this"] }: {
  audience: Audience<M> | null;
  summary: AudienceSummary | null;
  setAudience: (audience: Audience<M> | null) => void;
  onEdit: () => void;
  listsVersion: number;
  fields: RecipientField[];
  /** Replaces the email mapping the server suggests, for other kinds of list. */
  autoMap?: (columns: string[]) => M;
  blank: Audience<M>;
  channel: "email" | "fax";
  /** Columns to leave out of the mapping menus. */
  hideColumn?: (column: string) => boolean;
  unit?: [string, string];
}) {
  const [tab, setTab] = useState<SourceTab>("csv");
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [listing, setListing] = useState(false);
  const [error, setError] = useState("");
  const { status: salesforce, signIn } = useSalesforce();
  const salesforceTab = tab === "salesforce-campaign" || tab === "salesforce-report";
  const needsSignIn = salesforceTab && salesforce?.mode === "live" && !salesforce.connected;
  const [salesforceVersion, setSalesforceVersion] = useState(0);

  useEffect(() => {
    const bump = () => setSalesforceVersion((v) => v + 1);
    window.addEventListener(SALESFORCE_CHANGED, bump);
    return () => window.removeEventListener(SALESFORCE_CHANGED, bump);
  }, []);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (tab === "csv") return;
    setSources([]);
    // Wait for the sign-in check, so a signed-out Salesforce tab shows a button instead of an error.
    if (tab !== "list" && (!salesforce || (salesforce.mode === "live" && !salesforce.connected))) return;
    let stale = false;
    setListing(true);
    api<{ sources: SourceSummary[] }>(`/api/recipients/sources?provider=${tab}`)
      .then((data) => { if (!stale) setSources(data.sources); })
      .catch((cause: Error) => { if (!stale) setError(cause.message); })
      .finally(() => { if (!stale) setListing(false); });
    return () => { stale = true; };
  }, [tab, listsVersion, salesforce, salesforceVersion]);

  const load = async (provider: SourceTab, ref: { sourceId?: string; text?: string; filename?: string }, label: string, list?: { id: string; name: string }) => {
    setLoading(true);
    setError("");
    try {
      const loaded = await api<LoadedTable>("/api/recipients/load", { provider, ref, channel });
      if (loaded.table.rows.length === 0) throw new Error(`${label} has no rows.`);
      const mapping = (autoMap ? autoMap(loaded.table.columns) : loaded.mapping) as M;
      const source = provider !== "csv" && "sourceId" in ref ? { kind: provider, sourceId: ref.sourceId as string } : undefined;
      setAudience({ table: loaded.table, mapping, label, listId: list?.id, listName: list?.name, optedOut: loaded.optedOut, warning: loaded.warning ?? undefined, source });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Those recipients could not be loaded.");
    } finally {
      setLoading(false);
    }
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) {
      setError("That isn't a CSV. In Excel, use Save As and choose CSV.");
      return;
    }
    await load("csv", { text: decodeCsv(await file.arrayBuffer()), filename: file.name }, file.name);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void loadFile(event.dataTransfer.files[0]);
  };

  const mappedCount = audience ? fields.filter(({ key }) => audience.mapping[key]).length : 0;
  const missingRequired = Boolean(audience && fields.some(({ key, required }) => required && !audience.mapping[key]));

  const setField = (field: string, value: string) => {
    if (!audience) return;
    setAudience({ ...audience, mapping: { ...audience.mapping, [field]: value === NOT_USED ? null : value } });
  };

  return (
    <section aria-labelledby="recipients-heading" className="border-b border-line pb-5">
      <h2 id="recipients-heading" className="mb-2 text-sm font-semibold">Recipients</h2>
      {audience && summary ? (
        <div>
          <div className="flex items-start gap-3">
            <span className="mt-1 grid size-9 shrink-0 place-items-center rounded-full bg-canvas [&_svg]:size-[18px]"><Users aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[28px] font-semibold leading-none">{formatCount(summary.count)}</p>
              <p className="mt-1 text-sm text-muted">{summary.count === 1 ? unit[0] : unit[1]}</p>
            </div>
          </div>
          <p className="mt-2 truncate text-[13px] text-muted" title={audience.label}>From {audience.label}</p>
          {audience.warning && (
            <p role="alert" className="mt-2 flex gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-[13px] leading-snug [&_svg]:mt-px [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-warning">
              <TriangleAlert aria-hidden /> <span>{audience.warning}</span>
            </p>
          )}
          {(summary.suppressed ?? 0) > 0 && (
            <p className="mt-2 inline-block rounded bg-brand-soft px-2 py-0.5 text-[13px] font-medium">{plural(summary.suppressed ?? 0, channel === "fax" ? "suppressed number" : "suppressed address", channel === "fax" ? "suppressed numbers" : "suppressed addresses")} excluded</p>
          )}
          {(audience.optedOut ?? 0) > 0 && (
            <p className="mt-2 text-sm text-muted">{plural(audience.optedOut ?? 0, "Salesforce opt-out")} left out.</p>
          )}
          {summary.skipped.length > 0 && (
            <p className="mt-2 text-sm text-danger">Skipping {summary.skipped.join(", ")}. Fix these in Edit recipients.</p>
          )}
          <div className="mt-3 flex gap-2">
            <Button size="sm" className="flex-1" onClick={onEdit}><Pencil /> View or edit</Button>
            <Button size="sm" variant="ghost" onClick={() => setAudience(null)}>Replace</Button>
          </div>
          <details className="group mt-3" open={missingRequired || undefined}>
            <summary className="flex cursor-pointer list-none items-center justify-between rounded py-1 text-sm text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
              <span>Field mapping <span className="text-[13px]">({mappedCount} of {fields.length} matched)</span></span>
              <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
            </summary>
            <dl className="mt-2 grid gap-1.5">
              {fields.map(({ key, label, required }) => (
                <div key={key} className="grid grid-cols-[92px_1fr] items-center gap-2">
                  <dt className="text-sm text-muted">{label}</dt>
                  <dd className="min-w-0">
                    <Select
                      label={`Column for ${label}`}
                      value={audience.mapping[key] ?? NOT_USED}
                      onChange={(value) => setField(key, value)}
                      className={cn("h-8", required && !audience.mapping[key] && "border-danger")}
                      options={[
                        ...(required ? [] : [{ value: NOT_USED, label: "Not used" }]),
                        ...(required && !audience.mapping[key] ? [{ value: NOT_USED, label: "Choose a column" }] : []),
                        ...audience.table.columns.filter((column) => !hideColumn?.(column)).map((column) => ({ value: column, label: column })),
                      ]}
                    />
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      ) : (
        <div>
          <p className="mb-2 text-sm text-muted">Where are your recipients?</p>
          <div role="tablist" aria-label="Recipient source" aria-orientation="vertical" className="mb-3 grid gap-0.5">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={tab === id}
                onClick={() => { setTab(id); setError(""); }}
                className={cn(
                  "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-left text-sm [&_svg]:size-4",
                  tab === id ? "bg-canvas font-medium text-ink [&_svg]:text-accent-text" : "text-muted hover:bg-canvas hover:text-ink",
                )}
              >
                <Icon aria-hidden /> {label}
              </button>
            ))}
          </div>

          {tab === "csv" && (
            <div
              onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                "flex flex-col items-center rounded-md border border-dashed border-line px-4 py-6 text-center",
                dragging && "border-brand bg-brand-soft",
              )}
            >
              <FileUp className="mb-2 size-5 text-muted" />
              <p className="text-sm font-medium">Drop a CSV here</p>
              <button type="button" onClick={() => input.current?.click()} className="mt-0.5 text-sm text-link underline">or choose a file</button>
              <input ref={input} type="file" aria-label="CSV file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(event) => { void loadFile(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
          )}

          {tab === "list" && (
            <div className="grid gap-2">
              <Select
                label="Saved list"
                value={undefined}
                placeholder={sources.length ? "Choose a list" : "No saved lists yet"}
                disabled={!sources.length}
                onChange={(id) => {
                  const source = sources.find((s) => s.id === id);
                  if (source) void load("list", { sourceId: id }, source.name, { id, name: source.name });
                }}
                options={sources.map((s) => ({ value: s.id, label: `${s.name} (${formatCount(s.rowCount ?? 0)})` }))}
              />
              <Button
                variant="ghost"
                onClick={() => setAudience(blank)}
              >
                <TableProperties /> Start a blank list
              </Button>
            </div>
          )}

          {salesforceTab && needsSignIn && (
            <div className="grid gap-2">
              <p className="text-sm text-muted">{salesforce?.session?.expired ? "Your Salesforce sign-in expired." : `Sign in to load your ${tab === "salesforce-campaign" ? "active campaigns" : "reports"}.`}</p>
              {salesforce?.problem
                ? <p className="text-[13px] text-danger">{salesforce.problem}</p>
                : <Button variant="primary" onClick={signIn}><LogIn /> Sign in with Salesforce</Button>}
            </div>
          )}

          {salesforceTab && !needsSignIn && (
            <div className="grid gap-2">
              <SourceCombobox
                key={tab}
                label={tab === "salesforce-campaign" ? "Search Salesforce campaigns" : "Search Salesforce reports"}
                noun={tab === "salesforce-campaign" ? "campaigns" : "reports"}
                sources={sources}
                loading={listing}
                disabled={loading}
                onPick={(source) => void load(tab, { sourceId: source.id }, source.name)}
              />
              <p className="text-[13px] text-muted">
                {salesforce?.mode === "sample" ? "Sample data. " : ""}{tab === "salesforce-report" ? "Up to 2,000 rows. " : ""}Opt-outs are left out.
              </p>
            </div>
          )}

          {loading && <p role="status" className="mt-2 text-sm text-muted">Loading recipients</p>}
          {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        </div>
      )}
    </section>
  );
}
