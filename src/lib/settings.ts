import type { DB } from "@/lib/db";
import { DEFAULT_TIME_ZONE } from "@/lib/countdown";
import { brandingSchema, DEFAULT_BRANDING, type Branding } from "./branding";
import { DEFAULT_PREFERENCES, preferencesSchema, type Preferences } from "./preferences";

/** Reads one setting. Anything missing or unreadable falls back, so a settings problem never stops the app. */
function read<T>(db: DB, key: string, parse: (value: unknown) => { success: true; data: T } | { success: false }, fallback: T): T {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    if (!row) return fallback;
    const parsed = parse(JSON.parse(row.value));
    return parsed.success ? parsed.data : fallback;
  } catch (error) {
    console.warn(`[BlastLine] Using default ${key} settings:`, error instanceof Error ? error.message : error);
    return fallback;
  }
}

const write = (db: DB, key: string, value: unknown) =>
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));

export const getBranding = (db: DB): Branding => read(db, "branding", (v) => brandingSchema.safeParse(v), DEFAULT_BRANDING);
export const saveBranding = (db: DB, branding: Branding) => write(db, "branding", branding);

export const getPreferences = (db: DB): Preferences => read(db, "preferences", (v) => preferencesSchema.safeParse(v), DEFAULT_PREFERENCES);
export const savePreferences = (db: DB, preferences: Preferences) => write(db, "preferences", preferences);

/** The time zone countdowns use for a send started right now. */
export const sendTimeZone = (db: DB) => getPreferences(db).timeZone || DEFAULT_TIME_ZONE;
