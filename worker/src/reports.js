/**
 * POST /api/report — TEXT-ONLY "Report this miss" intake for Sign & Check (v8).
 *
 *  - Strict allowlist: target (<=160), heard (<=300), confidence (0..1 or null), note (<=280), appVersion (<=24).
 *  - Rejects oversized bodies (> 2 KB), non-JSON bodies, non-string text, and unexpected fields
 *    (so video, audio, images, data URIs, or personal fields can never be stored).
 *  - Simple per-visitor in-memory sliding-window rate limit (per isolate, $0).
 *  - Stores each report in the MISS_REPORTS KV namespace under miss:<timestamp>:<shortId> with a 90-day TTL,
 *    and writes the same structured JSON to Worker logs. Never stores IP addresses.
 */

export const REPORT_LIMITS = Object.freeze({ target: 160, heard: 300, note: 280, appVersion: 24 });
export const REPORT_FIELDS = Object.freeze(["target", "heard", "confidence", "note", "appVersion"]);
export const MAX_REPORT_BYTES = 2048;
export const REPORT_TTL_SECONDS = 90 * 24 * 60 * 60;
export const REPORT_RATE_LIMIT = 10; // reports
export const REPORT_RATE_WINDOW_MS = 10 * 60 * 1000; // per 10 minutes per visitor

const hits = new Map(); // visitor key -> timestamps (ms)

function cleanText(value, max) {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Validates and normalizes a parsed report body. Returns { ok, report } or { ok: false, code, message }. */
export function validateMissReport(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "invalid_report", message: "Report must be a JSON object." };
  }
  for (const key of Object.keys(body)) {
    if (!REPORT_FIELDS.includes(key)) {
      return { ok: false, code: "unexpected_field", message: "Report contains an unexpected field." };
    }
  }
  const out = { target: "", heard: "", confidence: null, note: "", appVersion: "" };
  for (const field of ["target", "heard", "note", "appVersion"]) {
    const v = body[field];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") {
      return { ok: false, code: "invalid_field", message: "Report text fields must be text." };
    }
    if (v.length > REPORT_LIMITS[field]) {
      return { ok: false, code: "field_too_long", message: "A report field is too long." };
    }
    out[field] = cleanText(v, REPORT_LIMITS[field]);
  }
  if (body.confidence !== undefined && body.confidence !== null) {
    const c = body.confidence;
    if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > 1) {
      return { ok: false, code: "invalid_confidence", message: "Confidence must be a number between 0 and 1, or null." };
    }
    out.confidence = Math.round(c * 1000) / 1000;
  }
  if (!out.target) {
    return { ok: false, code: "missing_target", message: "Please include the word or phrase you were trying to sign." };
  }
  return { ok: true, report: out };
}

async function visitorKey(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const data = new TextEncoder().encode("miss-report:" + ip);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function checkReportRate(key, now = Date.now()) {
  const recent = (hits.get(key) || []).filter((t) => now - t < REPORT_RATE_WINDOW_MS);
  if (recent.length >= REPORT_RATE_LIMIT) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return true;
}

function shortId() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleMissReport(request, env, cors, jsonResponse) {
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return jsonResponse({ error: { code: "invalid_content_type", message: "Send application/json." } }, 415, cors);
  }
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > MAX_REPORT_BYTES) {
    return jsonResponse({ error: { code: "report_too_large", message: "Report is too large." } }, 413, cors);
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_REPORT_BYTES) {
    return jsonResponse({ error: { code: "report_too_large", message: "Report is too large." } }, 413, cors);
  }

  const key = await visitorKey(request);
  if (!checkReportRate(key)) {
    return jsonResponse(
      { error: { code: "report_rate_limited", message: "Too many reports right now. Please try again later." } },
      429,
      { ...cors, "Retry-After": "600" },
    );
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: { code: "invalid_json", message: "Invalid JSON body." } }, 400, cors);
  }
  const check = validateMissReport(body);
  if (!check.ok) {
    return jsonResponse({ error: { code: check.code, message: check.message } }, 400, cors);
  }

  const now = new Date();
  const id = "miss:" + now.toISOString() + ":" + shortId();
  const record = { id, receivedAt: now.toISOString(), ...check.report };
  let stored = "log_only";
  if (env && env.MISS_REPORTS) {
    try {
      await env.MISS_REPORTS.put(id, JSON.stringify(record), { expirationTtl: REPORT_TTL_SECONDS });
      stored = "kv";
    } catch {
      stored = "log_only";
    }
  }
  console.log(JSON.stringify({ event: "miss_report", stored, ...record }));
  return jsonResponse({ ok: true, id }, 200, cors);
}
