/**
 * Clear, honest 0-100 grade built on top of the Sign-Speak recognition result.
 *
 * The grade measures whether Sign-Speak's ASL recognition AI understood the learner's sign
 * as the target word/phrase (meaning match). It is NOT finger-by-finger scoring.
 *
 *   90-100  Passed     (green)
 *   50-89   Almost     (amber)
 *    0-49   Try again  (coral)
 */

import { evaluateAttempt, compareWords, tokenize, normalizeText } from "./matcher.js";

export const PASS_MIN = 90;
export const ALMOST_MIN = 50;
export const MASTERY_MIN = PASS_MIN;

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

/**
 * @returns {{score:number, band:string, badge:string, message:string, honest:string,
 *   target:string, recognizedText:string, recognizedClearly:boolean,
 *   targetWords:{word:string,status:string}[], recognizedWords:{word:string,status:string}[],
 *   tips:string[], evaluation:object}}
 */
export function gradeAttempt({ target, acceptedVariants = [], recognizedText = "", confidence = null }) {
  const variants = (acceptedVariants || []).filter(Boolean);
  const evaluation = evaluateAttempt({ target, acceptedVariants: variants, recognizedText, confidence });
  const recognized = String(evaluation.recognizedText || "").trim();
  const recognizedClearly = evaluation.outcome !== "unclear";

  let score;
  if (!recognizedClearly) {
    score = 0;
  } else if (evaluation.outcome === "matched") {
    // Sign-Speak understood the target (exact, synonym, or accepted variant) -> a pass.
    score = Math.max(PASS_MIN, clampScore(evaluation.score));
  } else {
    // Partial overlap: use the word-level similarity, but never show a partial as a pass.
    score = Math.min(PASS_MIN - 1, clampScore(evaluation.score));
  }
  score = clampScore(score);
  const band = gradeBand(score);

  let targetWords = evaluation.comparison?.targetDiff || compareWords(target, recognized).targetDiff;
  let recWords = recognizedDiff(target, variants, recognizedClearly ? recognized : "");

  // If an accepted variant (not the literal target) was recognized, credit the target words too.
  if (evaluation.outcome === "matched" && evaluation.matchedVariant && normalizeText(evaluation.matchedVariant) !== normalizeText(target)) {
    targetWords = targetWords.map((t) => (t.status === "missed" ? { ...t, status: "equivalent" } : t));
  }

  let message;
  if (band === "passed") {
    message = "Sign-Speak understood your sign as “" + target.replace(/[.!?]+$/, "") + "”. Great work!";
  } else if (band === "almost") {
    message = "Sign-Speak understood part of it. Compare the words below, then try once more.";
  } else if (!recognizedClearly) {
    message = recognized
      ? "Sign-Speak was not sure what it saw this time."
      : "No sign recognized clearly.";
  } else {
    message = "Sign-Speak understood something different this time. Watch the signer again and copy it slowly.";
  }

  return {
    score,
    band,
    badge: BAND_BADGE[band],
    message,
    honest: HONEST_LINE,
    target,
    recognizedText: recognizedClearly ? recognized : "",
    recognizedClearly,
    targetWords,
    recognizedWords: recWords,
    tips: band === "try-again" ? TRY_AGAIN_TIPS.slice() : [],
    evaluation,
  };
}
