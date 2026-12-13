/** Runs once at server start, so a blast cut off by a restart resumes on its own. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installProcessGuards } = await import("@/lib/process-guards");
  installProcessGuards();
  try {
    const { getServices } = await import("@/lib/services");
    getServices();
  } catch (error) {
    // Pages still load and show the problem, which beats a server that won't answer.
    console.error("[BlastLine] Startup problem:", error instanceof Error ? error.message : error);
  }
}
