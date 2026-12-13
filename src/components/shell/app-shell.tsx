"use client";

import { ChartColumn, CircleHelp, History, PanelLeftClose, Settings, SquarePen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Brand } from "@/components/brand";
import { SalesforceConnectionProvider } from "@/components/salesforce-connection";
import { SettingsDialog, type SettingsNotice, type SettingsTab } from "@/components/settings-dialog";
import { cn } from "@/lib/utils";

const SIDEBAR_KEY = "blastline-sidebar";

interface Shell {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  /** Opens Settings, optionally on one tab. Click handlers can pass their event; it's ignored. */
  openSettings: (tab?: SettingsTab | unknown) => void;
}

const SETTINGS_TABS: SettingsTab[] = ["branding", "defaults", "connections"];

const ShellContext = createContext<Shell | null>(null);

export function useShell() {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell needs AppShell.");
  return value;
}

const NAV = [
  { href: "/", label: "Compose", icon: SquarePen },
  { href: "/history", label: "History", icon: History },
  { href: "/analytics", label: "Analytics", icon: ChartColumn },
];

function NavLink({ href, label, icon: Icon, active, onNavigate }: { href: string; label: string; icon: typeof History; active: boolean; onNavigate: () => void }) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-10 items-center gap-3 rounded-md px-3 text-[15px] [&_svg]:size-[18px]",
        active ? "bg-brand font-medium text-on-brand" : "text-white/75 hover:bg-white/10 hover:text-white",
      )}
    >
      <Icon aria-hidden /> {label}
    </Link>
  );
}

function Sidebar({ onClose, onSettings, onNavigate }: { onClose: () => void; onSettings: () => void; onNavigate: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex h-full flex-col bg-sidebar px-3 pb-4 pt-3">
      <div className="mb-5 flex h-11 items-center justify-between pl-2">
        <Link href="/" onClick={onNavigate} aria-label="BlastLine home"><Brand tone="light" /></Link>
        <button type="button" aria-label="Hide sidebar" title="Hide sidebar" onClick={onClose} className="grid size-8 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white [&_svg]:size-[18px]">
          <PanelLeftClose aria-hidden />
        </button>
      </div>
      <div className="grid gap-1">
        {NAV.map((item) => <NavLink key={item.href} {...item} active={pathname === item.href} onNavigate={onNavigate} />)}
        <button type="button" onClick={onSettings} className="flex h-10 items-center gap-3 rounded-md px-3 text-[15px] text-white/75 hover:bg-white/10 hover:text-white [&_svg]:size-[18px]">
          <Settings aria-hidden /> Settings
        </button>
      </div>
      <div className="mt-auto border-t border-white/10 pt-3">
        <NavLink href="/help" label="Help & Support" icon={CircleHelp} active={pathname === "/help"} onNavigate={onNavigate} />
      </div>
    </nav>
  );
}

/** The charcoal sidebar plus the page. Hiding the sidebar moves the BlastLine mark into the header. */
export function AppShell({ children }: { children: ReactNode }) {
  const [sidebarOpen, setOpenState] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("branding");
  const [notice, setNotice] = useState<SettingsNotice | null>(null);
  const [narrow, setNarrow] = useState(false);

  const openSettings = useCallback((tab?: SettingsTab | unknown) => {
    setSettingsTab(SETTINGS_TABS.includes(tab as SettingsTab) ? (tab as SettingsTab) : "branding");
    setNotice(null);
    setSettingsOpen(true);
  }, []);

  // Salesforce sends people back to /?salesforce=connected (or =error), so Settings opens on Connections with the result.
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("salesforce");
    if (!result) return;
    const message = url.searchParams.get("message");
    url.searchParams.delete("salesforce");
    url.searchParams.delete("message");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    setSettingsTab("connections");
    setNotice(result === "connected" ? { tone: "success", text: "Salesforce is connected." } : { tone: "danger", text: message || "Salesforce sign-in didn't finish." });
    setSettingsOpen(true);
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1023px)");
    const apply = () => {
      setNarrow(query.matches);
      let saved: string | null = null;
      try { saved = localStorage.getItem(SIDEBAR_KEY); } catch { /* Defaults are fine. */ }
      // On small screens the sidebar opens over the page, so it starts hidden.
      setOpenState(query.matches ? false : saved !== "closed");
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  const setSidebarOpen = useCallback((open: boolean) => {
    setOpenState(open);
    if (!narrow) {
      try { localStorage.setItem(SIDEBAR_KEY, open ? "open" : "closed"); } catch { /* The choice lasts for this page. */ }
    }
  }, [narrow]);

  const closeIfNarrow = () => { if (narrow) setOpenState(false); };

  return (
    <SalesforceConnectionProvider>
    <ShellContext.Provider value={{ sidebarOpen, setSidebarOpen, openSettings }}>
      <div className="flex min-h-dvh">
        {sidebarOpen && (
          <>
            {narrow && <button type="button" aria-label="Close menu" className="fixed inset-0 z-40 bg-black/30" onClick={() => setOpenState(false)} />}
            <div className={cn("w-[220px] shrink-0", narrow ? "fixed inset-y-0 left-0 z-50" : "sticky top-0 h-dvh")}>
              <Sidebar onClose={() => setSidebarOpen(false)} onSettings={() => { closeIfNarrow(); openSettings(); }} onNavigate={closeIfNarrow} />
            </div>
          </>
        )}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} initialTab={settingsTab} notice={notice} />
    </ShellContext.Provider>
    </SalesforceConnectionProvider>
  );
}
