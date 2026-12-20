/**
 * Local-only browser storage for progress, streaks, accessibility toggles, and proxy URL.
 * No account, no server tracking, no personal data leaves the browser.
 */

const STORAGE_KEY = "iris5_sign_and_check_v1";

function defaultState() {
  return {
    masteredIds: [],
    totalAttempts: 0,
    streakDays: 0,
    lastPracticeDate: null,
    preferences: {
      highContrast: false,
      largeText: false,
    },
    proxyUrl: "",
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
      },
      masteredIds: Array.isArray(parsed.masteredIds) ? parsed.masteredIds : [],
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
