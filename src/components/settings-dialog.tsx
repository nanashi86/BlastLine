"use client";

import { CheckCircle2, CircleAlert, Cloud, LogIn, LogOut, Moon, RotateCcw, Sun, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { applyBrandColors, useBranding } from "@/components/branding-provider";
import { uploadImage } from "@/components/composer/image-file";
import { trimImage } from "@/components/trim-image";
import { orgKind, useSalesforce } from "@/components/salesforce-connection";
import { useTheme } from "@/components/use-theme";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DEFAULT_BRANDING, type BrandColors, type Branding } from "@/lib/branding";
import type { Preferences } from "@/lib/preferences";
import { TIME_ZONES } from "@/lib/schedule/time";
import { cn } from "@/lib/utils";

export type SettingsTab = "branding" | "defaults" | "connections";
type Tab = SettingsTab;

/** A message to show when Settings opens, like the result of a Salesforce sign-in. */
export interface SettingsNotice { tone: "success" | "danger"; text: string }

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "branding", label: "Company branding" },
  { id: "defaults", label: "Defaults" },
  { id: "connections", label: "Connections" },
];

const PRESETS: Array<{ name: string } & BrandColors> = [
  { name: "BlastLine yellow", primaryColor: "#FFD400", secondaryColor: "#F5B400", neutralColor: "#16181D" },
  { name: "BlastLine teal", primaryColor: "#34BFC2", secondaryColor: "#00A19C", neutralColor: "#333333" },
  { name: "Salesforce blue", primaryColor: "#0B5CAB", secondaryColor: "#1B96FF", neutralColor: "#181818" },
];

const COLOR_FIELDS: Array<{ key: keyof BrandColors; label: string; hint: string }> = [
  { key: "primaryColor", label: "Main color", hint: "Buttons, active tabs, highlights" },
  { key: "secondaryColor", label: "Secondary color", hint: "Progress, focus rings, links, icons" },
  { key: "neutralColor", label: "Text gray", hint: "Text and the plane's outline" },
];

const isHex = (value: string) => /^#[0-9a-fA-F]{6}$/.test(value);

async function put<T>(url: string, body: T): Promise<T> {
  const response = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "Those settings were not saved.");
  return data as T;
}

function ColorField({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `brand-${label.replace(/\W/g, "").toLowerCase()}`;
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={`Pick ${label.toLowerCase()}`} className="h-9 w-11 shrink-0 cursor-pointer rounded-md border border-line bg-surface p-1" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <Input id={id} value={text} aria-invalid={!isHex(text)} onChange={(e) => { const next = e.target.value.trim(); setText(next); if (isHex(next)) onChange(next.toUpperCase()); }} />
      </div>
      <p className="text-[13px] text-muted">{hint}</p>
    </div>
  );
}

function BrandingTab({ draft, setDraft, setError }: {
  draft: Branding; setDraft: (update: (current: Branding) => Branding) => void; setError: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const setColors = (colors: Partial<BrandColors>) => {
    setDraft((current) => {
      const next = { ...current, ...colors };
      applyBrandColors(next);
      return next;
    });
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      // Logos often come with wide blank margins, which made them tiny in the header.
      const logoUrl = await uploadImage(await trimImage(file));
      setDraft((current) => ({ ...current, logoUrl }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The logo did not upload.");
    }
  };
  const same = (preset: BrandColors) => COLOR_FIELDS.every(({ key }) => draft[key].toLowerCase() === preset[key].toLowerCase());

  return (
    <div className="grid gap-4">
      <label className="grid gap-1 text-sm font-medium">
        Company name
        <Input value={draft.companyName} onChange={(e) => setDraft((current) => ({ ...current, companyName: e.target.value }))} />
      </label>
      <div className="grid gap-1.5">
        <p className="text-sm font-medium">Logo</p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-16 w-36 items-center justify-center rounded-md border border-line bg-white p-2">
            {draft.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={draft.logoUrl} alt={`${draft.companyName} logo`} className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-xs text-[#6b7280]">No logo</span>
            )}
          </div>
          <Button onClick={() => input.current?.click()}><Upload /> Upload logo</Button>
          {draft.logoUrl && <Button variant="ghost" onClick={() => setDraft((current) => ({ ...current, logoUrl: "" }))}>Remove</Button>}
          <input ref={input} type="file" hidden aria-label="Logo file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        <p className="text-[13px] text-muted">Blank margins are trimmed automatically. A PNG with a transparent background looks best. Shown in the top-right corner.</p>
      </div>
      <div className="grid gap-3">
        <p className="text-sm font-medium">Color theme</p>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <button key={preset.name} type="button" aria-pressed={same(preset)} onClick={() => setColors(preset)}
              className={cn("flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[13px] hover:bg-brand-soft", same(preset) && "border-brand bg-brand-soft")}>
              <span className="flex">
                {COLOR_FIELDS.map(({ key }) => <span key={key} className="-mr-1 size-3.5 rounded-full border border-white" style={{ background: preset[key] }} />)}
              </span>
              <span className="ml-1">{preset.name}</span>
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {COLOR_FIELDS.map(({ key, label, hint }) => (
            <ColorField key={key} label={label} hint={hint} value={draft[key]} onChange={(value) => setColors({ [key]: value })} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-line p-2.5">
          <span className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-on-brand">Button</span>
          <span className="rounded bg-brand-soft px-2 py-1 text-[13px] font-medium">Tinted badge</span>
          <span className="text-sm text-link underline">A link</span>
          <span className="brand-gradient h-1.5 min-w-16 flex-1 rounded-full" />
        </div>
        <p className="text-[13px] text-muted">Button text switches between white and the text gray, whichever is easier to read. Your emails and faxes keep their own design.</p>
      </div>
      <div>
        <Button variant="ghost" onClick={() => { setDraft(() => DEFAULT_BRANDING); applyBrandColors(DEFAULT_BRANDING); }}><RotateCcw /> Use BlastLine defaults</Button>
      </div>
    </div>
  );
}

function AppearanceSetting() {
  const { theme, setTheme } = useTheme();
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-semibold">Appearance</legend>
      <div role="radiogroup" aria-label="Appearance" className="grid w-full max-w-xs grid-cols-2 rounded-md bg-canvas p-0.5">
        {(["light", "dark"] as const).map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={theme === option}
            onClick={() => setTheme(option)}
            className={cn("flex h-8 items-center justify-center gap-1.5 rounded text-sm [&_svg]:size-4", theme === option ? "bg-surface font-medium shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:text-ink")}
          >
            {option === "light" ? <Sun aria-hidden /> : <Moon aria-hidden />} {option === "light" ? "Light" : "Dark"}
          </button>
        ))}
      </div>
      <p className="text-[13px] text-muted">Applies right away, on this browser only. Emails always stay as recipients see them.</p>
    </fieldset>
  );
}

function DefaultsTab({ draft, setDraft }: { draft: Preferences; setDraft: (update: (current: Preferences) => Preferences) => void }) {
  const field = (key: keyof Preferences) => ({ value: draft[key], onChange: (e: { target: { value: string } }) => setDraft((current) => ({ ...current, [key]: e.target.value })) });
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">These fill in new emails, faxes, and schedules. You can still change them on any send.</p>
      <AppearanceSetting />
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold">Email</legend>
        <label className="grid gap-1 text-sm">From name<Input placeholder="Your Company" {...field("senderName")} /></label>
        <label className="grid gap-1 text-sm">From email<Input type="email" placeholder="you@company.com" {...field("senderEmail")} /></label>
      </fieldset>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold">Fax</legend>
        <label className="grid gap-1 text-sm">From name<Input placeholder="Sender or department" {...field("faxFromName")} /></label>
        <label className="grid gap-1 text-sm">Caller ID / Sender Fax #<Input inputMode="tel" placeholder="(800) 555-0100" {...field("callerId")} /></label>
      </fieldset>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold">Scheduling and countdowns</legend>
        <div className="grid gap-1 text-sm">Time zone
          <Select label="Default time zone" value={draft.timeZone} onChange={(timeZone) => setDraft((current) => ({ ...current, timeZone }))} options={TIME_ZONES} />
        </div>
        <label className="grid gap-1 text-sm">Send time<Input type="time" {...field("sendTime")} /></label>
        <p className="text-[13px] text-muted sm:col-span-2">Countdown tags in a Send Immediately blast count days in this time zone.</p>
      </fieldset>
      <div className="rounded-md border border-line p-3 text-sm">
        <p className="font-semibold">Suppression list</p>
        <p className="mt-0.5 text-muted">Unsubscribes and do-not-fax numbers are managed in <Link href="/history" className="text-link underline">Sent history</Link>, under Suppression list. Import your Pardot opt-outs there before the first real send.</p>
      </div>
    </div>
  );
}

interface Connections {
  email: { provider: string; sandbox: boolean; verifiedDomain: string | null };
  fax: { provider: string; problem: string | null };
  salesforce: { live: boolean };
  publicUrl: { value: string; isPublic: boolean };
  postalAddress: boolean;
  unsubscribeSecret: boolean;
  signIn: boolean;
  scheduling: string;
}

const PROVIDERS: Record<string, string> = { mock: "Mock (nothing is sent)", resend: "Resend", ses: "Amazon SES", efax: "eFax", salesforce: "Salesforce fax" };

function Row({ ok, label, value }: { ok: boolean | null; label: string; value: string }) {
  return (
    <li className="flex items-start gap-2 border-b border-line py-2 last:border-0">
      {ok === null ? <span className="mt-0.5 size-4 shrink-0" /> : ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-[#a16207] dark:text-[#f5b84a]" />}
      <span className="w-36 shrink-0 text-sm font-medium">{label}</span>
      <span className="min-w-0 break-words text-sm text-muted">{value}</span>
    </li>
  );
}

/** Sign in, see who is connected, and unlink. One connection is shared by everyone using this copy of BlastLine. */
function SalesforceCard({ notice }: { notice: SettingsNotice | null }) {
  const { status, signIn, signOut, refresh, setEnvironment } = useSalesforce();
  const [busy, setBusy] = useState(false);
  const [switchError, setSwitchError] = useState("");
  useEffect(() => { void refresh(); }, [refresh]);
  if (!status) return null;
  const session = status.session;
  return (
    <section aria-labelledby="salesforce-heading" className="rounded-lg border border-line p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-canvas text-accent-text [&_svg]:size-[18px]"><Cloud aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h3 id="salesforce-heading" className="text-sm font-semibold">Salesforce</h3>
          {status.mode === "sample" && (
            <p className="mt-0.5 text-sm text-muted">Using sample campaigns and reports. Add the External Client App settings to .env.local and restart BlastLine to sign in.</p>
          )}
          {status.mode === "live" && status.problem && <p className="mt-0.5 text-sm text-danger">{status.problem}</p>}
          {status.mode === "live" && !status.problem && status.connected && session && (
            <div className="mt-0.5 text-sm">
              <p className="font-medium">{session.displayName}</p>
              <p className="break-all text-muted">{[session.username, session.orgName].filter(Boolean).join(" · ")}</p>
              <p className="mt-1 inline-block rounded bg-brand-soft px-2 py-0.5 text-[13px] font-medium">{orgKind(session)}</p>
              <p className="mt-2 text-[13px] text-muted">Everyone using BlastLine loads campaigns and reports as this user, and scheduled sends use this sign-in to re-read the list right before sending.</p>
            </div>
          )}
          {status.mode === "live" && !status.problem && !status.connected && (
            <p className="mt-0.5 text-sm text-muted">{session?.expired ? `The sign-in for ${session.displayName} expired. Sign in again to keep loading campaigns and running scheduled sends.` : "Not signed in. Sign in to load live campaigns and reports."}</p>
          )}
          {status.mode === "live" && !status.problem && status.environments.length > 1 && (
            <div className="mt-3">
              <div role="radiogroup" aria-label="Salesforce environment" className="inline-flex rounded-md border border-line p-0.5">
                {status.environments.map((choice) => (
                  <button
                    key={choice.id}
                    type="button"
                    role="radio"
                    aria-checked={status.environment === choice.id}
                    disabled={busy}
                    title={choice.loginUrl}
                    onClick={async () => {
                      if (status.environment === choice.id) return;
                      setBusy(true);
                      setSwitchError("");
                      try { await setEnvironment(choice.id); } catch (cause) { setSwitchError(cause instanceof Error ? cause.message : "That didn't switch."); }
                      setBusy(false);
                    }}
                    className={cn("rounded px-3 py-1 text-[13px]", status.environment === choice.id ? "bg-brand font-medium text-on-brand" : "text-muted hover:text-ink")}
                  >
                    {choice.label}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[12px] text-muted">
                Signs in at {status.environments.find((c) => c.id === status.environment)?.loginUrl.replace(/^https?:\/\//, "")}. Switching signs you out.
                {status.environments.some((c) => !c.ownApp) && ` ${status.environments.filter((c) => !c.ownApp).map((c) => c.label).join(", ")} uses the same app keys, since .env.local has no separate ones for it.`}
              </p>
              {switchError && <p role="alert" className="mt-1 text-[13px] text-danger">{switchError}</p>}
            </div>
          )}
          {notice && <p role={notice.tone === "danger" ? "alert" : "status"} className={cn("mt-2 text-sm", notice.tone === "danger" ? "text-danger" : "text-success")}>{notice.text}</p>}
        </div>
        {status.mode === "live" && !status.problem && (
          status.connected
            ? <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { setBusy(true); await signOut(); setBusy(false); }}><LogOut /> {busy ? "Signing out" : "Sign out"}</Button>
            : <Button size="sm" variant="primary" onClick={signIn}><LogIn /> Sign in with Salesforce</Button>
        )}
      </div>
    </section>
  );
}

function ConnectionsTab({ notice }: { notice: SettingsNotice | null }) {
  const [data, setData] = useState<Connections | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/settings/connections").then((r) => r.json()).then(setData).catch(() => setError("Connections could not be checked."));
  }, []);
  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Checking connections</p>;
  const emailReal = data.email.provider !== "mock";
  return (
    <div className="grid gap-4">
      <SalesforceCard notice={notice} />
      <ul>
        <Row ok={emailReal && !data.email.sandbox} label="Email sending" value={`${PROVIDERS[data.email.provider] ?? data.email.provider}${data.email.sandbox ? ", sandbox only" : ""}${data.email.verifiedDomain ? `, from ${data.email.verifiedDomain}` : ""}`} />
        <Row ok={data.fax.provider !== "mock" && !data.fax.problem} label="Fax sending" value={data.fax.problem ?? PROVIDERS[data.fax.provider] ?? data.fax.provider} />
        <Row ok={data.publicUrl.isPublic} label="Public address" value={data.publicUrl.isPublic ? data.publicUrl.value : "Local only. Unsubscribe links and images need a public address."} />
        <Row ok={data.postalAddress} label="Mailing address" value={data.postalAddress ? "Set" : "Not set. Commercial email needs one in the footer."} />
        <Row ok={data.unsubscribeSecret} label="Unsubscribe links" value={data.unsubscribeSecret ? "Signed with your secret" : "Using the development secret"} />
        <Row ok={data.signIn} label="Sign-in" value={data.signIn ? "Password required" : "Open on this computer only"} />
        <Row ok={null} label="Scheduling" value={data.scheduling} />
      </ul>
      <p className="text-[13px] text-muted">These come from the server's environment settings, such as .env.local, so they can't be changed here. Secret values are never shown.</p>
    </div>
  );
}

export function SettingsDialog({ open, onOpenChange, initialTab = "branding", notice = null }: { open: boolean; onOpenChange: (open: boolean) => void; initialTab?: SettingsTab; notice?: SettingsNotice | null }) {
  const { branding, setBranding, preferences, setPreferences } = useBranding();
  const [tab, setTab] = useState<Tab>("branding");
  const [brandDraft, setBrandDraft] = useState<Branding>(branding);
  const [prefDraft, setPrefDraft] = useState<Preferences>(preferences);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setBrandDraft(branding);
    setPrefDraft(preferences);
    setError("");
    // Only when it opens, so editing a tab doesn't jump back.
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setBrandDraft(branding);
    setPrefDraft(preferences);
  }, [open, branding, preferences]);

  const close = () => {
    applyBrandColors(branding);
    onOpenChange(false);
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const [savedBrand, savedPrefs] = await Promise.all([put("/api/settings/branding", brandDraft), put("/api/settings/preferences", prefDraft)]);
      setBranding(savedBrand);
      setPreferences(savedPrefs);
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Those settings were not saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent className="max-w-2xl gap-0 p-0">
        <div className="border-b border-line px-5 py-4 pr-12">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>These apply to everyone using this copy of BlastLine.</DialogDescription>
        </div>
        <div className="grid min-h-0 flex-1 sm:grid-cols-[180px_1fr]">
          <div role="tablist" aria-label="Settings sections" aria-orientation="vertical" className="flex gap-1 overflow-x-auto border-b border-line p-2 sm:flex-col sm:border-b-0 sm:border-r">
            {TABS.map(({ id, label }) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={cn("whitespace-nowrap rounded-md px-3 py-2 text-left text-sm", tab === id ? "bg-brand-soft font-medium" : "text-muted hover:text-ink")}>
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 overflow-auto p-5">
            {tab === "branding" && <BrandingTab draft={brandDraft} setDraft={(update) => setBrandDraft(update)} setError={setError} />}
            {tab === "defaults" && <DefaultsTab draft={prefDraft} setDraft={(update) => setPrefDraft(update)} />}
            {tab === "connections" && <ConnectionsTab notice={notice} />}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          {error && <p role="alert" className="mr-auto text-sm text-danger">{error}</p>}
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={saving || !brandDraft.companyName.trim()} onClick={() => void save()}>{saving ? "Saving" : "Save settings"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
