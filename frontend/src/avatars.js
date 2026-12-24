/**
 * Signer Avatar catalog + selection logic (pure, testable without a DOM).
 *
 * VERIFIED_AVATAR_IDS lists only avatars that were tested live against
 * POST /api/generate (via the PG-SER Worker proxy) on Dec 22, 2026 with the
 * phrase "Hello." and each returned a completed, distinct, playable MP4.
 * The UI never shows an avatar that is not in this list, and drops any avatar
 * that fails to generate during the current visit.
 */

export const DEFAULT_AVATAR_ID = "v2-subject-2";

/**
 * v8 final polish (locked Dec 23): exactly 3 unique signers, all upgraded v2 avatars
 * shown with their native "original" closer zoom and soft gray backdrop.
 *   Signer A = v2-subject-2 (default, formerly Signer D)
 *   Signer B = v2-subject-1 (formerly Signer C)
 *   Signer C = v2-subject-3 (formerly Signer E)
 */
export const SIGNER_AVATARS = [
  { id: "v2-subject-2", label: "Signer A", shortLabel: "Signer A", upstreamName: "Subject 2 (v2, replaceable background)" },
  { id: "v2-subject-1", label: "Signer B", shortLabel: "Signer B", upstreamName: "Subject 1 (v2, replaceable background)" },
  { id: "v2-subject-3", label: "Signer C", shortLabel: "Signer C", upstreamName: "Subject 3 (v2, replaceable background)" },
];

/** Older saved choices from the 5-signer versions map onto the closest kept signer. */
export const LEGACY_AVATAR_MAP = Object.freeze({
  "default-female": "v2-subject-2",
  "default-male": "v2-subject-1",
});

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
  if (isValidAvatarId(id)) return id;
  if (typeof id === "string" && Object.prototype.hasOwnProperty.call(LEGACY_AVATAR_MAP, id)) return LEGACY_AVATAR_MAP[id];
  return DEFAULT_AVATAR_ID;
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
