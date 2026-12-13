"use client";

import { Mail, Printer } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export type WorkspaceMode = "email" | "fax";

const MODE_KEY = "blastline-mode";
const MODES: Array<{ id: WorkspaceMode; label: string; icon: typeof Mail }> = [
  { id: "email", label: "Email", icon: Mail },
  { id: "fax", label: "Fax", icon: Printer },
];

/** The current mode, remembered across pages and reloads. */
export function useWorkspaceMode() {
  const [mode, setModeState] = useState<WorkspaceMode>("email");

  useEffect(() => {
    try {
      if (localStorage.getItem(MODE_KEY) === "fax") setModeState("fax");
    } catch {
      // Without storage the app simply opens in email mode.
    }
  }, []);

  const setMode = useCallback((next: WorkspaceMode) => {
    setModeState(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // The switch still works for this page.
    }
  }, []);

  return [mode, setMode] as const;
}

export function ModeSwitch({ mode, onChange }: { mode: WorkspaceMode; onChange: (mode: WorkspaceMode) => void }) {
  return (
    <div role="group" aria-label="Workspace" className="flex rounded-md bg-canvas p-0.5">
      {MODES.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={mode === id}
          onClick={() => onChange(id)}
          className={cn(
            "flex h-8 items-center gap-1.5 whitespace-nowrap rounded px-3 text-sm [&_svg]:size-4",
            mode === id ? "bg-brand font-medium text-on-brand" : "text-muted hover:text-ink",
          )}
        >
          <Icon aria-hidden /> {label}
        </button>
      ))}
    </div>
  );
}
