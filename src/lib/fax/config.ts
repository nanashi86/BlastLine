const positive = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export type FaxEnv = Record<string, string | undefined>;

export function getFaxConfig(env: FaxEnv = process.env) {
  const provider = env.FAX_PROVIDER === "efax" ? env.FAX_PROVIDER : "mock";
  return {
    provider,
    batchSize: positive(env.FAX_BATCH_SIZE, 100),
    waveDelayMs: positive(env.FAX_WAVE_DELAY_MS, 300),
    maxAttempts: positive(env.FAX_MAX_ATTEMPTS, 6),
    defaultCallerId: env.FAX_DEFAULT_CALLER_ID ?? "",
  };
}
