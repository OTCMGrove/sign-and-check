/**
 * Direct Sign-Speak v1 REST API client (no legacy SDK).
 * Auth: Authorization: Bearer <SIGNSPEAK_API_KEY>
 */

import { sanitizeString } from "./guardrails.js";

function authHeaders(apiKey, extra = {}) {
  return {
    Authorization: `Bearer ${apiKey}`,
    ...extra,
  };
}

async function parseUpstreamJson(response, apiKey) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: sanitizeString(text.slice(0, 400), apiKey) };
  }
}

export class SignSpeakError extends Error {
  constructor(message, { status = 502, code = "upstream_error", retryAfter = null } = {}) {
    super(message);
    this.name = "SignSpeakError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function buildUpstreamError(response, body, apiKey) {
  const rawMsg =
    body?.error?.message ||
    body?.message ||
    body?.detail ||
    `Sign-Speak API returned HTTP ${response.status}`;
  const code = body?.error?.code || (response.status === 429 ? "upstream_rate_limited" : "upstream_error");
  const retryAfter = response.headers?.get?.("Retry-After") || null;
  const mappedStatus = response.status >= 400 && response.status < 500 ? response.status : 502;
  return new SignSpeakError(sanitizeString(rawMsg, apiKey), {
    status: mappedStatus,
    code: sanitizeString(code, apiKey),
    retryAfter,
  });
}

/**
 * Step 1: Upload media via POST /v1/files.
 * Per Sign-Speak docs, 'purpose' MUST be appended before 'file'.
 */
export async function uploadMediaFile({ bytes, filename, contentType }, config, fetchImpl = fetch) {
  const form = new FormData();
  form.append("purpose", "input");
  const blob = new Blob([bytes], { type: contentType || "video/mp4" });
  form.append("file", blob, filename || "clip.mp4");

  const res = await fetchImpl(`${config.baseUrl}/files`, {
    method: "POST",
    headers: authHeaders(config.apiKey),
    body: form,
  });
  const body = await parseUpstreamJson(res, config.apiKey);
  if (!res.ok) {
    throw buildUpstreamError(res, body, config.apiKey);
  }
  if (!body?.id) {
    throw new SignSpeakError("File upload succeeded without a file ID.", { status: 502, code: "invalid_upload_response" });
  }
  return body;
}

/**
 * Step 1b: Wait until an uploaded file is 'ready' (GET /v1/files/{file_id}).
 * Sign-Speak returns uploads as 'processing' and answers 409 file_not_ready if used too early.
 */
export async function waitForFileReady(file, config, fetchImpl = fetch, sleepImpl = defaultSleep) {
  let latest = file;
  for (let attempt = 0; attempt < 20; attempt++) {
    if (!latest?.status || latest.status === "ready") return latest;
    if (latest.status === "rejected" || latest.status === "failed") {
      throw new SignSpeakError("Sign-Speak could not read this video file. Please try another clip.", {
        status: 422,
        code: "file_rejected",
      });
    }
    await sleepImpl(Math.min(1500, config.pollIntervalMs || 1000));
    const res = await fetchImpl(`${config.baseUrl}/files/${encodeURIComponent(file.id)}`, {
      method: "GET",
      headers: authHeaders(config.apiKey),
    });
    latest = await parseUpstreamJson(res, config.apiKey);
    if (!res.ok) throw buildUpstreamError(res, latest, config.apiKey);
  }
  if (latest?.status && latest.status !== "ready") {
    throw new SignSpeakError("The video is still being prepared. Please try again in a few seconds.", {
      status: 503,
      code: "file_not_ready",
    });
  }
  return latest;
}

/**
 * Step 2: Start async translation via POST /v1/sign/translations.
 */
export async function createTranslationJob({ fileId, model, hint, responseFormat = "json" }, config, fetchImpl = fetch) {
  const payload = {
    model: model || config.defaultSlrModel,
    input: { file_id: fileId },
    response_format: responseFormat,
  };
  if (hint && typeof hint === "string" && hint.trim()) {
    payload.hint = hint.trim().slice(0, 200);
  }

  const res = await fetchImpl(`${config.baseUrl}/sign/translations`, {
    method: "POST",
    headers: authHeaders(config.apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await parseUpstreamJson(res, config.apiKey);
  if (!res.ok) {
    throw buildUpstreamError(res, body, config.apiKey);
  }
  return body;
}

/**
 * Step 3: Poll GET /v1/sign/translations/{translation_id}.
 */
export async function getTranslationJob(translationId, config, fetchImpl = fetch) {
  const safeId = encodeURIComponent(translationId);
  const res = await fetchImpl(`${config.baseUrl}/sign/translations/${safeId}`, {
    method: "GET",
    headers: authHeaders(config.apiKey),
  });
  const body = await parseUpstreamJson(res, config.apiKey);
  if (!res.ok) {
    throw buildUpstreamError(res, body, config.apiKey);
  }
  return body;
}

/**
 * Polls a translation job until completed/failed/cancelled or attempt limit is reached.
 */
export async function pollTranslationUntilDone(translationId, config, fetchImpl = fetch, sleepImpl = defaultSleep) {
  let latest = null;
  for (let attempt = 0; attempt < config.pollMaxAttempts; attempt++) {
    latest = await getTranslationJob(translationId, config, fetchImpl);
    if (latest.status === "completed" || latest.status === "failed" || latest.status === "cancelled") {
      return latest;
    }
    if (attempt < config.pollMaxAttempts - 1) {
      await sleepImpl(config.pollIntervalMs);
    }
  }
  return latest;
}

/**
 * Mint a short-lived client secret for one WebRTC real-time session (POST /v1/realtime/client_secrets).
 * Never returns the server's SIGNSPEAK_API_KEY.
 */
export async function createRealtimeClientSecret({ model, expiresAfterSeconds = 60 }, config, fetchImpl = fetch) {
  const clampedExpiry = Math.max(10, Math.min(300, Number(expiresAfterSeconds) || 60));
  const payload = {
    expires_after_seconds: clampedExpiry,
    session: {
      modalities: ["slr"],
      slr: {
        model: model || config.defaultSlrModel,
        fps: 15,
      },
    },
  };

  const res = await fetchImpl(`${config.baseUrl}/realtime/client_secrets`, {
    method: "POST",
    headers: authHeaders(config.apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await parseUpstreamJson(res, config.apiKey);
  if (!res.ok) {
    throw buildUpstreamError(res, body, config.apiKey);
  }
  return body;
}

export const BUILTIN_AVATARS = [
  { id: "default-female", name: "Default female signer", object: "avatar", custom: false },
  { id: "default-male", name: "Default male signer", object: "avatar", custom: false },
  { id: "v2-subject-1", name: "Subject 1 (v2, replaceable background)", object: "avatar", custom: false },
  { id: "v2-subject-2", name: "Subject 2 (v2, replaceable background)", object: "avatar", custom: false },
  { id: "v2-subject-3", name: "Subject 3 (v2, replaceable background)", object: "avatar", custom: false },
];

const ALLOWED_AVATARS = new Set(BUILTIN_AVATARS.map((a) => a.id));

export function isBuiltInAvatar(id) {
  return typeof id === "string" && ALLOWED_AVATARS.has(id);
}

/** List avatars available to the account (GET /v1/avatars). */
export async function listAvatars(config, fetchImpl = fetch) {
  const res = await fetchImpl(`${config.baseUrl}/avatars`, {
    method: "GET",
    headers: authHeaders(config.apiKey),
  });
  const body = await parseUpstreamJson(res, config.apiKey);
  if (!res.ok) {
    throw buildUpstreamError(res, body, config.apiKey);
  }
  return body;
}

/**
 * Optional: Generate a signing avatar video (POST /v1/sign/generations).
 */
export async function createGenerationJob({ text, avatar = "default-female", model }, config, fetchImpl = fetch) {
  const cleanText = String(text ?? "").trim();
  if (!cleanText || cleanText.length > 240) {
    throw new SignSpeakError("Text for signing avatar must be 1–240 characters.", {
      status: 400,
      code: "invalid_generation_text",
    });
  }
  const requestedAvatar = avatar === undefined || avatar === null || avatar === "" ? "default-female" : avatar;
  if (!isBuiltInAvatar(requestedAvatar)) {
    throw new SignSpeakError("Unknown signer avatar. Choose one of the 5 built-in Sign-Speak avatars.", {
      status: 400,
      code: "invalid_avatar",
    });
  }
  const safeAvatar = requestedAvatar;
  const payload = {
    model: model || config.defaultSlgModel,
    input: { text: cleanText },
    avatar: safeAvatar,
  };

  const res = await fetchImpl(`${config.baseUrl}/sign/generations`, {
    method: "POST",
    headers: authHeaders(config.apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await parseUpstreamJson(res, config.apiKey);
  if (!res.ok) {
    throw buildUpstreamError(res, body, config.apiKey);
  }
  return body;
}

export async function getGenerationJob(generationId, config, fetchImpl = fetch) {
  const safeId = encodeURIComponent(generationId);
  const res = await fetchImpl(`${config.baseUrl}/sign/generations/${safeId}`, {
    method: "GET",
    headers: authHeaders(config.apiKey),
  });
  const body = await parseUpstreamJson(res, config.apiKey);
  if (!res.ok) {
    throw buildUpstreamError(res, body, config.apiKey);
  }
  return body;
}

export async function pollGenerationUntilDone(generationId, config, fetchImpl = fetch, sleepImpl = defaultSleep) {
  let latest = null;
  for (let attempt = 0; attempt < config.pollMaxAttempts; attempt++) {
    latest = await getGenerationJob(generationId, config, fetchImpl);
    if (latest.status === "completed" || latest.status === "failed" || latest.status === "cancelled") {
      return latest;
    }
    if (attempt < config.pollMaxAttempts - 1) {
      await sleepImpl(config.pollIntervalMs);
    }
  }
  return latest;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
