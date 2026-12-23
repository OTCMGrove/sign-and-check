/**
 * Worker configuration parser with safe defaults.
 * Never logs or exposes SIGNSPEAK_API_KEY.
 */

export function getConfig(env = {}) {
  const allowedOriginsRaw = env.ALLOWED_ORIGINS || "https://otcmgrove.github.io,http://localhost:8080,http://127.0.0.1:8080";
  const allowedOrigins = allowedOriginsRaw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    apiKey: typeof env.SIGNSPEAK_API_KEY === "string" ? env.SIGNSPEAK_API_KEY.trim() : "",
    baseUrl: (env.SIGNSPEAK_BASE_URL || "https://api.sign-speak.com/v1").replace(/\/+$/, ""),
    allowedOrigins,
    defaultSlrModel: env.DEFAULT_SLR_MODEL || "iris.5.glance",
    defaultSlgModel: env.DEFAULT_SLG_MODEL || "slg.3.sm",
    maxUploadBytes: parsePositiveInt(env.MAX_UPLOAD_BYTES, 10 * 1024 * 1024),
    maxClipSeconds: parsePositiveNumber(env.MAX_CLIP_SECONDS, 15),
    perVisitorDailyLimit: parsePositiveInt(env.PER_VISITOR_DAILY_LIMIT, 20),
    globalDailySecondsBudget: parsePositiveNumber(env.GLOBAL_DAILY_SECONDS_BUDGET, 600),
    pollMaxAttempts: parsePositiveInt(env.POLL_MAX_ATTEMPTS, 25),
    pollIntervalMs: parsePositiveInt(env.POLL_INTERVAL_MS, 1500),
    judgeAccessCode: typeof env.JUDGE_ACCESS_CODE === "string" ? env.JUDGE_ACCESS_CODE.trim() : "",
  };
}

function parsePositiveInt(val, fallback) {
  const n = Number.parseInt(String(val ?? ""), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parsePositiveNumber(val, fallback) {
  const n = Number.parseFloat(String(val ?? ""));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
