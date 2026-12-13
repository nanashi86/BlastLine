"use client";

import { Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/components/composer/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn, formatCount, plural } from "@/lib/utils";

interface Entry {
  value: string;
  reason: string;
  createdAt: number;
}

const SOURCES = [
  { id: "email", label: "Email", url: "/api/suppressions", placeholder: "name@company.com" },
  { id: "fax", label: "Fax", url: "/api/fax/suppressions", placeholder: "(214) 555-2000" },
];
const VISIBLE = 300;

const REASONS: Record<string, string> = {
  unsubscribed: "Unsubscribed",
  imported: "Imported",
  manual: "Added by hand",
  bounced: "Bounced",
  complained: "Spam complaint",
};

export function SuppressionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [sourceId, setSourceId] = useState("email");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [query, setQuery] = useState("");
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const source = SOURCES.find((item) => item.id === sourceId) ?? SOURCES[0];

  const refresh = useCallback(async () => {
    setEntries((await api<{ entries: Entry[] }>(source.url)).entries);
  }, [source.url]);

  useEffect(() => {
    if (open) void refresh().catch(() => {});
  }, [open, refresh]);

  const add = async () => {
    setMessage("");
    try {
      await api(source.url, { value });
      setValue("");
      await refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "That wasn't added.");
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const response = await fetch(source.url, { method: "POST", headers: { "Content-Type": "text/csv" }, body: await file.text() });
    const data = await response.json();
    setMessage(response.ok ? `Imported ${formatCount(data.imported)}.` : data.error);
    await refresh();
  };

  const remove = async (entry: Entry) => {
    await fetch(`${source.url}?value=${encodeURIComponent(entry.value)}`, { method: "DELETE" });
    await refresh();
  };

  const needle = query.trim().toLowerCase();
  const shown = entries.filter((entry) => entry.value.includes(needle));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl gap-3 p-5">
        <div className="grid gap-0.5 pr-8">
          <DialogTitle>Suppression list</DialogTitle>
          <DialogDescription>BlastLine never sends to anyone listed here.</DialogDescription>
        </div>
        <div className="flex gap-1">
          {SOURCES.map(({ id, label }) => (
            <Button key={id} size="sm" variant={id === sourceId ? "primary" : "ghost"} aria-pressed={id === sourceId} onClick={() => { setSourceId(id); setMessage(""); }}>{label}</Button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <Input aria-label="Add to suppression list" placeholder={source.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
          <Button type="submit" variant="primary" disabled={!value.trim()}>Add</Button>
          <Button onClick={() => input.current?.click()}><Upload /> Import CSV</Button>
          <input ref={input} type="file" hidden aria-label="Suppression CSV" accept=".csv,text/csv" onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = ""; }} />
        </form>
        {message && <p role="status" className="text-sm text-muted">{message}</p>}
        <div className="flex items-center justify-between gap-3">
          <p className="shrink-0 text-sm font-medium">{plural(entries.length, "entry", "entries")}</p>
          <Input aria-label="Search suppression list" className="h-8 max-w-56" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <ul className={cn("grid max-h-[40dvh] overflow-auto", shown.length === 0 && "hidden")}>
          {shown.slice(0, VISIBLE).map((entry) => (
            <li key={entry.value} className="flex items-center justify-between gap-2 border-b border-line py-1.5 text-sm last:border-0">
              <span className="min-w-0 truncate" title={entry.value}>{entry.value}</span>
              <span className="ml-auto shrink-0 text-[13px] text-muted">{REASONS[entry.reason] ?? entry.reason}</span>
              {/* A recipient's own unsubscribe can't be undone from here. */}
              {entry.reason !== "unsubscribed" && <Button size="sm" variant="ghost" onClick={() => void remove(entry)}>Remove</Button>}
            </li>
          ))}
        </ul>
        {shown.length === 0 && <p className="py-3 text-sm text-muted">{needle ? "No matches." : "Nobody is suppressed yet."}</p>}
      </DialogContent>
    </Dialog>
  );
}
