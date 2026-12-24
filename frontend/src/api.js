/**
 * Frontend client for the Sign & Check Cloudflare Worker Proxy.
 * Never holds or sends any Sign-Speak API key.
 */

export function normalizeBaseUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

export async function checkProxyHealth(baseUrl) {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) return { ok: false, reason: "no_proxy_configured" };
  try {
    const res = await fetch(`${clean}/api/health`, { method: "GET" });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, reason: err?.message || "network_error" };
  }
}

export async function translateClipViaProxy({ baseUrl, blob, filename, durationSeconds, hint, judgeCode }) {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) {
    throw new Error(
      "No Worker proxy URL is connected yet. Use 'Try Sample Clip' for instant demo mode, or paste your deployed Cloudflare Worker URL in Proxy Settings.",
    );
  }

  const form = new FormData();
  form.append("file", blob, filename || "practice.webm");
  if (durationSeconds) form.append("duration_seconds", String(durationSeconds));
  if (hint) form.append("hint", hint);

  const headers = {};
  if (judgeCode) headers["X-Judge-Code"] = judgeCode;

  const res = await fetch(`${clean}/api/translate`, {
    method: "POST",
    headers,
    body: form,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = payload?.error?.message || `Proxy returned HTTP ${res.status}`;
    const err = new Error(msg);
    // Pass along the Worker's error code (e.g. "file_rejected") so the page can explain it clearly.
    err.code = payload?.error?.code;
    err.status = res.status;
    throw err;
  }
  return payload;
}

export async function generateReferenceSignViaProxy({ baseUrl, text, avatar = "v2-subject-2", judgeCode }) {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) {
    throw new Error("No Worker proxy URL is connected.");
  }
  const headers = { "Content-Type": "application/json" };
  if (judgeCode) headers["X-Judge-Code"] = judgeCode;

  const res = await fetch(`${clean}/api/generate`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text, avatar }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = payload?.error?.message || `Proxy returned HTTP ${res.status}`;
    throw new Error(msg);
  }
  return payload;
}

/**
 * Sends a TEXT-ONLY "Report this miss" to the Worker (POST /api/report).
 * The payload is already restricted to the allowlisted text fields by buildMissReport().
 */
export async function sendMissReportViaProxy({ baseUrl, report }) {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) throw new Error("No Worker proxy URL is connected.");
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
  try {
    const res = await fetch(clean + "/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
      signal: controller ? controller.signal : undefined,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload || payload.ok !== true) {
      const err = new Error(payload?.error?.message || ("Report returned HTTP " + res.status));
      err.status = res.status;
      throw err;
    }
    return payload;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
