import { createSalesforceAudienceService } from "@/lib/salesforce";
import type { Store } from "@/lib/store";
import { CsvProvider } from "./csv";
import { SavedListProvider } from "./saved-list";
import { SalesforceProvider } from "./salesforce";
import type { RecipientProvider } from "./types";

export function getProvider(id: string, store: Store): RecipientProvider | null {
  switch (id) {
    case "csv":
      return new CsvProvider();
    case "list":
      return new SavedListProvider(store);
    case "salesforce-campaign":
      return new SalesforceProvider(id, "campaign", createSalesforceAudienceService());
    case "salesforce-report":
      return new SalesforceProvider(id, "report", createSalesforceAudienceService());
    default:
      return null;
  }
}

export type { LoadedRecipients, RecipientProvider, SourceRef, SourceSummary } from "./types";
