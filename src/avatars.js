/**
 * Signer Avatar catalog + picker logic (pure, testable without a DOM).
 * The 5 built-in Sign-Speak avatars, verified from GET /v1/avatars.
 */

export const DEFAULT_AVATAR_ID = "default-female";

export const SIGNER_AVATARS = [
  { id: "default-female", label: "Female signer (default)", upstreamName: "Default female signer" },
  { id: "default-male", label: "Male signer", upstreamName: "Default male signer" },
  { id: "v2-subject-1", label: "Signer A (v2)", upstreamName: "Subject 1 (v2, replaceable background)" },
  { id: "v2-subject-2", label: "Signer B (v2)", upstreamName: "Subject 2 (v2, replaceable background)" },
  { id: "v2-subject-3", label: "Signer C (v2)", upstreamName: "Subject 3 (v2, replaceable background)" },
];

const IDS = new Set(SIGNER_AVATARS.map((a) => a.id));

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

/** Reads the saved preference from app state safely. */
export function getPreferredAvatar(state) {
  return normalizeAvatarId(state?.preferences?.avatar);
}

/**
 * Decides what the Reference Sign drawer should do for the current phrase + avatar.
 * Returns one of:
 *  - "cached":  play the verified cached clip (only default-female on the cached phrase)
 *  - "session": replay a clip already generated this session for this phrase + avatar
 *  - "generate": ask the live Worker proxy to generate with this avatar
 *  - "demo_note": Demo Mode with no cached clip for this avatar — show a helpful note
 */
export function resolveReferenceAction({ phraseId, avatar, cachedRefs = {}, sessionCache, proxyUrl }) {
  const av = normalizeAvatarId(avatar);
  const cached = cachedRefs[phraseId];
  if (cached && cached.avatar === av) return "cached";
  if (sessionCache && sessionCache.has(`${phraseId}:${av}`)) return "session";
  if (proxyUrl) return "generate";
  return "demo_note";
}
