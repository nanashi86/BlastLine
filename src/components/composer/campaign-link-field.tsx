"use client";

import { Cloud, LogIn, Tag, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SALESFORCE_CHANGED, useSalesforce } from "@/components/salesforce-connection";
import { SEARCH_DEBOUNCE_MS } from "@/components/ui/source-combobox";
import { filterSources } from "@/lib/source-filter";
import { cn } from "@/lib/utils";

export interface CampaignLink {
  /** Shown in History. The Salesforce campaign's name when linked, or any label typed in. */
  campaignName: string;
  /** Set when the send is linked to a Salesforce Campaign for write-back. */
  salesforceCampaignId?: string;
}

interface CampaignOption { id: string; name: string; badges?: string[] }

export const LINK_HINT = "Optional: Link send to a Salesforce Campaign for tracking";

/**
 * The Campaign field. Search and pick a Salesforce Campaign to link the send,
 * so its members get "Sent" written back when it finishes. Typing a name that
 * isn't a campaign still works as a plain label for History, like before.
 */
export function CampaignLinkField({ id, value, onChange, disabled, className }: {
  id: string;
  value: CampaignLink;
  onChange: (value: CampaignLink) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { status, signIn } = useSalesforce();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [campaigns, setCampaigns] = useState<CampaignOption[] | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = `${useId()}-campaigns`;
  const linked = Boolean(value.salesforceCampaignId);
  const canList = status ? status.mode === "sample" || status.connected : false;

  useEffect(() => {
    const bump = () => { setCampaigns(null); setVersion((v) => v + 1); };
    window.addEventListener(SALESFORCE_CHANGED, bump);
    return () => window.removeEventListener(SALESFORCE_CHANGED, bump);
  }, []);

  // Campaigns load the first time the field opens, so the compose screen never waits on Salesforce.
  useEffect(() => {
    if (!open || campaigns || !canList) return;
    let stale = false;
    setError("");
    fetch("/api/recipients/sources?provider=salesforce-campaign")
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { sources?: CampaignOption[]; error?: string };
        if (!response.ok) throw new Error(data.error ?? "Campaigns couldn't be loaded.");
        if (!stale) setCampaigns(data.sources ?? []);
      })
      .catch((cause: Error) => { if (!stale) setError(cause.message); });
    return () => { stale = true; };
  }, [open, campaigns, canList, version]);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const matches = useMemo(() => filterSources(campaigns ?? [], query).slice(0, 100), [campaigns, query]);
  const label = text.trim();
  const exact = matches.some((m) => m.name.toLowerCase() === label.toLowerCase());
  const options: Array<{ kind: "campaign"; campaign: CampaignOption } | { kind: "label" }> = [
    ...matches.map((campaign) => ({ kind: "campaign" as const, campaign })),
    ...(label && !exact ? [{ kind: "label" as const }] : []),
  ];
  useEffect(() => setActive(0), [query, campaigns]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const choose = (option: (typeof options)[number] | undefined) => {
    if (!option) return;
    if (option.kind === "campaign") onChange({ campaignName: option.campaign.name, salesforceCampaignId: option.campaign.id });
    else onChange({ campaignName: label });
    setText("");
    setQuery("");
    setOpen(false);
  };

  const startEditing = () => {
    if (disabled) return;
    // A plain label becomes the search text, so it can be edited or turned into a link.
    if (!linked) setText(value.campaignName);
    setOpen(true);
    setTimeout(() => input.current?.focus(), 0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (text !== query) setQuery(text);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (options.length ? (current + step + options.length) % options.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (text !== query) {
        const fresh = filterSources(campaigns ?? [], text);
        choose(fresh[0] ? { kind: "campaign", campaign: fresh[0] } : label ? { kind: "label" } : undefined);
      } else {
        choose(options[active]);
      }
      if (!label && !options.length) { onChange({ campaignName: "" }); setOpen(false); }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setText("");
      setOpen(false);
    }
  };

  const clear = () => {
    onChange({ campaignName: "" });
    setText("");
    setOpen(false);
  };

  if (!open && (linked || value.campaignName)) {
    return (
      <div className={cn("flex min-w-0 items-center gap-1", className)}>
        <button
          type="button"
          id={id}
          disabled={disabled}
          onClick={startEditing}
          title={linked ? "Linked Salesforce campaign. Members are marked Sent after the send." : "Label only, not linked to Salesforce"}
          className="flex min-w-0 items-center gap-1.5 rounded-md bg-brand-soft px-2 py-1 text-left text-sm hover:bg-brand-muted disabled:opacity-60 [&_svg]:size-3.5 [&_svg]:shrink-0"
        >
          {linked ? <Cloud aria-hidden className="text-accent-text" /> : <Tag aria-hidden className="text-muted" />}
          <span className="truncate">{value.campaignName}</span>
          <span className="sr-only">{linked ? ", linked Salesforce Campaign. Change" : ", label only. Change"}</span>
        </button>
        {!disabled && (
          <button type="button" aria-label={linked ? "Unlink campaign" : "Clear campaign"} title={linked ? "Unlink" : "Clear"} onClick={clear} className="grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-canvas hover:text-ink">
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
    );
  }

  const activeId = options[active] ? `${listId}-${active}` : undefined;
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <div className="relative flex items-center">
        <input
          ref={input}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? activeId : undefined}
          aria-describedby={`${listId}-hint`}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={text}
          placeholder="Optional"
          title={LINK_HINT}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(event) => { setText(event.target.value); setOpen(true); }}
          onKeyDown={onKeyDown}
          className="h-9 w-full min-w-0 border-0 bg-transparent px-0 pr-6 text-sm outline-none placeholder:text-muted disabled:opacity-60"
        />
        {text && (
          <button type="button" aria-label="Clear search" onMouseDown={(e) => e.preventDefault()} onClick={() => { setText(""); setQuery(""); input.current?.focus(); }} className="absolute right-0 grid size-6 place-items-center rounded text-muted hover:bg-canvas hover:text-ink">
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
      <p id={`${listId}-hint`} className="sr-only">{LINK_HINT}</p>
      {open && (
        <div onMouseDown={(e) => e.preventDefault()} className="absolute right-0 top-full z-30 mt-1 w-[min(360px,90vw)] rounded-md border border-line bg-surface shadow-[0_8px_24px_rgb(22_24_29/0.14)]">
          {status && !canList && (
            <div className="grid gap-2 border-b border-line px-3 py-2.5 text-sm">
              <p className="text-muted">{status.problem ?? "Sign in to link a Salesforce campaign."}</p>
              {!status.problem && <button type="button" onClick={signIn} className="flex items-center gap-1.5 text-link underline [&_svg]:size-3.5"><LogIn aria-hidden /> Sign in with Salesforce</button>}
            </div>
          )}
          <ul ref={list} id={listId} role="listbox" aria-label="Salesforce campaigns" className="max-h-64 overflow-y-auto p-1">
            {canList && !campaigns && !error && <li className="px-2.5 py-2 text-sm text-muted">Loading campaigns</li>}
            {error && <li className="px-2.5 py-2 text-sm text-danger">{error}</li>}
            {canList && campaigns && !matches.length && !label && <li role="presentation" className="px-2.5 py-2 text-sm text-muted">No matching campaigns found.</li>}
            {options.map((option, index) => (
              <li
                key={option.kind === "campaign" ? option.campaign.id : "__label"}
                id={`${listId}-${index}`}
                data-index={index}
                role="option"
                aria-selected={index === active}
                onMouseMove={() => setActive(index)}
                onClick={() => choose(option)}
                className={cn("cursor-pointer rounded px-2.5 py-2", index === active && "bg-canvas", option.kind === "label" && "border-t border-line")}
              >
                {option.kind === "campaign" ? (
                  <>
                    <span className="block text-sm leading-snug">{option.campaign.name}</span>
                    {option.campaign.badges?.length ? (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {option.campaign.badges.map((badge) => <span key={badge} className="rounded bg-brand-soft px-1.5 py-px text-[12px] font-medium leading-5">{badge}</span>)}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="flex items-center gap-1.5 text-sm [&_svg]:size-3.5 [&_svg]:text-muted">
                    <Tag aria-hidden /> Use &ldquo;{label}&rdquo; as a label
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * When the recipients come from a Salesforce Campaign, links the send to that
 * same campaign. It only fills an empty Campaign field, or one it filled
 * itself, so a campaign someone picked or cleared on purpose stays as it is.
 */
export function useAutoLinkCampaign({ source, label, current, ready, apply }: {
  source: { kind: string; sourceId: string } | undefined;
  label: string | undefined;
  current: CampaignLink;
  ready: boolean;
  apply: (value: CampaignLink) => void;
}) {
  const lastSource = useRef<string | null | undefined>(undefined);
  const autoLinked = useRef<string | null>(null);
  const key = source?.kind === "salesforce-campaign" ? source.sourceId : null;
  useEffect(() => {
    if (!ready) return;
    // The first audience seen is the one restored from the last visit. Its link was already decided.
    if (lastSource.current === undefined) {
      lastSource.current = key;
      if (key && current.salesforceCampaignId === key) autoLinked.current = key;
      return;
    }
    if (key === lastSource.current) return;
    lastSource.current = key;
    if (!key || !label) return;
    const untouched = (!current.campaignName && !current.salesforceCampaignId) || (autoLinked.current !== null && current.salesforceCampaignId === autoLinked.current);
    if (!untouched) return;
    autoLinked.current = key;
    apply({ campaignName: label, salesforceCampaignId: key });
  }, [key, label, ready, current.campaignName, current.salesforceCampaignId, apply]);
}
