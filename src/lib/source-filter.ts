/** Anything the audience picker can search: a campaign, a report, a saved list. */
export interface Searchable {
  name: string;
  /** A second line, like a report's folder. Searched too. */
  description?: string;
}

const normalize = (text: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Case- and accent-insensitive substring match. Every word typed has to appear
 * somewhere in the name or folder, so "east contacts" finds "East Region Contacts".
 * Names that start with the search come first; otherwise the original order stays.
 */
export function filterSources<T extends Searchable>(sources: T[], query: string): T[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return sources;
  const whole = words.join(" ");
  return sources
    .map((source, index) => ({ source, index, name: normalize(source.name), text: normalize(`${source.name} ${source.description ?? ""}`) }))
    .filter(({ text }) => words.every((word) => text.includes(word)))
    .sort((a, b) => Number(b.name.startsWith(whole)) - Number(a.name.startsWith(whole)) || a.index - b.index)
    .map(({ source }) => source);
}
