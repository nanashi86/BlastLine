/** Merge tags. Safe to import from the browser and the server. */

import { invalidCountdownTags, resolveCountdownTags } from "@/lib/countdown";

export const MERGE_TAGS = [
  { tag: "FirstName", label: "First name" },
  { tag: "LastName", label: "Last name" },
  { tag: "Company", label: "Company" },
] as const;

const SYSTEM_TAGS = new Set(["UnsubscribeUrl", "Current_Year"]);
const KNOWN_TAGS = new Set<string>([...MERGE_TAGS.map((t) => t.tag), ...SYSTEM_TAGS]);

export interface MergeValues {
  FirstName: string;
  LastName: string;
  Company: string;
  UnsubscribeUrl?: string;
}

const TAG_PATTERN = /\{\{\s*([A-Za-z_]+)\s*(?:\|\s*([^{}]*?)\s*)?\}\}/g;

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * Replaces {{FirstName}} and {{FirstName|there}} (with a fallback).
 * Pass html: true for HTML bodies so a recipient value can never inject markup.
 */
export function applyMergeTags(source: string, values: MergeValues, { html }: { html: boolean }) {
  return resolveCountdownTags(source).replace(TAG_PATTERN, (match, tag: string, fallback?: string) => {
    if (!KNOWN_TAGS.has(tag)) return match;
    if (tag === "Current_Year") return String(new Date().getFullYear());
    const value = values[tag as keyof MergeValues] || fallback || "";
    return html ? escapeHtml(value) : value;
  });
}

/**
 * Word can split a tag across runs, as in {{First<span>Name</span>}}.
 * This puts the tag back together so merging still finds it.
 */
export function repairSplitMergeTags(html: string) {
  return html.replace(/\{\{((?:[^{}]|<[^>]*>)*?)\}\}/g, (_match, inner: string) => {
    return `{{${inner.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim()}}}`;
  });
}

export function findMergeTags(source: string) {
  const found = new Set<string>();
  for (const match of repairSplitMergeTags(source).matchAll(TAG_PATTERN)) found.add(match[1]);
  return [...found];
}

export const findUnknownMergeTags = (source: string) => [
  ...findMergeTags(source).filter((tag) => !KNOWN_TAGS.has(tag)),
  ...invalidCountdownTags(repairSplitMergeTags(source)),
];

/** True only when the tag has no {{Tag|fallback}} everywhere it appears. */
export function tagNeedsValue(source: string, tag: string) {
  for (const match of repairSplitMergeTags(source).matchAll(TAG_PATTERN)) {
    if (match[1] === tag && !match[2]) return true;
  }
  return false;
}
