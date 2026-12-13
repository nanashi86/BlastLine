"use client";

import { Omega } from "lucide-react";
import { useState } from "react";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

/** Real text characters, so they look right in every inbox. Emoji are left out because each app draws them differently. */
const GROUPS: Array<{ name: string; symbols: Array<[string, string]> }> = [
  { name: "Checkmarks", symbols: [["✓", "check"], ["✔", "heavy check"], ["☑", "checked box"], ["✗", "x cross"], ["✘", "heavy x cross"], ["☐", "empty box"]] },
  { name: "Arrows", symbols: [["→", "right arrow"], ["←", "left arrow"], ["↑", "up arrow"], ["↓", "down arrow"], ["⟶", "long right arrow"], ["➜", "bold right arrow"], ["↗", "up right arrow"], ["↘", "down right arrow"], ["⇒", "double right arrow"], ["▶", "play triangle arrow"]] },
  { name: "Bullets & shapes", symbols: [["•", "bullet dot"], ["◦", "hollow bullet"], ["▪", "small square"], ["■", "square"], ["□", "hollow square"], ["●", "circle dot"], ["○", "hollow circle"], ["◆", "diamond"], ["★", "star"], ["☆", "hollow star"]] },
  { name: "Punctuation", symbols: [["–", "en dash"], ["—", "em dash"], ["…", "ellipsis"], ["·", "middle dot"], ["°", "degree"], ["©", "copyright"], ["®", "registered"], ["™", "trademark"], ["§", "section"], ["¶", "paragraph pilcrow"], ["«", "left quote"], ["»", "right quote"]] },
  { name: "Math & money", symbols: [["±", "plus minus"], ["×", "times multiply"], ["÷", "divide"], ["≈", "approximately"], ["≠", "not equal"], ["≤", "less or equal"], ["≥", "greater or equal"], ["½", "half"], ["¼", "quarter"], ["$", "dollar"], ["€", "euro"], ["£", "pound"], ["¢", "cent"]] },
];

const RECENT_KEY = "blastline-recent-symbols";
const readRecent = (): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
};

function SymbolCell({ symbol, label, onPick }: { symbol: string; label: string; onPick: (symbol: string) => void }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={`Insert ${label}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(symbol)}
      className="grid h-7 place-items-center rounded text-base hover:bg-brand-soft focus-visible:bg-brand-soft"
    >
      {symbol}
    </button>
  );
}

/** One toolbar button that opens a searchable panel of checkmarks, arrows, and other symbols. */
export function SymbolPicker({ onInsert, buttonClassName }: { onInsert: (symbol: string) => void; buttonClassName: (open: boolean) => string }) {
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const needle = query.trim().toLowerCase();
  const groups = GROUPS.map((group) => ({
    ...group,
    symbols: needle ? group.symbols.filter(([symbol, label]) => label.includes(needle) || group.name.toLowerCase().includes(needle) || symbol === needle) : group.symbols,
  })).filter((group) => group.symbols.length > 0);
  const labelOf = (symbol: string) => GROUPS.flatMap((group) => group.symbols).find(([value]) => value === symbol)?.[1] ?? symbol;

  return (
    <Menu
      align="right"
      className="w-[300px] p-3"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          aria-label="Symbols"
          title="Symbols, like checkmarks and arrows"
          aria-expanded={open}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { if (!open) { setQuery(""); setRecent(readRecent()); } toggle(); }}
          className={buttonClassName(open)}
        >
          <Omega />
        </button>
      )}
    >
      {(close) => {
        const pick = (symbol: string) => {
          onInsert(symbol);
          const next = [symbol, ...readRecent().filter((item) => item !== symbol)].slice(0, 8);
          try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* Recent symbols are a convenience only. */ }
          close();
        };
        return (
          <div className="grid gap-1">
            <input
              aria-label="Search symbols"
              placeholder={'Search, like "check" or "arrow"'}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 rounded-md border border-line px-2.5 text-[13px] outline-none focus:border-brand"
            />
            <div className="max-h-[300px] overflow-auto">
              {groups.map((group) => (
                <div key={group.name}>
                  <p className="mb-0.5 mt-2 text-xs text-muted">{group.name}</p>
                  <div className="grid grid-cols-10 gap-0.5">
                    {group.symbols.map(([symbol, label]) => <SymbolCell key={symbol} symbol={symbol} label={label} onPick={pick} />)}
                  </div>
                </div>
              ))}
              {groups.length === 0 && <p className="py-4 text-center text-[13px] text-muted">No symbols match.</p>}
            </div>
            {recent.length > 0 && !needle && (
              <div className={cn("mt-1 flex items-center gap-1 border-t border-line pt-2")}>
                <span className="mr-1 text-xs text-muted">Recently used</span>
                {recent.map((symbol) => <SymbolCell key={symbol} symbol={symbol} label={labelOf(symbol)} onPick={pick} />)}
              </div>
            )}
          </div>
        );
      }}
    </Menu>
  );
}
