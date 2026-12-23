/**
 * Signer Avatar catalog + selection logic (pure, testable without a DOM).
 *
 * VERIFIED_AVATAR_IDS lists only avatars that were tested live against
 * POST /api/generate (via the PG-SER Worker proxy) on Dec 22, 2026 with the
 * phrase "Hello." and each returned a completed, distinct, playable MP4.
 * The UI never shows an avatar that is not in this list, and drops any avatar
 * that fails to generate during the current visit.
 */

export const DEFAULT_AVATAR_ID = "default-female";

export const SIGNER_AVATARS = [
  { id: "default-female", label: "Female signer (default)", shortLabel: "Woman", upstreamName: "Default female signer" },
  { id: "default-male", label: "Male signer", shortLabel: "Man", upstreamName: "Default male signer" },
  { id: "v2-subject-1", label: "Signer A (v2)", shortLabel: "Signer A", upstreamName: "Subject 1 (v2, replaceable background)" },
  { id: "v2-subject-2", label: "Signer B (v2)", shortLabel: "Signer B", upstreamName: "Subject 2 (v2, replaceable background)" },
  { id: "v2-subject-3", label: "Signer C (v2)", shortLabel: "Signer C", upstreamName: "Subject 3 (v2, replaceable background)" },
];

export const VERIFIED_AVATAR_IDS = SIGNER_AVATARS.map((a) => a.id);

/** Saved signer clips of "Hello, nice to meet you." for every verified avatar (used by Demo / Sample Mode). */
export const DEMO_HELLO_CLIPS = Object.fromEntries(
  VERIFIED_AVATAR_IDS.map((id) => [id, `./assets/avatars/hello_${id}.mp4`]),
);
export const DEMO_HELLO_PHRASE_ID = "greet-hello-meet";

const IDS = new Set(VERIFIED_AVATAR_IDS);

export function isValidAvatarId(id) {
  return typeof id === "string" && IDS.has(id);
}

/** Returns a valid avatar ID, falling back to the default. */
export function normalizeAvatarId(id) {
  return isValidAvatarId(id) ? id : DEFAULT_AVATAR_ID;
}

export function avatarLabel(id) {
  const found = SIGNER_AVATARS.find((a) => a.id === normalizeAvatarId(id));
  return found ? found.label : SIGNER_AVATARS[0].label;
}

export function avatarShortLabel(id) {
  const found = SIGNER_AVATARS.find((a) => a.id === normalizeAvatarId(id));
  return found ? found.shortLabel : SIGNER_AVATARS[0].shortLabel;
}

export function avatarThumb(id) {
  return `./assets/avatars/thumb_${normalizeAvatarId(id)}.png`;
}

/** Reads the saved preference from app state safely. */
export function getPreferredAvatar(state) {
  return normalizeAvatarId(state?.preferences?.avatar);
}

/**
 * Works out which avatars the picker may show:
 * verified locally AND (if the live list loaded) present upstream, minus any that failed this visit.
 */
export function visibleAvatars({ upstreamIds = null, failedIds = [] } = {}) {
  const failed = new Set(failedIds);
  const upstream = Array.isArray(upstreamIds) && upstreamIds.length > 0 ? new Set(upstreamIds) : null;
  const list = SIGNER_AVATARS.filter((a) => !failed.has(a.id) && (!upstream || upstream.has(a.id)));
  return list.length > 0 ? list : SIGNER_AVATARS.filter((a) => a.id === DEFAULT_AVATAR_ID);
}

/**
 * Checks a generation response really belongs to the avatar we asked for and has a video.
 */
export function validateGeneration(response, requestedAvatar) {
  if (!response || !response.output || typeof response.output.url !== "string" || !response.output.url) {
    return { ok: false, reason: "no_video" };
  }
  if (response.status && response.status !== "completed") {
    return { ok: false, reason: "not_completed" };
  }
  if (response.avatar && response.avatar !== requestedAvatar) {
    return { ok: false, reason: "avatar_mismatch" };
  }
  return { ok: true, url: response.output.url };
}

/** Cache key for a phrase text + avatar pair (case/space-insensitive). */
export function cacheKey(text, avatar) {
  return `${String(text || "").trim().toLowerCase().replace(/\s+/g, " ")}|${normalizeAvatarId(avatar)}`;
}

/**
 * Decides where the reference video should come from.
 *  - "demo_clip": Demo Mode + the saved "Hello, nice to meet you." phrase -> saved clip for THIS avatar
 *  - "session":   already generated this visit for this phrase + avatar
 *  - "generate":  ask the live Worker proxy to generate with this avatar
 *  - "demo_unavailable": Demo Mode and no saved clip for this phrase
 */
export function resolveReferenceSource({ phraseId, text, avatar, demoMode, sessionCache }) {
  const av = normalizeAvatarId(avatar);
  if (sessionCache && sessionCache.has(cacheKey(text, av))) return "session";
  if (demoMode) return phraseId === DEMO_HELLO_PHRASE_ID ? "demo_clip" : "demo_unavailable";
  return "generate";
}

/**
 * Legacy helper kept for compatibility with earlier tests.
 */
export function resolveReferenceAction({ phraseId, avatar, cachedRefs = {}, sessionCache, proxyUrl }) {
  const av = normalizeAvatarId(avatar);
  const cached = cachedRefs[phraseId];
  if (cached && cached.avatar === av) return "cached";
  if (sessionCache && sessionCache.has(`${phraseId}:${av}`)) return "session";
  if (proxyUrl) return "generate";
  return "demo_note";
}
