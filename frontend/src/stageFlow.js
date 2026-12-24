/**
 * Pure two-stage Practice Live -> Test state machine for Sign & Check (v7).
 * No DOM dependencies so every transition can be unit-tested in Node.
 */

export const STAGE_PRACTICE = "practice";
export const STAGE_TEST = "test";

/** Fixed recording window on Stage 2 (auto-stops so learners never clip <1s or wave to tap Stop). */
export const FIXED_TEST_SECONDS = 4.5;

/** Number of consecutive misses on Stage 2 before showing Practice again / Skip for now. */
export const ESCAPE_HATCH_MISSES = 3;

export function createStageState() {
  return {
    stage: STAGE_PRACTICE,
    consecutiveMisses: 0,
    passed: false,
    skippedIds: [],
  };
}

export function enterTestStage(state) {
  return {
    ...state,
    stage: STAGE_TEST,
  };
}

export function enterPracticeStage(state) {
  return {
    ...state,
    stage: STAGE_PRACTICE,
  };
}

export function resetForNewSign(state) {
  return {
    ...state,
    stage: STAGE_PRACTICE,
    consecutiveMisses: 0,
    passed: false,
  };
}

/**
 * Updates Stage 2 state after Sign-Speak grades a test attempt.
 * On pass: stays on Stage 2 in passed state and resets miss count.
 * On miss: stays on Stage 2 and increments consecutiveMisses.
 */
export function applyTestOutcome(state, { passed }) {
  if (passed) {
    return {
      ...state,
      stage: STAGE_TEST,
      consecutiveMisses: 0,
      passed: true,
    };
  }
  return {
    ...state,
    stage: STAGE_TEST,
    consecutiveMisses: (state.consecutiveMisses || 0) + 1,
    passed: false,
  };
}

export function shouldShowEscapeHatch(state) {
  return Boolean(
    state &&
      state.stage === STAGE_TEST &&
      !state.passed &&
      (state.consecutiveMisses || 0) >= ESCAPE_HATCH_MISSES
  );
}

/**
 * Records that the learner chose "Skip for now" on a sign.
 * Skipped signs are intentionally NOT marked mastered/passed so they stay open to finish later.
 */
export function markSignSkipped(state, phraseId) {
  const prev = Array.isArray(state.skippedIds) ? state.skippedIds : [];
  const skippedIds = phraseId && !prev.includes(phraseId) ? [...prev, phraseId] : prev;
  return {
    ...resetForNewSign(state),
    skippedIds,
  };
}
