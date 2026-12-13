"use client";

import { CircleHelp, Cloud, LogIn, LogOut, Moon, PanelLeftOpen, Settings, Sun, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Brand, CompanyLogo } from "@/components/brand";
import { usePreferences } from "@/components/branding-provider";
import { orgKind, useSalesforce } from "@/components/salesforce-connection";
import { useShell } from "@/components/shell/app-shell";
import { useTheme } from "@/components/use-theme";
import { Menu, MenuItem } from "@/components/ui/menu";

const initials = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase()).join("");

/** Shows who is signed in to Salesforce. Without a sign-in, the initials come from the default From name. */
function UserMenu() {
  const preferences = usePreferences();
  const { openSettings } = useShell();
  const router = useRouter();
  const { theme, toggle: toggleTheme } = useTheme();
  const { status, signIn, signOut } = useSalesforce();
  const session = status?.connected ? status.session : null;
  const name = session?.displayName || preferences.senderName;
  const letters = initials(name);
  return (
    <Menu
      align="right"
      trigger={({ open, toggle }) => (
        <button type="button" aria-label="Account menu" title={session ? `Signed in to Salesforce as ${session.displayName}` : undefined} aria-expanded={open} onClick={toggle} className="grid size-9 place-items-center rounded-full bg-brand text-sm font-semibold text-on-brand hover:bg-brand-strong [&_svg]:size-[18px]">
          {letters || <UserRound aria-hidden />}
        </button>
      )}
    >
      {(close) => (
        <>
          {session ? (
            <div className="mb-1 border-b border-line px-2 pb-2 pt-1">
              <p className="text-sm font-medium">{session.displayName}</p>
              <p className="max-w-[240px] truncate text-[13px] text-muted" title={session.username}>{session.username}</p>
              <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted [&_svg]:size-3.5 [&_svg]:text-success"><Cloud aria-hidden /> Salesforce · {orgKind(session)}</p>
            </div>
          ) : (
            name && <p className="px-2 pb-1.5 pt-1 text-[13px] text-muted">{name}</p>
          )}
          {status?.mode === "live" && !status.problem && (
            status.connected
              ? <MenuItem onSelect={() => { close(); void signOut(); }}><LogOut aria-hidden /> Sign out</MenuItem>
              : <MenuItem onSelect={() => { close(); signIn(); }}><LogIn aria-hidden /> Sign in with Salesforce</MenuItem>
          )}
          <MenuItem onSelect={() => { close(); openSettings(); }}><Settings aria-hidden /> Settings</MenuItem>
          <MenuItem onSelect={() => { close(); toggleTheme(); }}>{theme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />} {theme === "dark" ? "Light mode" : "Dark mode"}</MenuItem>
          <MenuItem onSelect={() => { close(); router.push("/help"); }}><CircleHelp aria-hidden /> Help &amp; Support</MenuItem>
        </>
      )}
    </Menu>
  );
}

/** Mode and status on the left, page actions, company logo, and the account menu on the right. */
export function AppHeader({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  const { sidebarOpen, setSidebarOpen } = useShell();
  return (
    <div className="flex min-h-[60px] items-center gap-3 px-4 py-2">
      {!sidebarOpen && (
        <>
          <button type="button" aria-label="Show sidebar" title="Show sidebar" onClick={() => setSidebarOpen(true)} className="grid size-8 place-items-center rounded-md text-muted hover:bg-canvas hover:text-ink [&_svg]:size-[18px]">
            <PanelLeftOpen aria-hidden />
          </button>
          <Brand />
        </>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">{children}</div>
      {actions}
      <CompanyLogo className="hidden h-8 sm:block" />
      <UserMenu />
    </div>
  );
}
