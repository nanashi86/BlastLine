import path from "node:path";

const int = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** Read at call time so tests and restarts always see the current environment. */
export function getConfig() {
  const env = process.env;
  return {
    emailProvider: env.EMAIL_PROVIDER === "resend" || env.EMAIL_PROVIDER === "ses" ? env.EMAIL_PROVIDER : ("mock" as const),
    awsRegion: env.AWS_REGION ?? "",
    sesMaxPerSecond: int(env.SES_MAX_SEND_RATE, 14),
    sesConfigurationSet: env.SES_CONFIGURATION_SET || undefined,
    resendApiKey: env.RESEND_API_KEY ?? "",
    publicBaseUrl: (env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/$/, ""),
    postalAddress: env.POSTAL_ADDRESS ?? "",
    unsubscribeSecret: env.UNSUBSCRIBE_SECRET || "blastline-dev-secret",
    databasePath: env.DATABASE_PATH || path.join(process.cwd(), "data", "blastline.db"),
    batchSize: Math.min(int(env.SEND_BATCH_SIZE, 100), 100),
    /** Time between batch requests. 300ms is about 3 per second, well under Resend's limit. */
    batchDelayMs: int(env.SEND_BATCH_DELAY_MS, env.SEND_REQUESTS_PER_SECOND ? Math.ceil(1000 / int(env.SEND_REQUESTS_PER_SECOND, 2)) : 300),
    concurrency: int(env.SEND_CONCURRENCY, 2),
    /** worker: one long-running server. chunked: short requests, for serverless hosts. */
    dispatchMode: env.DISPATCH_MODE === "chunked" ? ("chunked" as const) : ("worker" as const),
    /** Set once a domain is verified in Resend. Until then the app runs in sandbox mode. */
    verifiedDomain: env.RESEND_VERIFIED_DOMAIN ?? "",
    accountEmail: env.RESEND_ACCOUNT_EMAIL ?? "",
    maxAttempts: int(env.SEND_MAX_ATTEMPTS, 6),
  };
}

export type AppConfig = ReturnType<typeof getConfig>;

export const isLocalUrl = (url: string) => /localhost|127\.0\.0\.1/.test(url);

/** Real Resend sending with no verified domain: test mail to your own inbox only. */
export const isSandbox = (config: AppConfig = getConfig()) => config.emailProvider === "resend" && !config.verifiedDomain;

/** Problems that must be fixed before a real send can start. Empty for the mock sender. */
export function sendBlockers(config: AppConfig = getConfig()): string[] {
  if (config.emailProvider === "mock") return [];
  const problems: string[] = [];
  if (config.emailProvider === "resend" && !config.resendApiKey) problems.push("Set RESEND_API_KEY.");
  if (config.emailProvider === "ses" && !config.awsRegion) problems.push("Set AWS_REGION to your SES region.");
  // Sandbox mail only reaches your own inbox, so the public-launch rules can wait.
  if (isSandbox(config)) return problems;
  if (!process.env.UNSUBSCRIBE_SECRET) problems.push("Set UNSUBSCRIBE_SECRET.");
  if (isLocalUrl(config.publicBaseUrl)) {
    problems.push("Set PUBLIC_BASE_URL to a public address, or unsubscribe links and images will not work.");
  }
  return problems;
}
