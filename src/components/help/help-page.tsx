"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppHeader } from "@/components/app-header";
import { AppShell, useShell } from "@/components/shell/app-shell";

function Topic({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="group border-b border-line" open={open}>
      <summary className="flex cursor-pointer list-none items-center justify-between py-3.5 text-[15px] font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden className="size-4 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-2 pb-4 text-sm leading-relaxed text-ink">{children}</div>
    </details>
  );
}

function HelpContent() {
  const { openSettings } = useShell();
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-surface"><AppHeader>{null}</AppHeader></header>
      <main className="mx-auto max-w-[760px] px-4 pb-12 pt-4">
        <h1 className="text-xl font-semibold">Help &amp; Support</h1>
        <p className="pb-4 text-sm text-muted">Quick answers for sending with BlastLine.</p>

        <Topic title="Send your first email" open>
          <ol className="grid list-decimal gap-1.5 pl-5">
            <li>Choose <strong>Email</strong> at the top, then add a subject and who it&apos;s from.</li>
            <li>Write the message, or load a template with <strong>Load or save a template</strong>.</li>
            <li>Pick recipients on the right: import a CSV, use a saved list, or pull a Salesforce Campaign or Report.</li>
            <li>Use <strong>Preview and test</strong> to see it and send yourself a copy.</li>
            <li>Click <strong>Send</strong>. You can stop it partway, and progress shows on the line under the header.</li>
          </ol>
        </Topic>
        <Topic title="Send a fax">
          <p>Switch to <strong>Fax</strong>, add a reference, your name, and the caller ID, then drop in a PDF. The cover sheet is optional and fills in each recipient&apos;s details. Faxes go out in waves, so thousands of numbers are fine.</p>
        </Topic>
        <Topic title="Personalize with merge tags">
          <p>Use <strong>Personalize</strong> in the editor to insert First name, Last name, or Company. A fallback after a bar fills in when a value is blank, like <code>{"{{FirstName|there}}"}</code>.</p>
          <p><strong>Countdown</strong> inserts a tag like <code>{"{{DaysUntil:2026-11-20}}"}</code>, which becomes &quot;in 5 days,&quot; &quot;tomorrow,&quot; or &quot;today&quot; on the day it&apos;s sent.</p>
        </Topic>
        <Topic title="Schedule or repeat a send">
          <p>Click <strong>Schedule for later or recurring</strong> under Send. Pick dates on the calendar, or send every few days, then choose a time and time zone. Saved lists and Salesforce audiences can be read fresh each time.</p>
          <p>Manage scheduled sends in <Link href="/history?view=queue" className="text-link underline">History, under Scheduled Queue</Link>. BlastLine has to be running for a schedule to fire, and a send more than an hour late is skipped and flagged.</p>
        </Topic>
        <Topic title="Unsubscribes and the suppression list">
          <p>Every email includes an unsubscribe link, and anyone who uses it is never emailed again. Do-not-fax numbers work the same way. BlastLine checks the list at every send and shows how many it left out.</p>
          <p>Add or import entries in <Link href="/history" className="text-link underline">History, under Suppression list</Link>. Import your Pardot opt-outs there before the first real send.</p>
        </Topic>
        <Topic title="Results, retries, and analytics">
          <p><Link href="/history" className="text-link underline">History</Link> lists every send with delivered, bounced, and unsubscribed counts. Open one to export failures or retry them. <Link href="/analytics" className="text-link underline">Analytics</Link> totals these by month and campaign.</p>
        </Topic>
        <Topic title="Branding and defaults">
          <p>In <button type="button" onClick={openSettings} className="text-link underline">Settings</button>, set the company logo, colors, and the default sender, caller ID, and time zone. Connections shows what&apos;s set up for real sending.</p>
        </Topic>
        <Topic title="Something isn't working">
          <ul className="grid list-disc gap-1.5 pl-5">
            <li><strong>Send is grayed out:</strong> the list above it says what&apos;s missing.</li>
            <li><strong>Rows were skipped:</strong> open View or edit under Recipients and fix the flagged rows.</li>
            <li><strong>Nothing arrives:</strong> check Settings, then Connections. Mock sending means nothing leaves this computer.</li>
            <li><strong>A scheduled send didn&apos;t go out:</strong> check Scheduled Queue for the reason.</li>
          </ul>
        </Topic>
        <p className="pt-6 text-sm text-muted">Still stuck? Contact whoever manages BlastLine for your team.</p>
      </main>
    </div>
  );
}

export function HelpPage() {
  return <AppShell><HelpContent /></AppShell>;
}
