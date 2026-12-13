import type { Store } from "@/lib/store";
import type { RecipientProvider, SourceRef } from "./types";

export class SavedListProvider implements RecipientProvider {
  readonly id = "list";
  readonly label = "Saved list";

  constructor(private readonly store: Store) {}

  async listSources() {
    return this.store.listLists().map((list) => ({ id: list.id, name: list.name, rowCount: list.rowCount }));
  }

  async load(ref: SourceRef) {
    if (!("sourceId" in ref)) throw new Error("Choose a saved list.");
    const list = this.store.getList(ref.sourceId);
    if (!list) throw new Error("That list no longer exists.");
    return { columns: list.columns, rows: list.rows };
  }
}
