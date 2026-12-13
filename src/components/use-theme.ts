"use client";

import { useCallback, useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

/** Saved per browser, the same way DataLine does it. Light is the default. */
export const THEME_KEY = "blastline.theme";
const listeners = new Set<() => void>();

const read = (): Theme => (document.documentElement.classList.contains("dark") ? "dark" : "light");

function apply(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private windows can block storage. The choice still applies until the page closes.
  }
  listeners.forEach((listener) => listener());
}

/** Shared light/dark state, so Settings and the account menu stay in sync. */
export function useTheme() {
  const theme = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => "light" as Theme,
  );
  const toggle = useCallback(() => apply(read() === "dark" ? "light" : "dark"), []);
  const setTheme = useCallback((next: Theme) => apply(next), []);
  return { theme, toggle, setTheme };
}

/** Runs before the first paint, so a dark-mode user never sees a flash of white. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;
