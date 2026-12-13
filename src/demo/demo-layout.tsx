import "@fontsource-variable/schibsted-grotesk";
import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import { THEME_SCRIPT } from "@/components/use-theme";
import { brandVariables, DEFAULT_BRANDING, faviconDataUrl } from "@/lib/branding";
import { DemoRoot } from "@/demo/demo-root";
import "./globals.css";

/** Demo build only: the static layout. Saved branding loads in the browser. */
export const metadata: Metadata = {
  title: "BlastLine demo",
  description: "Pick a template, drop in recipients, send. A live demo that runs entirely in your browser.",
  icons: { icon: [{ url: faviconDataUrl(DEFAULT_BRANDING), type: "image/svg+xml" }] },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning style={brandVariables(DEFAULT_BRANDING) as CSSProperties}>
      <head>
        {/* eslint-disable-next-line react/no-danger */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body suppressHydrationWarning>
        <DemoRoot>{children}</DemoRoot>
      </body>
    </html>
  );
}
