/**
 * "Report this miss" — text-only report builder for Sign & Check (v8 final polish).
 *
 * Privacy: reports carry TEXT ONLY (target phrase, what Sign-Speak heard, confidence, an optional
 * short note, and the app version). No video, audio, camera frames, images, or personal info.
 * A person reviews reports before any app update; nothing changes the app automatically.
 */

export const APP_VERSION = "v8";

export const REPORT_LIMITS = Object.freeze({ target: 160, heard: 300, note: 280, appVersion: 24 });

export const REPORT_FIELDS = Object.freeze(["target", "heard", "confidence", "note", "appVersion"]);

export const REPORT_PRIVACY_NOTE =
  "Text only — no video, camera frames, or personal info is sent. Reports are reviewed by a person before any app update.";

/** Trims, removes control characters, and caps length. Always returns a string. */
export function cleanReportText(value, max) {
  if (value === null || value === undefined) return "";
  const s = typeof value === "string" ? value : String(value);
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Confidence as a number 0..1, or null when missing / not a number. */
export function cleanConfidence(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1, Math.round(value * 1000) / 1000));
}

export function formatConfidence(value) {
  const c = cleanConfidence(value);
  return c === null ? "Not provided" : Math.round(c * 100) + "%";
}

/**
 * Builds the exact payload sent to the report endpoint. Only the allowlisted text fields are kept,
 * so extra properties (video blobs, data URIs, file names, device info) can never be included.
 */
export function buildMissReport({ target, heard, confidence, note, appVersion } = {}) {
  return {
    target: cleanReportText(target, REPORT_LIMITS.target),
    heard: cleanReportText(heard, REPORT_LIMITS.heard),
    confidence: cleanConfidence(confidence),
    note: cleanReportText(note, REPORT_LIMITS.note),
    appVersion: cleanReportText(appVersion || APP_VERSION, REPORT_LIMITS.appVersion),
  };
}

/** Plain-text snippet for the "Copy report text" fallback. */
export function formatMissReportText(report) {
  const r = buildMissReport(report || {});
  return [
    "Sign & Check miss report (text only)",
    "Target phrase: " + (r.target || "(not given)"),
    "What Sign-Speak heard: " + (r.heard || "(nothing recognized)"),
    "Confidence: " + formatConfidence(r.confidence),
    "Note: " + (r.note || "(none)"),
    "App version: " + r.appVersion,
  ].join("\n");
}
