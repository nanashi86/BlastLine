/**
 * Demo only: runs BlastLine's real server code inside the page.
 *
 * A service worker catches every /api/... request the app makes (fetch, live
 * progress streams, images, downloads) and posts it here. This file opens the
 * database (SQLite in WebAssembly, saved to IndexedDB), finds the matching
 * route handler, runs it, and streams the response back.
 */
import initSqlJs from "sql.js";
import { Buffer } from "./shims/buffer";
import { ROUTES } from "./routes.generated";

export const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const STORE = "blastline-demo";
const KEY = "db";

const holder = globalThis as unknown as {
  __demoSqlDb?: import("sql.js").Database;
  __demoOnWrite?: () => void;
  __demoReady?: Promise<void>;
};

function idb<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(STORE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  });
}

/** Saves the database a moment after the last write, so a burst of writes saves once. */
function saver() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const bytes = holder.__demoSqlDb?.export();
      if (bytes) void idb("readwrite", (store) => store.put(bytes, KEY)).catch(() => undefined);
    }, 500);
  };
}

export async function resetDemo() {
  await idb("readwrite", (store) => store.delete(KEY)).catch(() => undefined);
  location.reload();
}

async function openDatabase() {
  const SQL = await initSqlJs({ locateFile: (file) => `${BASE}/demo/${file}` });
  const saved = await idb<Uint8Array | undefined>("readonly", (store) => store.get(KEY)).catch(() => undefined);
  const db = saved ? new SQL.Database(saved) : new SQL.Database();
  db.exec("PRAGMA foreign_keys = ON");
  holder.__demoSqlDb = db;
  holder.__demoOnWrite = saver();
}

interface Incoming { url: string; method: string; headers: [string, string][]; body: ArrayBuffer | null }

const encoder = new TextEncoder();

async function handle(message: Incoming, port: MessagePort) {
  try {
    await holder.__demoReady;
    const url = new URL(message.url);
    let path = url.pathname;
    if (BASE && path.startsWith(BASE + "/")) path = path.slice(BASE.length);
    const route = ROUTES.find((r) => r.pattern.test(path));
    if (!route) {
      port.postMessage({ status: 404, headers: [["content-type", "application/json"]] });
      port.postMessage({ chunk: encoder.encode(JSON.stringify({ error: "Not part of the demo." })) });
      port.postMessage({ end: true });
      return;
    }
    const match = path.match(route.pattern)!;
    const params = Object.fromEntries(route.params.map((name, i) => [name, decodeURIComponent(match[i + 1])]));
    const mod = (await route.load()) as Record<string, unknown>;
    const handler = mod[message.method] as ((req: Request, ctx: unknown) => Promise<Response> | Response) | undefined;
    if (typeof handler !== "function") {
      port.postMessage({ status: 405, headers: [] });
      port.postMessage({ end: true });
      return;
    }
    const { NextRequest } = await import("./shims/next-server");
    const request = new NextRequest(url.toString(), {
      method: message.method,
      headers: message.headers,
      body: message.body && message.method !== "GET" && message.method !== "HEAD" ? message.body : undefined,
    });
    const response = await handler(request, { params: Promise.resolve(params) });
    port.postMessage({ status: response.status, headers: [...response.headers.entries()] });
    if (response.body) {
      const reader = response.body.getReader();
      let closed = false;
      port.onmessage = (event) => { if (event.data?.cancel) { closed = true; void reader.cancel(); } };
      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        port.postMessage({ chunk: value });
      }
    }
    port.postMessage({ end: true });
  } catch (error) {
    console.error("[BlastLine demo]", error);
    port.postMessage({ status: 500, headers: [["content-type", "application/json"]] });
    port.postMessage({ chunk: encoder.encode(JSON.stringify({ error: error instanceof Error ? error.message : "Something went wrong." })) });
    port.postMessage({ end: true });
  }
}

async function controlled() {
  const registration = await navigator.serviceWorker.register(`${BASE}/demo-sw.js`, { scope: `${BASE}/` });
  if (navigator.serviceWorker.controller) return registration;
  await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true }));
  return registration;
}

/** Starts once per page. Resolves when the app can make API calls. */
export function startDemoBackend() {
  if (holder.__demoReady) return holder.__demoReady;
  // Server code expects these Node globals.
  const g = globalThis as unknown as { Buffer?: unknown; process?: { env: Record<string, string | undefined>; cwd?: () => string } };
  g.Buffer = Buffer;
  g.process ??= { env: {} };
  g.process.cwd ??= () => "/";
  g.process.env.PUBLIC_BASE_URL = location.origin + BASE;
  g.process.env.DATABASE_PATH = "/demo.db";

  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "blastline-request" && event.ports[0]) void handle(event.data.request as Incoming, event.ports[0]);
  });
  holder.__demoReady = (async () => {
    await openDatabase();
    await controlled();
    // Starts the send queue, fax queue and scheduler, like a server boot.
    const { getServices } = await import("@/lib/services");
    getServices();
  })();
  return holder.__demoReady;
}
