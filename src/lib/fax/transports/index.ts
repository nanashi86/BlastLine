import { getFaxConfig, type FaxEnv } from "../config";
import type { FaxTransportService } from "../types";
import { EfaxCorporateTransport } from "./efax";
import { MockFaxTransport } from "./mock";

/** The one place that knows which fax provider is in use. */
export function createFaxTransport(env: FaxEnv = process.env): FaxTransportService {
  switch (getFaxConfig(env).provider) {
    case "efax":
      return new EfaxCorporateTransport({ apiUrl: env.EFAX_API_URL ?? "", apiToken: env.EFAX_API_TOKEN ?? "" });
    default:
      return new MockFaxTransport();
  }
}
