"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { brandVariables, faviconDataUrl, type BrandColors, type Branding } from "@/lib/branding";
import type { Preferences } from "@/lib/preferences";

interface AppSettings {
  branding: Branding;
  setBranding: (branding: Branding) => void;
  preferences: Preferences;
  setPreferences: (preferences: Preferences) => void;
}

const SettingsContext = createContext<AppSettings | null>(null);

/** Recolors the browser tab icon, so it follows the brand like the rest of the app. */
function applyFavicon(colors: BrandColors) {
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]');
  if (links.length === 0) {
    const link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
    applyFavicon(colors);
    return;
  }
  for (const link of links) {
    link.type = "image/svg+xml";
    link.href = faviconDataUrl(colors);
  }
}

export function applyBrandColors(colors: BrandColors) {
  for (const [name, value] of Object.entries(brandVariables(colors))) document.documentElement.style.setProperty(name, value);
  applyFavicon(colors);
}

export function BrandingProvider({ initial, initialPreferences, children }: { initial: Branding; initialPreferences: Preferences; children: ReactNode }) {
  const [branding, setState] = useState(initial);
  const [preferences, setPreferences] = useState(initialPreferences);
  const setBranding = useCallback((next: Branding) => {
    setState(next);
    applyBrandColors(next);
  }, []);
  return <SettingsContext.Provider value={{ branding, setBranding, preferences, setPreferences }}>{children}</SettingsContext.Provider>;
}

export function useBranding() {
  const value = useContext(SettingsContext);
  if (!value) throw new Error("useBranding needs BrandingProvider.");
  return value;
}

export const usePreferences = () => useBranding().preferences;
