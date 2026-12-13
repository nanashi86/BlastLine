import { getServices } from "@/lib/services";

const UPDATE_MS = 400;
const FINISHED = new Set(["completed", "canceled", "paused"]);

/** Live fax progress as server-sent events. Sending runs elsewhere, so this can drop and reconnect freely. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { store } = getServices().fax;
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval>;

  const stream = new ReadableStream({
    start(controller) {
      const stop = () => {
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // Already closed by the client going away.
        }
      };
      const push = () => {
        const progress = store.progress(id);
        if (!progress) return stop();
        const finished = FINISHED.has(progress.status);
        // The failure list is only needed once, at the end.
        const update = { ...progress, failures: finished ? store.failures(id) : [] };
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(update)}\n\n`));
        if (finished) stop();
      };
      timer = setInterval(push, UPDATE_MS);
      request.signal.addEventListener("abort", stop);
      push();
    },
    cancel() {
      clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", Connection: "keep-alive" },
  });
}
