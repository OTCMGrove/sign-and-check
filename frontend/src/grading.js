/**
 * Clear, honest 0-100 grade built on top of the Sign-Speak recognition result.
 *
 * The grade measures whether Sign-Speak's ASL recognition AI understood the learner's sign
 * as the target word/phrase (meaning match). It is NOT finger-by-finger scoring.
 *
 *   90-100  Passed     (green)
 *   50-89   Almost     (amber)
 *    0-49   Try again  (coral)
 *
 * Honesty rules:
 *  - Whatever Sign-Speak returned as text is always shown, even at low confidence.
 *  - A low-confidence result that still matches the target is graded as the match it is,
 *    with a calm note that says how confident Sign-Speak was.
 *  - When Sign-Speak catches the target inside a longer read with extra words, it passes
 *    with a transparent note explaining what Sign-Speak heard.
 */

import { evaluateAttempt, compareWords, tokenize } from "./matcher.js";

export const PASS_MIN = 90;
export const ALMOST_MIN = 50;
export const MASTERY_MIN = PASS_MIN;

/** Clips shorter than this often come back empty from Sign-Speak, so coach a longer take. */
export const SHORT_CLIP_SECONDS = 2.5;

export const HONEST_LINE =
  "Graded by Sign-Speak's ASL recognition AI — measures whether an ASL recognizer understood your sign (not finger-by-finger scoring).";

export const TRY_AGAIN_TIPS = [
  "Step back so the camera sees you from your waist to the top of your head, with good light on your face and hands.",
  "Slow the signer down to 0.35x, copy each movement, and hold your finishing pose for half a second before you stop.",
];

export function gradeBand(score) {
  const s = clampScore(score);
  if (s >= PASS_MIN) return "passed";
  if (s >= ALMOST_MIN) return "almost";
  return "try-again";
}

export function clampScore(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(100, Math.round(x)));
}

const BAND_BADGE = {
  passed: "Passed — Nailed it!",
  almost: "Almost there",
  "try-again": "Try again",
};

function recognizedDiff(target, acceptedVariants, recognizedText) {
  // A recognized word counts as matched if it appears in the target or any accepted variant.
  const accepted = new Set([target, ...acceptedVariants].flatMap((t) => tokenize(t)));
  const targetWords = new Set(tokenize(target));
  return tokenize(recognizedText).map((word) => ({
    word,
    status: targetWords.has(word) ? "matched" : accepted.has(word) ? "matched" : "extra",
  }));
}

/** "Please." -> "Please" for display inside a sentence. */
function displayText(text) {
  return String(text || "").trim().replace(/[.!?]+$/, "");
}

function confidencePercent(confidence) {
  return typeof confidence === "number" && Number.isFinite(confidence) ? Math.round(confidence * 100) + "%" : null;
}

/**
 * @param {number|null} [durationSeconds] Length of the learner's recorded clip, if known.
 */
export function gradeAttempt({ target, acceptedVariants = [], recognizedText = "", confidence = null, durationSeconds = null }) {
  const variants = (acceptedVariants || []).filter(Boolean);
  const evaluation = evaluateAttempt({ target, acceptedVariants: variants, recognizedText, confidence });
  // Always keep whatever Sign-Speak returned, even when it was not confident.
  const recognized = String(evaluation.recognizedText || "").trim();
  const unclear = evaluation.outcome === "unclear";
  const recognizedClearly = !unclear;
  const lowConfidence = Boolean(evaluation.lowConfidence);
  const containedInLongerRead = Boolean(evaluation.containedInLongerRead);
  const pct = confidencePercent(evaluation.confidence);

  let score;
  if (unclear) {
    score = 0;
  } else if (evaluation.outcome === "matched") {
    // Sign-Speak understood the target (exact, synonym, accepted variant, or target inside longer read) -> a pass.
    score = Math.max(PASS_MIN, clampScore(evaluation.score));
  } else {
    // Partial overlap: use the word-level similarity, but never show a partial as a pass.
    score = Math.min(PASS_MIN - 1, clampScore(evaluation.score));
  }
  score = clampScore(score);
  const band = gradeBand(score);

  let targetWords = evaluation.comparison?.targetDiff || compareWords(target, recognized).targetDiff;
  let recWords = recognizedDiff(target, variants, recognized);

  // On a pass, any target word not said literally was covered by an accepted variant / same meaning,
  // so show it as credited ("same meaning") rather than missed.
  if (band === "passed") {
    targetWords = targetWords.map((t) => (t.status === "missed" ? { ...t, status: "equivalent" } : t));
  }

  const dur = Number(durationSeconds);
  const hasDuration = durationSeconds !== null && durationSeconds !== undefined && Number.isFinite(dur) && dur > 0;
  const shortClip = hasDuration && dur < SHORT_CLIP_SECONDS;
  // Show one decimal, but never round a short clip up to "2.5s".
  const durLabel = shortClip && Number(dur.toFixed(1)) >= SHORT_CLIP_SECONDS ? dur.toFixed(2) : dur.toFixed(1);

  let message;
  const noteParts = [];
  if (band === "passed") {
    message = "Sign-Speak understood your sign as “" + displayText(target) + "”. Great work!";
    if (containedInLongerRead) {
      noteParts.push("Sign-Speak caught “" + displayText(target) + "” inside a longer read (heard: “" + displayText(recognized) + "”).");
    }
    if (lowConfidence && pct) {
      noteParts.push("Low confidence (" + pct + ") — Sign-Speak still matched the sign.");
    }
  } else if (band === "almost") {
    message = "Sign-Speak heard: “" + displayText(recognized) + "” — part of it matched. Try once more!";
  } else if (!recognized) {
    message = shortClip
      ? "Clip was very short (" + durLabel + "s) — Sign-Speak can miss quick signs. Try recording for at least 3 seconds, pausing a beat before and after your sign."
      : "No sign recognized clearly.";
  } else if (unclear) {
    // Low-confidence text that did not match: show it honestly instead of hiding it.
    message = "Sign-Speak heard: “" + displayText(recognized) + "” (low confidence" + (pct ? ", " + pct : "") + ").";
  } else {
    message = "Sign-Speak heard: “" + displayText(recognized) + "” — try signing “" + displayText(target) + "” again.";
  }
  const note = noteParts.join(" ");

  // Coaching for a miss: a short clip gets the "record longer" tip first.
  let tips = [];
  if (band === "try-again") {
    tips = TRY_AGAIN_TIPS.slice();
    if (shortClip && recognized) {
      tips.unshift("Your clip was only " + durLabel + "s. Aim for about 3 seconds, pausing a beat before and after your sign.");
    }
  }

  return {
    score,
    band,
    badge: BAND_BADGE[band],
    message,
    note,
    honest: HONEST_LINE,
    target,
    recognizedText: recognized,
    recognizedClearly,
    lowConfidence,
    containedInLongerRead,
    targetWords,
    recognizedWords: recWords,
    tips,
    evaluation,
  };
}
