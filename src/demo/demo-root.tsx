"use client";

import { FlaskConical, RotateCcw, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { applyBrandColors, BrandingProvider } from "@/components/branding-provider";
import type { Branding } from "@/lib/branding";
import type { Preferences } from "@/lib/preferences";

const REPO = "https://github.com/nanashi86/BlastLine";

/** Saves a download link's file through the demo backend, since plain links skip it. */
async function download(href: string) {
  const response = await fetch(href);
  const blob = await response.blob();
  const name = /filename="?([^";]+)"?/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "blastline-export.csv";
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function DemoBadge({ onReset }: { onReset: () => void }) {
  const [open, setOpen] = useState(true);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="fixed bottom-4 right-4 z-40 flex items-center gap-1.5 rounded-full bg-[#16181D] px-3 py-1.5 text-[13px] font-medium text-white shadow-lg [&_svg]:size-3.5">
        <FlaskConical aria-hidden /> Demo
      </button>
    );
  }
  return (
    <div role="note" className="fixed bottom-4 right-4 z-40 w-[300px] rounded-lg bg-[#16181D] p-3.5 text-[13px] leading-snug text-white shadow-xl">
      <div className="flex items-start gap-2">
        <FlaskConical aria-hidden className="mt-0.5 size-4 shrink-0 text-[#FFD400]" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">You&apos;re in the demo</p>
          <p className="mt-1 text-white/75">Everything runs in your browser. Emails and faxes are simulated, and Salesforce uses sample data, so try anything.</p>
          <div className="mt-2.5 flex items-center gap-3">
            <a href={REPO} target="_blank" rel="noreferrer" className="font-medium text-[#FFD400] underline underline-offset-2">View the code</a>
            <button type="button" onClick={onReset} className="flex items-center gap-1 text-white/75 hover:text-white [&_svg]:size-3.5"><RotateCcw aria-hidden /> Reset demo</button>
          </div>
        </div>
        <button type="button" aria-label="Hide demo note" onClick={() => setOpen(false)} className="grid size-6 place-items-center rounded text-white/60 hover:bg-white/10 hover:text-white [&_svg]:size-3.5">
          <X aria-hidden />
        </button>
      </div>
    </div>
  );
}

/**
 * Demo only: starts the in-browser backend, then renders the app with the
 * branding and preferences saved in this browser.
 */
export function DemoRoot({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ branding: Branding; preferences: Preferences } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!("serviceWorker" in navigator)) throw new Error("This browser can't run the demo. Try a current Chrome, Edge, Firefox or Safari.");
      const backend = await import("./backend");
      await backend.startDemoBackend();
      const [branding, preferences] = await Promise.all([
        fetch("/api/settings/branding").then((r) => r.json()),
        fetch("/api/settings/preferences").then((r) => r.json()),
      ]);
      if (!alive) return;
      applyBrandColors(branding);
      setState({ branding, preferences });
    })().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "The demo couldn't start."));

    // Plain download links go around the demo backend, so they're fetched here instead.
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href^='/api/']") as HTMLAnchorElement | null;
      if (!link) return;
      event.preventDefault();
      void download(link.getAttribute("href")!);
    };
    document.addEventListener("click", onClick);
    return () => { alive = false; document.removeEventListener("click", onClick); };
  }, []);

  const reset = async () => {
    const backend = await import("./backend");
    for (const key of Object.keys(localStorage)) if (key.startsWith("blastline")) localStorage.removeItem(key);
    await backend.resetDemo();
  };

  if (error) {
    return <div className="grid min-h-dvh place-items-center p-6 text-center text-sm"><p>{error}</p></div>;
  }
  if (!state) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <div className="flex items-center gap-2 text-sm text-[#6b7280]">
          <span className="size-2 animate-pulse rounded-full bg-[#FFD400]" /> Starting the BlastLine demo
        </div>
      </div>
    );
  }
  return (
    <BrandingProvider initial={state.branding} initialPreferences={state.preferences}>
      {children}
      <DemoBadge onReset={() => void reset()} />
    </BrandingProvider>
  );
}
