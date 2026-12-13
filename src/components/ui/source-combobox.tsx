"use client";

import { Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { filterSources } from "@/lib/source-filter";
import { cn } from "@/lib/utils";

export interface ComboboxSource {
  id: string;
  name: string;
  description?: string;
  badges?: string[];
}

/** How long typing pauses before the list filters. Short enough to feel instant. */
export const SEARCH_DEBOUNCE_MS = 120;

/**
 * A search box with the matching items listed right under it. Arrow keys move,
 * Enter picks, Escape clears. Filtering happens in the browser, so it's instant
 * even with a few hundred campaigns.
 */
export function SourceCombobox({ sources, onPick, label, noun, loading = false, disabled = false }: {
  sources: ComboboxSource[];
  onPick: (source: ComboboxSource) => void;
  /** Accessible name for the search box, like "Search Salesforce campaigns". */
  label: string;
  /** Plural, for messages: "campaigns", "reports". */
  noun: string;
  loading?: boolean;
  disabled?: boolean;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const matches = useMemo(() => filterSources(sources, query), [sources, query]);
  useEffect(() => setActive(0), [query, sources]);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const clear = () => { setText(""); setQuery(""); input.current?.focus(); };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      // Typing then pressing a key right away should act on the latest text.
      if (text !== query) setQuery(text);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (matches.length ? (current + step + matches.length) % matches.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const current = text === query ? matches : filterSources(sources, text);
      const pick = current[text === query ? active : 0];
      if (pick) onPick(pick);
    } else if (event.key === "Escape" && text) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    }
  };

  const listId = `${id}-list`;
  const activeId = matches[active] ? `${id}-opt-${matches[active].id}` : undefined;
  const busy = loading && !sources.length;

  return (
    <div className="grid gap-1.5">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled || busy}
          value={text}
          placeholder={busy ? "Loading from Salesforce" : `Search ${sources.length.toLocaleString("en-US")} ${noun}`}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          className="h-9 w-full rounded-md border border-line bg-surface pl-8 pr-8 text-sm outline-none placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/25 disabled:opacity-60"
        />
        {text && (
          <button type="button" aria-label="Clear search" onClick={clear} className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-muted hover:bg-canvas hover:text-ink">
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
      <ul
        ref={list}
        id={listId}
        role="listbox"
        aria-label={label.replace(/^Search /, "")}
        className="max-h-64 overflow-y-auto rounded-md border border-line bg-surface p-1"
      >
        {busy && <li className="px-2.5 py-3 text-sm text-muted">Loading {noun}</li>}
        {!busy && !matches.length && (
          <li role="presentation" className="px-2.5 py-3 text-sm text-muted">
            {sources.length ? `No matching ${noun} found.` : `No ${noun} found.`}
          </li>
        )}
        {matches.map((source, index) => (
          <li
            key={source.id}
            id={`${id}-opt-${source.id}`}
            data-index={index}
            role="option"
            aria-selected={index === active}
            onMouseMove={() => setActive(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(source)}
            className={cn("cursor-pointer rounded px-2.5 py-2", index === active && "bg-canvas")}
          >
            <span className="block text-sm leading-snug">{source.name}</span>
            {(source.description || source.badges?.length) ? (
              <span className="mt-1 flex flex-wrap items-center gap-1">
                {source.badges?.map((badge) => (
                  <span key={badge} className="rounded bg-brand-soft px-1.5 py-px text-[12px] font-medium leading-5">{badge}</span>
                ))}
                {source.description && <span className="truncate text-[12px] text-muted">{source.description}</span>}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {query && matches.length > 0 && (
        <p aria-live="polite" className="text-[12px] text-muted">{matches.length.toLocaleString("en-US")} of {sources.length.toLocaleString("en-US")} {noun}</p>
      )}
    </div>
  );
}
