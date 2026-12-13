"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export interface SalesforceIdentity {
  displayName: string;
  username: string;
  email: string;
  orgId: string;
  orgName: string;
  isSandbox: boolean;
  instanceUrl: string;
  connectedAt: number;
  expired: boolean;
}

export type SalesforceEnvironment = "production" | "sandbox";

export interface EnvironmentChoice { id: SalesforceEnvironment; label: string; loginUrl: string; ownApp: boolean }

export interface SalesforceStatus {
  /** "sample" means no Salesforce app is set up, so campaigns and reports are sample data. */
  mode: "sample" | "live";
  connected: boolean;
  problem: string | null;
  session: SalesforceIdentity | null;
  environment: SalesforceEnvironment | null;
  environments: EnvironmentChoice[];
}

interface SalesforceConnection {
  status: SalesforceStatus | null;
  refresh: () => Promise<void>;
  signIn: () => void;
  signOut: () => Promise<void>;
  /** Switches Production and Sandbox. Signs out, because the sign-in belongs to one org. */
  setEnvironment: (environment: SalesforceEnvironment) => Promise<void>;
}

const Context = createContext<SalesforceConnection | null>(null);

export const SALESFORCE_CHANGED = "blastline:salesforce-changed";

export function SalesforceConnectionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SalesforceStatus | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/salesforce/status", { cache: "no-store" });
      if (response.ok) setStatus((await response.json()) as SalesforceStatus);
    } catch { /* The last known status stays. */ }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // Sign-in happens on Salesforce's page, so a full navigation is the simplest way there and back.
  const signIn = useCallback(() => { window.location.assign("/api/auth/salesforce/login"); }, []);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/salesforce/logout", { method: "POST" }).catch(() => undefined);
    await refresh();
    window.dispatchEvent(new Event(SALESFORCE_CHANGED));
  }, [refresh]);

  const setEnvironment = useCallback(async (environment: SalesforceEnvironment) => {
    const response = await fetch("/api/auth/salesforce/environment", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ environment }) });
    if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "That environment couldn't be selected.");
    await refresh();
    window.dispatchEvent(new Event(SALESFORCE_CHANGED));
  }, [refresh]);

  return <Context.Provider value={{ status, refresh, signIn, signOut, setEnvironment }}>{children}</Context.Provider>;
}

export function useSalesforce() {
  const value = useContext(Context);
  if (!value) throw new Error("useSalesforce needs SalesforceConnectionProvider.");
  return value;
}

/** "UAT sandbox" or "Production", from what Salesforce reported at sign-in. */
export const orgKind = (session: SalesforceIdentity) => (session.isSandbox ? "Sandbox" : "Production");
