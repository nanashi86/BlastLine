import Papa from "papaparse";
import type { RecipientRow, RecipientTable } from "@/lib/recipients";
import type { RecipientProvider, SourceRef } from "./types";

export class CsvError extends Error {}

function uniqueHeaders(headers: string[]) {
  const seen = new Map<string, number>();
  return headers.map((raw, index) => {
    const base = raw.trim() || `Column ${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} ${count + 1}`;
  });
}

export function parseCsv(text: string): RecipientTable {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" });
  const [header, ...body] = parsed.data;
  if (!header || header.length === 0) throw new CsvError("That file is empty.");
  const columns = uniqueHeaders(header);
  const rows = body.map((cells) => {
    const row: RecipientRow = {};
    columns.forEach((column, index) => {
      row[column] = (cells[index] ?? "").trim();
    });
    return row;
  });
  return { columns, rows };
}

export class CsvProvider implements RecipientProvider {
  readonly id = "csv";
  readonly label = "CSV file";

  async listSources() {
    return [];
  }

  async load(ref: SourceRef) {
    if (!("text" in ref)) throw new CsvError("Upload a CSV file.");
    return parseCsv(ref.text);
  }
}
