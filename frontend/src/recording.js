/**
 * Recording helpers for Sign & Check.
 * Pure functions (no DOM), so they can be unit-tested in Node.
 */

/** iPhone/iPad Safari records MP4; everything else usually records WebM. Name the upload to match the real blob type. */
export function recordingFilename(blob) {
  const type = String(blob?.type || "").toLowerCase();
  if (type.startsWith("video/mp4")) return "my-sign.mp4";
  return "my-sign.webm";
}

/**
 * True on iPhone/iPad/iPod (any browser there uses Safari's engine) and on macOS Safari.
 * Chrome, Chromium, Edge, CriOS, FxiOS and Android are excluded.
 */
export function isAppleSafari(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent || "");
  if (/Android/i.test(ua)) return false;
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 13+ asks for desktop sites and reports itself as a Mac with touch.
  const iPadDesktop = nav?.platform === "MacIntel" && Number(nav?.maxTouchPoints || 0) > 1;
  if (iPadDesktop) return true;
  const isMac = /Macintosh|Mac OS X/i.test(ua);
  const otherEngine = /Chrome|Chromium|CriOS|Edg|EdgiOS|FxiOS|OPiOS|OPR/i.test(ua);
  return isMac && /Safari/i.test(ua) && !otherEngine;
}

const WEBM_FIRST = ["video/webm;codecs=vp8", "video/webm", "video/mp4"];
const MP4_FIRST = ["video/mp4", "video/webm;codecs=vp8", "video/webm"];

/** Preferred MediaRecorder MIME order. Apple Safari prefers MP4; others prefer WebM (VP8). */
export function preferredRecordingTypes(nav = globalThis.navigator) {
  return (isAppleSafari(nav) ? MP4_FIRST : WEBM_FIRST).slice();
}

/**
 * Compact, non-sensitive tag for error banners, e.g. "(format: mp4, 0.9 MB, 6.2s)".
 * Any missing or invalid field is simply left out; returns "" if nothing is known.
 */
export function recordingDiagnosticTag({ type, sizeBytes, durationSeconds } = {}) {
  const parts = [];
  const t = String(type || "").toLowerCase();
  if (t) {
    let fmt = t.replace(/^(video|audio)\//, "").split(";")[0].trim();
    if (fmt === "quicktime") fmt = "mov";
    fmt = fmt.replace(/[^a-z0-9.+-]/g, "").slice(0, 12);
    if (fmt) parts.push("format: " + fmt);
  }
  const size = Number(sizeBytes);
  if (Number.isFinite(size) && size > 0) parts.push((size / (1024 * 1024)).toFixed(1) + " MB");
  const dur = Number(durationSeconds);
  if (Number.isFinite(dur) && dur > 0) parts.push(dur.toFixed(1) + "s");
  return parts.length ? "(" + parts.join(", ") + ")" : "";
}

/** True when the checker says the video itself could not be read (Sign-Speak file_rejected / HTTP 422). */
export function isUnreadableVideoError(err) {
  if (!err) return false;
  if (err.code === "file_rejected") return true;
  return /could not read this video|file_rejected|unreadable/i.test(String(err.message || ""));
}

export const UNREADABLE_VIDEO_MESSAGE =
  "Sign-Speak could not read this video file. Please try again in good light and keep the clip under 10 seconds.";
