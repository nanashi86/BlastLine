import "@fontsource-variable/schibsted-grotesk";
import type { Metadata } from "next";
import { connection } from "next/server";
import type { CSSProperties, ReactNode } from "react";
import { BrandingProvider } from "@/components/branding-provider";
import { THEME_SCRIPT } from "@/components/use-theme";
import { brandVariables, faviconDataUrl } from "@/lib/branding";
import { getDb } from "@/lib/db";
import { getBranding, getPreferences } from "@/lib/settings";
import "./globals.css";

/** The tab icon is drawn in the saved brand colors, so it changes with Settings. */
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const branding = getBranding(getDb());
  return {
    title: "BlastLine",
    description: "Pick a template, drop in recipients, send.",
    icons: { icon: [{ url: faviconDataUrl(branding), type: "image/svg+xml" }] },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Read per request, so the page never flashes the wrong brand color.
  await connection();
  const db = getDb();
  const branding = getBranding(db);
  const preferences = getPreferences(db);
  return (
    <html lang="en" suppressHydrationWarning style={brandVariables(branding) as CSSProperties}>
      <head>
        {/* eslint-disable-next-line react/no-danger */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body suppressHydrationWarning>
        <BrandingProvider initial={branding} initialPreferences={preferences}>{children}</BrandingProvider>
      </body>
    </html>
  );
}
