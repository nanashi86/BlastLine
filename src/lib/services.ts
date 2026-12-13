import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { createEngine, type DispatchEngine } from "@/lib/dispatch/engine";
import { createTransport, type EmailTransportService } from "@/lib/transports";
import { getFaxConfig } from "@/lib/fax/config";
import { FaxQueue } from "@/lib/fax/queue";
import { FaxStore } from "@/lib/fax/store";
import { createFaxTransport } from "@/lib/fax/transports";
import type { FaxTransportService } from "@/lib/fax/types";
import { AttributionStore, runPendingAttributions } from "@/lib/salesforce/attribution-runner";
import { fireJob } from "@/lib/schedule/fire";
import { ScheduleRunner } from "@/lib/schedule/runner";
import { ScheduleStore } from "@/lib/schedule/store";
import { Store } from "@/lib/store";

interface Services {
  store: Store;
  transport: EmailTransportService;
  engine: DispatchEngine;
  fax: { store: FaxStore; transport: FaxTransportService; queue: FaxQueue };
  schedule: { store: ScheduleStore; runner: ScheduleRunner };
}

const logBackground = (name: string) => (error: unknown) =>
  console.warn(`[BlastLine] ${name} stopped and will retry on the next send:`, error instanceof Error ? error.message : error);

// One engine per server process, however many times Next.js loads this module.
// The key is versioned so a hot reload can't hand back an engine built by older code.
const holder = globalThis as unknown as { __blastlineServicesV4?: Services };

export function getServices(): Services {
  if (!holder.__blastlineServicesV4) {
    const store = new Store(getDb());
    const transport = createTransport();
    const faxStore = new FaxStore(getDb());
    const faxTransport = createFaxTransport();
    const faxConfig = getFaxConfig();
    const faxQueue = new FaxQueue({
      store: faxStore,
      transport: faxTransport,
      waveDelayMs: faxConfig.waveDelayMs,
      maxAttempts: faxConfig.maxAttempts,
      mode: getConfig().dispatchMode,
    });
    const scheduleStore = new ScheduleStore(getDb());
    const scheduleRunner = new ScheduleRunner(scheduleStore, fireJob, () => runPendingAttributions(getDb()));
    holder.__blastlineServicesV4 = {
      store,
      transport,
      engine: createEngine(store, transport),
      fax: { store: faxStore, transport: faxTransport, queue: faxQueue },
      schedule: { store: scheduleStore, runner: scheduleRunner },
    };
    store.recoverInterrupted();
    faxStore.recoverInterrupted();
    holder.__blastlineServicesV4.engine.kick().catch(logBackground("Email queue"));
    faxQueue.kick().catch(logBackground("Fax queue"));
    try {
      new AttributionStore(getDb()).recoverInterrupted();
    } catch (error) {
      console.warn("[BlastLine] Campaign write-backs could not be checked at startup:", error instanceof Error ? error.message : error);
    }
    try {
      scheduleStore.recoverInterrupted();
    } catch (error) {
      console.warn("[BlastLine] Scheduled sends could not be checked at startup:", error instanceof Error ? error.message : error);
    }
    scheduleRunner.start();
  }
  return holder.__blastlineServicesV4;
}

export const compileOptions = (store: Store) => {
  const config = getConfig();
  return { baseUrl: config.publicBaseUrl, postalAddress: config.postalAddress, images: store };
};
