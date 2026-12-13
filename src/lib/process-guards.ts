/** Node only. A stray background error is logged instead of taking the whole server down. */
export function installProcessGuards() {
  const flag = globalThis as unknown as { __blastlineGuards?: boolean };
  if (flag.__blastlineGuards) return;
  flag.__blastlineGuards = true;
  process.on("unhandledRejection", (reason) => {
    console.warn("[BlastLine] Background task failed:", reason instanceof Error ? reason.message : reason);
  });
}
