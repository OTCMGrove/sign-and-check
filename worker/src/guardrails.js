/**
 * Security, CORS, rate-limit, daily budget, and secret-scrubbing guardrails.
 */

const SECRET_PATTERNS = [
  /s8k_(?:sk|pk|admin)_[A-Za-z0-9_\-]+/g,
  /Bearer\s+[A-Za-z0-9._\-]{10,}/gi,
];

/**
 * Scrubs any accidental API key or Bearer token from outbound text/errors.
 */
export function sanitizeString(value, apiKey = "") {
  let out = String(value ?? "");
  if (apiKey && apiKey.length >= 6) {
    out = out.split(apiKey).join("[REDACTED]");
  }
  for (const rx of SECRET_PATTERNS) {
    out = out.replace(rx, "[REDACTED]");
  }
  return out;
}

/**
 * Checks whether the request Origin header is explicitly allowed.
 * Requests with an Origin header not in allowedOrigins are rejected.
 * Requests without an Origin header (e.g., direct health probes) are allowed only when allowMissingOrigin is true.
 */
export function checkOrigin(request, config, { allowMissingOrigin = false } = {}) {
  const origin = request.headers.get("Origin");
  if (!origin) {
    return {
      allowed: allowMissingOrigin,
      origin: null,
      headers: {},
    };
  }
  const allowed = config.allowedOrigins.includes(origin);
  if (!allowed) {
    return { allowed: false, origin, headers: {} };
  }
  return {
    allowed: true,
    origin,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Judge-Code, X-Clip-Duration",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    },
  };
}

/**
 * Creates a safe JSON Response that never leaks secrets and sets strict security headers.
 */
export function jsonResponse(body, status = 200, corsHeaders = {}, apiKey = "") {
  const raw = JSON.stringify(body);
  const safe = sanitizeString(raw, apiKey);
  return new Response(safe, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders,
    },
  });
}

/**
 * UTC date bucket key (YYYY-MM-DD) for daily quotas.
 */
export function todayBucket(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Hashes visitor identifier (IP) with SHA-256 so raw IPs are never stored in KV or memory.
 */
export async function getVisitorKey(request) {
  const ip =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "anonymous";
  const data = new TextEncoder().encode("iris5-visitor:" + ip);
  const hashBuf = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hashBuf).slice(0, 12);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Dual-backend quota store: uses Cloudflare KV (env.RATE_LIMIT_KV) when bound,
 * otherwise falls back to an in-memory Map (used in local dev, single-isolate free tier, and tests).
 */
export function createQuotaStore(kv = null) {
  const memory = new Map();

  async function getNumber(key) {
    if (kv) {
      const raw = await kv.get(key);
      const n = Number.parseFloat(raw ?? "0");
      return Number.isFinite(n) ? n : 0;
    }
    return memory.get(key) || 0;
  }

  async function setNumber(key, value) {
    if (kv) {
      await kv.put(key, String(value), { expirationTtl: 172800 }); // 48h TTL
      return;
    }
    memory.set(key, value);
  }

  return {
    async checkAndConsumeVisitor(visitorId, limit, day = todayBucket()) {
      const key = `visitor:${day}:${visitorId}`;
      const current = await getNumber(key);
      if (current >= limit) {
        return { allowed: false, used: current, remaining: 0, limit };
      }
      const next = current + 1;
      await setNumber(key, next);
      return { allowed: true, used: next, remaining: Math.max(0, limit - next), limit };
    },

    async checkGlobalBudget(estimatedSeconds, budgetSeconds, day = todayBucket()) {
      const key = `global_sec:${day}`;
      const current = await getNumber(key);
      if (current + estimatedSeconds > budgetSeconds) {
        return {
          allowed: false,
          usedSeconds: round2(current),
          remainingSeconds: round2(Math.max(0, budgetSeconds - current)),
          budgetSeconds,
        };
      }
      return {
        allowed: true,
        usedSeconds: round2(current),
        remainingSeconds: round2(Math.max(0, budgetSeconds - current)),
        budgetSeconds,
      };
    },

    async recordGlobalSeconds(seconds, day = todayBucket()) {
      const safeSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
      if (safeSec <= 0) return;
      const key = `global_sec:${day}`;
      const current = await getNumber(key);
      await setNumber(key, round2(current + safeSec));
    },

    async getGlobalBudgetStatus(budgetSeconds, day = todayBucket()) {
      const key = `global_sec:${day}`;
      const current = await getNumber(key);
      return {
        usedSeconds: round2(current),
        remainingSeconds: round2(Math.max(0, budgetSeconds - current)),
        budgetSeconds,
      };
    },
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export const ALLOWED_VIDEO_MIME_PREFIXES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/ogg",
  "application/octet-stream",
];

export function validateClipMetadata({ byteLength, durationSeconds, contentType }, config) {
  if (!Number.isFinite(byteLength) || byteLength <= 0) {
    return { ok: false, status: 400, code: "empty_clip", message: "Video clip is empty." };
  }
  if (byteLength > config.maxUploadBytes) {
    return {
      ok: false,
      status: 413,
      code: "clip_too_large",
      message: `Video exceeds the ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB limit. Please record a shorter clip.`,
    };
  }
  if (durationSeconds !== undefined && durationSeconds !== null && durationSeconds !== "") {
    const dur = Number.parseFloat(String(durationSeconds));
    if (!Number.isFinite(dur) || dur <= 0) {
      return { ok: false, status: 400, code: "invalid_duration", message: "Clip duration must be a positive number of seconds." };
    }
    if (dur > config.maxClipSeconds) {
      return {
        ok: false,
        status: 400,
        code: "clip_too_long",
        message: `Clip duration (${dur.toFixed(1)}s) exceeds the ${config.maxClipSeconds}s maximum. Keep practice clips short and natural.`,
      };
    }
  }
  if (contentType) {
    const normalized = contentType.split(";")[0].trim().toLowerCase();
    const okMime = ALLOWED_VIDEO_MIME_PREFIXES.some((p) => normalized === p);
    if (!okMime) {
      return {
        ok: false,
        status: 415,
        code: "unsupported_media_type",
        message: `Unsupported video type (${normalized}). Please upload MP4, WebM, MOV, or OGV.`,
      };
    }
  }
  return { ok: true };
}
