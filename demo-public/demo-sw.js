/*
 * BlastLine demo: hands every /api/... request to the page, where the real
 * server code runs. Only used by the GitHub Pages demo.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const isApi = (url) => {
  const path = new URL(url).pathname;
  return /\/api\//.test(path) && new URL(url).origin === self.location.origin;
};

async function pickClient(event) {
  if (event.clientId) {
    const client = await self.clients.get(event.clientId);
    if (client) return client;
  }
  const all = await self.clients.matchAll({ type: "window" });
  return all[0];
}

self.addEventListener("fetch", (event) => {
  if (!isApi(event.request.url)) return;
  event.respondWith((async () => {
    const client = await pickClient(event);
    if (!client) return new Response(JSON.stringify({ error: "Open the BlastLine demo first." }), { status: 503, headers: { "content-type": "application/json" } });
    const request = event.request;
    const body = request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
    const channel = new MessageChannel();
    let head;
    const headReady = new Promise((resolve) => { head = resolve; });
    let controller;
    const stream = new ReadableStream({
      start(c) { controller = c; },
      cancel() { channel.port1.postMessage({ cancel: true }); },
    });
    channel.port1.onmessage = (message) => {
      const data = message.data;
      if (data.status !== undefined) head(data);
      else if (data.chunk) controller.enqueue(data.chunk);
      else if (data.end) { try { controller.close(); } catch {} }
    };
    client.postMessage({
      type: "blastline-request",
      request: { url: request.url, method: request.method, headers: [...request.headers.entries()], body },
    }, [channel.port2]);
    const { status, headers } = await headReady;
    const noBody = status === 204 || status === 304;
    return new Response(noBody ? null : stream, { status, headers });
  })());
});
