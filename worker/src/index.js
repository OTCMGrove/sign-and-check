/**
 * Sign & Check — Cloudflare Worker Proxy for Sign-Speak v1 API
 *
 * Security & abuse controls:
 *  - SIGNSPEAK_API_KEY lives strictly in Worker secrets (never returned to browser).
 *  - Strict ALLOWED_ORIGINS CORS check on all API routes.
 *  - Upload size cap & clip duration cap.
 *  - Per-visitor daily rate limit (hashed IP) + global daily input-seconds budget cap.
 *  - Optional shared judge access code.
 *  - Safe JSON error responses with automatic secret scrubbing.
 */

import { getConfig } from "./config.js";
import {
  checkOrigin,
  createQuotaStore,
  getVisitorKey,
  jsonResponse,
  sanitizeString,
  validateClipMetadata,
} from "./guardrails.js";
import {
  SignSpeakError,
  BUILTIN_AVATARS,
  createGenerationJob,
  createRealtimeClientSecret,
  createTranslationJob,
  getGenerationJob,
  isBuiltInAvatar,
  listAvatars,
  getTranslationJob,
  pollGenerationUntilDone,
  pollTranslationUntilDone,
  uploadMediaFile,
  waitForFileReady,
} from "./signspeak.js";
import { handleMissReport } from "./reports.js";

const ALLOWED_SLR_MODELS = new Set([
  "iris.5.glimpse",
  "iris.5.glance",
  "iris.5.view",
  "iris.5.gaze",
]);

export function createWorkerHandler({ fetchImpl = fetch, sleepImpl, quotaStore } = {}) {
  let sharedStore = quotaStore || null;

  function resolveStore(env) {
    if (quotaStore) return quotaStore;
    if (env?.RATE_LIMIT_KV) return createQuotaStore(env.RATE_LIMIT_KV);
    if (!sharedStore) sharedStore = createQuotaStore(null);
    return sharedStore;
  }

  return {
    async fetch(request, env = {}) {
      const config = getConfig(env);
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, "") || "/";
      const isHealth = path === "/api/health" && request.method === "GET";

      // 1. CORS & Origin check
      const originCheck = checkOrigin(request, config, { allowMissingOrigin: isHealth });
      if (request.method === "OPTIONS") {
        if (!originCheck.allowed) {
          return jsonResponse({ error: { code: "origin_not_allowed", message: "Origin is not allowed." } }, 403, {}, config.apiKey);
        }
        return new Response(null, { status: 204, headers: originCheck.headers });
      }
      if (!originCheck.allowed) {
        return jsonResponse(
          { error: { code: "origin_not_allowed", message: "Origin is not allowed by CORS policy." } },
          403,
          {},
          config.apiKey,
        );
      }

      const cors = originCheck.headers;
      const store = resolveStore(env);

      // 1b. Route: POST /api/report (v8 text-only "Report this miss"; independent of Sign-Speak, never uses quota)
      if (path === "/api/report" && request.method === "POST") {
        return await handleMissReport(request, env, cors, jsonResponse);
      }

      // 2. Health endpoint (unmetered, never exposes secrets)
      if (isHealth) {
        const budget = await store.getGlobalBudgetStatus(config.globalDailySecondsBudget);
        return jsonResponse(
          {
            ok: true,
            status: "ok",
            service: "iris5-sign-and-check-proxy",
            configured: Boolean(config.apiKey),
            model: config.defaultSlrModel,
            limits: {
              max_upload_bytes: config.maxUploadBytes,
              max_clip_seconds: config.maxClipSeconds,
              per_visitor_daily_limit: config.perVisitorDailyLimit,
              global_daily_seconds_budget: budget.budgetSeconds,
              global_daily_seconds_remaining: budget.remainingSeconds,
            },
          },
          200,
          cors,
          config.apiKey,
        );
      }

      // 3. Ensure server API key is configured
      if (!config.apiKey) {
        return jsonResponse(
          { error: { code: "service_unconfigured", message: "Sign-Speak proxy is not configured yet." } },
          503,
          cors,
          config.apiKey,
        );
      }

      // 4. Optional judge code gate
      if (config.judgeAccessCode) {
        const supplied = request.headers.get("X-Judge-Code") || "";
        if (supplied !== config.judgeAccessCode) {
          return jsonResponse(
            { error: { code: "invalid_access_code", message: "A valid judge access code is required." } },
            401,
            cors,
            config.apiKey,
          );
        }
      }

      try {
        // 5. Route: POST /api/translate
        if (path === "/api/translate" && request.method === "POST") {
          return await handleTranslate(request, config, store, cors, fetchImpl, sleepImpl);
        }

        // 6. Route: GET /api/translate/:id (poll an async job)
        const translateMatch = path.match(/^\/api\/translate\/([A-Za-z0-9_\-]+)$/);
        if (translateMatch && request.method === "GET") {
          const job = await getTranslationJob(translateMatch[1], config, fetchImpl);
          return jsonResponse(formatTranslationPayload(job), 200, cors, config.apiKey);
        }

        // 7. Route: POST /api/realtime/session
        if (path === "/api/realtime/session" && request.method === "POST") {
          return await handleRealtimeSession(request, config, store, cors, fetchImpl);
        }

        // 8. Route: POST /api/generate (Sign-Speak SLG reference avatar video)
        if (path === "/api/generate" && request.method === "POST") {
          return await handleGenerate(request, config, store, cors, fetchImpl, sleepImpl);
        }

        // 8b. Route: GET /api/avatars (list signer avatars; falls back to the 5 built-in avatars)
        if (path === "/api/avatars" && request.method === "GET") {
          let avatars = BUILTIN_AVATARS;
          let source = "builtin_fallback";
          try {
            const upstream = await listAvatars(config, fetchImpl);
            const list = Array.isArray(upstream?.data) ? upstream.data : [];
            const cleaned = list
              .filter((a) => a && typeof a.id === "string" && /^[A-Za-z0-9_\-]{1,64}$/.test(a.id))
              .map((a) => ({
                id: a.id,
                name: typeof a.name === "string" && a.name.trim() ? a.name.trim().slice(0, 120) : a.id,
                object: "avatar",
                custom: Boolean(a.custom),
              }));
            if (cleaned.length > 0) {
              avatars = cleaned;
              source = "sign_speak";
            }
          } catch {
            // Upstream unavailable: serve the verified built-in list.
          }
          return jsonResponse({ object: "list", source, data: avatars }, 200, cors, config.apiKey);
        }

        // 9. Route: GET /api/generate/:id
        const genMatch = path.match(/^\/api\/generate\/([A-Za-z0-9_\-]+)$/);
        if (genMatch && request.method === "GET") {
          const job = await getGenerationJob(genMatch[1], config, fetchImpl);
          return jsonResponse(formatGenerationPayload(job), 200, cors, config.apiKey);
        }

        return jsonResponse(
          { error: { code: "not_found", message: "Endpoint not found." } },
          404,
          cors,
          config.apiKey,
        );
      } catch (err) {
        if (err instanceof SignSpeakError) {
          const headers = err.retryAfter ? { ...cors, "Retry-After": err.retryAfter } : cors;
          return jsonResponse(
            { error: { code: err.code, message: err.message } },
            err.status,
            headers,
            config.apiKey,
          );
        }
        return jsonResponse(
          {
            error: {
              code: "internal_error",
              message: sanitizeString(err?.message || "Unexpected proxy error.", config.apiKey),
            },
          },
          500,
          cors,
          config.apiKey,
        );
      }
    },
  };
}

async function enforceQuotas(request, config, store, estimatedSeconds, cors) {
  const budgetCheck = await store.checkGlobalBudget(estimatedSeconds, config.globalDailySecondsBudget);
  if (!budgetCheck.allowed) {
    return jsonResponse(
      {
        error: {
          code: "daily_budget_reached",
          message: "Practice limit reached for today — try the Sample Clip mode or check back tomorrow.",
          remaining_seconds: budgetCheck.remainingSeconds,
        },
      },
      429,
      cors,
      config.apiKey,
    );
  }

  const visitorId = await getVisitorKey(request);
  const visitorCheck = await store.checkAndConsumeVisitor(visitorId, config.perVisitorDailyLimit);
  if (!visitorCheck.allowed) {
    return jsonResponse(
      {
        error: {
          code: "visitor_rate_limited",
          message: `You have reached today's ${visitorCheck.limit}-attempt practice limit. Try Sample Clip mode or come back tomorrow.`,
          limit: visitorCheck.limit,
        },
      },
      429,
      cors,
      config.apiKey,
    );
  }
  return null;
}

async function handleTranslate(request, config, store, cors, fetchImpl, sleepImpl) {
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  let bytes;
  let filename = "practice.mp4";
  let clipMime = "video/mp4";
  let durationSeconds = request.headers.get("X-Clip-Duration") || null;
  let hint = null;
  let model = config.defaultSlrModel;
  let waitForResult = true;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") {
      return jsonResponse({ error: { code: "missing_file", message: "Missing video 'file' field." } }, 400, cors, config.apiKey);
    }
    const buf = await file.arrayBuffer();
    bytes = new Uint8Array(buf);
    filename = file.name || "practice.mp4";
    clipMime = file.type || "video/mp4";
    durationSeconds = form.get("duration_seconds") ?? durationSeconds;
    hint = form.get("hint") ? String(form.get("hint")) : null;
    const requestedModel = form.get("model") ? String(form.get("model")) : null;
    if (requestedModel && ALLOWED_SLR_MODELS.has(requestedModel)) model = requestedModel;
    if (String(form.get("mode") || "").toLowerCase() === "async") waitForResult = false;
  } else {
    return jsonResponse(
      { error: { code: "invalid_content_type", message: "Send multipart/form-data with a 'file' video field." } },
      400,
      cors,
      config.apiKey,
    );
  }

  const validation = validateClipMetadata(
    { byteLength: bytes.byteLength, durationSeconds, contentType: clipMime },
    config,
  );
  if (!validation.ok) {
    return jsonResponse({ error: { code: validation.code, message: validation.message } }, validation.status, cors, config.apiKey);
  }

  const estimatedSeconds = Math.min(
    config.maxClipSeconds,
    Number.parseFloat(String(durationSeconds || "8")) || 8,
  );

  const quotaError = await enforceQuotas(request, config, store, estimatedSeconds, cors);
  if (quotaError) return quotaError;

  const uploadedRaw = await uploadMediaFile({ bytes, filename, contentType: clipMime }, config, fetchImpl);
  const uploaded = await waitForFileReady(uploadedRaw, config, fetchImpl, sleepImpl);
  const job = await createTranslationJob({ fileId: uploaded.id, model, hint, responseFormat: "json" }, config, fetchImpl);

  if (!waitForResult || job.status === "completed") {
    await store.recordGlobalSeconds(job.usage?.input_seconds || estimatedSeconds);
    return jsonResponse(formatTranslationPayload(job), job.status === "completed" ? 200 : 202, cors, config.apiKey);
  }

  const finalJob = await pollTranslationUntilDone(job.id, config, fetchImpl, sleepImpl);
  const billedSeconds = finalJob?.usage?.input_seconds || estimatedSeconds;
  await store.recordGlobalSeconds(billedSeconds);

  const statusCode = finalJob?.status === "completed" ? 200 : finalJob?.status === "failed" ? 502 : 202;
  return jsonResponse(formatTranslationPayload(finalJob), statusCode, cors, config.apiKey);
}

async function handleRealtimeSession(request, config, store, cors, fetchImpl) {
  let body = {};
  try {
    if ((request.headers.get("Content-Type") || "").includes("application/json")) {
      body = await request.json();
    }
  } catch {
    return jsonResponse({ error: { code: "invalid_json", message: "Invalid JSON body." } }, 400, cors, config.apiKey);
  }

  const quotaError = await enforceQuotas(request, config, store, 10, cors);
  if (quotaError) return quotaError;

  const model = ALLOWED_SLR_MODELS.has(body.model) ? body.model : config.defaultSlrModel;
  const session = await createRealtimeClientSecret(
    { model, expiresAfterSeconds: body.expires_after_seconds || 60 },
    config,
    fetchImpl,
  );
  await store.recordGlobalSeconds(10);

  return jsonResponse(
    {
      client_secret: session.value || session.client_secret || null,
      expires_at: session.expires_at || null,
      model,
    },
    200,
    cors,
    config.apiKey,
  );
}

async function handleGenerate(request, config, store, cors, fetchImpl, sleepImpl) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { code: "invalid_json", message: "Invalid JSON body." } }, 400, cors, config.apiKey);
  }

  // Validate avatar before consuming any quota
  if (body.avatar !== undefined && body.avatar !== null && body.avatar !== "" && !isBuiltInAvatar(body.avatar)) {
    return jsonResponse(
      { error: { code: "invalid_avatar", message: "Unknown signer avatar. Choose one of the 5 built-in Sign-Speak avatars." } },
      400,
      cors,
      config.apiKey,
    );
  }

  const quotaError = await enforceQuotas(request, config, store, 4, cors);
  if (quotaError) return quotaError;

  const job = await createGenerationJob(
    { text: body.text, avatar: body.avatar || "default-female", model: body.model },
    config,
    fetchImpl,
  );

  const waitForResult = String(body.mode || "").toLowerCase() !== "async";
  if (!waitForResult || job.status === "completed") {
    await store.recordGlobalSeconds(job.usage?.input_seconds || 4);
    return jsonResponse(formatGenerationPayload(job), job.status === "completed" ? 200 : 202, cors, config.apiKey);
  }

  const finalJob = await pollGenerationUntilDone(job.id, config, fetchImpl, sleepImpl);
  await store.recordGlobalSeconds(finalJob?.usage?.input_seconds || 4);
  const statusCode = finalJob?.status === "completed" ? 200 : finalJob?.status === "failed" ? 502 : 202;
  return jsonResponse(formatGenerationPayload(finalJob), statusCode, cors, config.apiKey);
}

function formatGenerationPayload(job = {}) {
  return {
    id: job.id || null,
    status: job.status || "unknown",
    model: job.model || null,
    avatar: job.avatar || null,
    output: job.output
      ? {
          url: job.output.url || null,
          mime_type: job.output.mime_type || "video/mp4",
          duration_sec: job.output.duration_sec ?? null,
          expires_at: job.output.expires_at ?? null,
        }
      : null,
    segments: Array.isArray(job.segments) ? job.segments : [],
    usage: job.usage ? { input_seconds: job.usage.input_seconds } : null,
    error: job.error || null,
  };
}

function formatTranslationPayload(job = {}) {
  return {
    id: job.id || null,
    status: job.status || "unknown",
    model: job.model || null,
    text: job.text || "",
    confidence: typeof job.confidence === "number" ? job.confidence : null,
    segments: Array.isArray(job.segments)
      ? job.segments.map((s) => ({
          id: s.id,
          start: s.start,
          end: s.end,
          text: s.text,
        }))
      : [],
    usage: job.usage ? { input_seconds: job.usage.input_seconds } : null,
    error: job.error || null,
  };
}

export default createWorkerHandler();
