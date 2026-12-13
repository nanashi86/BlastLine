"use client";

import { useBranding } from "@/components/branding-provider";
import { cn } from "@/lib/utils";

/** The paper plane mark: two solid teal shapes with a crease between them, no outline. */
export function PlaneMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-6", className)}>
      <path fill="var(--brand-primary)" d="M21.6 2.4 2.4 9.6l7.6 3.9z" />
      <path fill="var(--brand-secondary)" d="M21.6 2.4 10.7 14.2l3.8 7.4z" />
      <path fill="var(--brand-secondary)" d="M9.8 14.4l.1 5.6 2.7-3.1z" />
    </svg>
  );
}

/** White on the charcoal sidebar, dark on the white page. */
export function Brand({ tone = "dark" }: { tone?: "light" | "dark" }) {
  return (
    // Same proportions as DataLine: a 28px mark, an 8px gap, and a 19px wordmark.
    <span className="flex items-center gap-2">
      <PlaneMark className="size-7" />
      <span className={cn("text-[19px] font-bold tracking-tight", tone === "light" ? "text-white" : "text-ink")}>BlastLine</span>
    </span>
  );
}

/** The customer's own logo, set in Settings. */
export function CompanyLogo({ className }: { className?: string }) {
  const { branding } = useBranding();
  if (!branding.logoUrl) return <span className={cn("max-w-[160px] truncate text-sm font-semibold text-muted", className)}>{branding.companyName}</span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={branding.logoUrl} alt={branding.companyName} className={cn("h-9 w-auto max-w-[130px] shrink-0 object-contain dark:rounded-md dark:bg-white dark:px-1.5 dark:py-1", className)} />
  );
}
