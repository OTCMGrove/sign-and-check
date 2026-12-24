/**
 * Local-only browser storage for progress, streaks, accessibility toggles, and proxy URL.
 * No account, no server tracking, no personal data leaves the browser.
 */

const STORAGE_KEY = "iris5_sign_and_check_v1";

/** Live Sign & Check Cloudflare Worker proxy (PG-SER account). Public URL only — never an API key. */
export const DEFAULT_PROXY_URL = "https://sign-and-check-api.otcmgrove.workers.dev";
export const DEMO_MODE_SENTINEL = "demo";

function defaultState() {
  return {
    masteredIds: [],
    bestGrades: {},
    totalAttempts: 0,
    streakDays: 0,
    lastPracticeDate: null,
    preferences: {
      highContrast: false,
      largeText: false,
      reducedMotion: false,
      captions: false,
      avatar: "v2-subject-2",
      orientation: "side-by-side",
    },
    proxyUrl: DEFAULT_PROXY_URL,
  };
}

export function loadState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return {
      ...defaultState(),
      ...parsed,
      preferences: {
        ...defaultState().preferences,
        ...(parsed.preferences || {}),
        // Migrate older 5-signer choices to the 3 kept v2 signers.
        avatar: migrateAvatarId(parsed.preferences && parsed.preferences.avatar),
      },
      masteredIds: Array.isArray(parsed.masteredIds) ? parsed.masteredIds : [],
      bestGrades: sanitizeBestGrades(parsed.bestGrades),
      // Visitors who explicitly chose Demo Mode keep it; everyone else defaults to the live Worker.
      proxyUrl: parsed.proxyUrl === DEMO_MODE_SENTINEL ? "" : (typeof parsed.proxyUrl === "string" && parsed.proxyUrl.trim() ? parsed.proxyUrl.trim() : DEFAULT_PROXY_URL),
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export function recordPracticeAttempt(state, { phraseId, matched }) {
  const today = new Date().toISOString().slice(0, 10);
  const next = {
    ...state,
    totalAttempts: (state.totalAttempts || 0) + 1,
    masteredIds: [...(state.masteredIds || [])],
  };

  if (matched && phraseId && !next.masteredIds.includes(phraseId)) {
    next.masteredIds.push(phraseId);
  }

  if (state.lastPracticeDate !== today) {
    if (state.lastPracticeDate) {
      const prev = new Date(state.lastPracticeDate + "T00:00:00Z");
      const curr = new Date(today + "T00:00:00Z");
      const diffDays = Math.round((curr - prev) / 86400000);
      next.streakDays = diffDays === 1 ? (state.streakDays || 0) + 1 : 1;
    } else {
      next.streakDays = 1;
    }
    next.lastPracticeDate = today;
  }

  saveState(next);
  return next;
}

const DEFAULT_AVATAR = "v2-subject-2";
const VALID_AVATARS = new Set(["v2-subject-2", "v2-subject-1", "v2-subject-3"]);
const LEGACY_AVATARS = { "default-female": "v2-subject-2", "default-male": "v2-subject-1" };

/**
 * Maps any saved signer value onto one of the 3 kept signers:
 * default-female -> v2-subject-2, default-male -> v2-subject-1, unknown/missing -> v2-subject-2.
 */
export function migrateAvatarId(id) {
  if (typeof id === "string" && VALID_AVATARS.has(id)) return id;
  if (typeof id === "string" && Object.prototype.hasOwnProperty.call(LEGACY_AVATARS, id)) return LEGACY_AVATARS[id];
  return DEFAULT_AVATAR;
}

/** Saves the learner's signer avatar preference locally (legacy/invalid values are migrated to a kept signer). */
export function setPreferredAvatar(state, avatarId) {
  const next = {
    ...state,
    preferences: {
      ...state.preferences,
      avatar: migrateAvatarId(avatarId),
    },
  };
  saveState(next);
  return next;
}

export function getStoredAvatar(state) {
  return migrateAvatarId(state?.preferences?.avatar);
}

/* ---------------- Orientation preference ---------------- */

const VALID_ORIENTATIONS = new Set(["side-by-side", "face-to-face"]);

export function setPreferredOrientation(state, mode) {
  const next = {
    ...state,
    preferences: {
      ...state.preferences,
      orientation: VALID_ORIENTATIONS.has(mode) ? mode : "side-by-side",
    },
  };
  saveState(next);
  return next;
}

export function getStoredOrientation(state) {
  const m = state?.preferences?.orientation;
  return VALID_ORIENTATIONS.has(m) ? m : "side-by-side";
}

/* ---------------- Best grades & mastery (on this device only) ---------------- */

function sanitizeBestGrades(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (typeof k === "string" && k && Number.isFinite(n)) out[k] = Math.max(0, Math.min(100, Math.round(n)));
  }
  return out;
}

/** Stable key for a phrase: deck phrases use their id; custom phrases use their normalized text. */
export function progressKey(phrase) {
  if (!phrase) return "";
  if (phrase.custom) return "custom:" + String(phrase.target || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return String(phrase.id || "");
}

export function getBestGrade(state, key) {
  const v = state?.bestGrades?.[key];
  return typeof v === "number" ? v : null;
}

/** Saves the best grade for a sign if this attempt is higher. Returns { state, best, isNewBest, mastered }. */
export function recordGrade(state, key, score) {
  const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const prev = getBestGrade(state, key);
  const best = prev === null ? s : Math.max(prev, s);
  const next = {
    ...state,
    bestGrades: { ...sanitizeBestGrades(state.bestGrades), ...(key ? { [key]: best } : {}) },
    masteredIds: [...(state.masteredIds || [])],
  };
  if (key && best >= 90 && !key.startsWith("custom:") && !next.masteredIds.includes(key)) next.masteredIds.push(key);
  saveState(next);
  return { state: next, best, isNewBest: prev === null || s > prev, mastered: best >= 90 };
}

/** Clears grades and mastery on this device (keeps settings such as signer, orientation, accessibility). */
export function resetProgress(state) {
  const next = { ...state, bestGrades: {}, masteredIds: [], totalAttempts: 0, streakDays: 0, lastPracticeDate: null };
  saveState(next);
  return next;
}
