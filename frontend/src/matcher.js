/**
 * Normalized ASL -> English comparison engine for Sign & Check.
 *
 * Honest framing: Sign-Speak returns recognized English text + a confidence score,
 * not handshape or movement diagnostics. We compare meaning fairly using normalization,
 * accepted variants, simple synonyms, whole-word containment inside longer reads,
 * and word-level overlap.
 */

export const LOW_CONFIDENCE_THRESHOLD = 0.6;

const NUMBER_WORDS = new Map([
  ["0", "zero"],
  ["1", "one"],
  ["2", "two"],
  ["3", "three"],
  ["4", "four"],
  ["5", "five"],
  ["6", "six"],
  ["7", "seven"],
  ["8", "eight"],
  ["9", "nine"],
  ["10", "ten"],
]);

const CANONICAL_SYNONYMS = new Map([
  ["hi", "hello"],
  ["hey", "hello"],
  ["thanks", "thank"],
  ["books", "book"],
  ["ok", "okay"],
  ["restroom", "bathroom"],
  // v8: unambiguous bathroom synonyms ("bath" is deliberately NOT mapped: "take a bath" is a different sign).
  ["bathrooms", "bathroom"],
  ["restrooms", "bathroom"],
  ["washroom", "bathroom"],
  ["washrooms", "bathroom"],
  ["toilet", "bathroom"],
  ["toilets", "bathroom"],
  ["im", "i am"],
  ["lets", "let us"],
  ["dont", "do not"],
  ["cant", "cannot"],
  ["youre", "you are"],
  ["wheres", "where is"],
  ["everyday", "every day"],
]);

const FILLER_WORDS = new Set(["a", "an", "the"]);

/**
 * Normalizes an English string into comparable lowercase words.
 */
export function normalizeText(text) {
  if (!text || typeof text !== "string") return "";
  const cleaned = text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  const tokens = cleaned
    .split(" ")
    .flatMap((tok) => {
      const numMapped = NUMBER_WORDS.get(tok) || tok;
      const synMapped = CANONICAL_SYNONYMS.get(numMapped) || numMapped;
      return synMapped.split(" ");
    })
    .filter(Boolean);

  return tokens.join(" ");
}

export function tokenize(text) {
  const norm = normalizeText(text);
  return norm ? norm.split(" ") : [];
}

function contentTokens(text) {
  const all = tokenize(text);
  const nonFiller = all.filter((w) => !FILLER_WORDS.has(w));
  return nonFiller.length > 0 ? nonFiller : all;
}

/**
 * Returns true if every token in needle appears contiguously as whole words in haystack,
 * and haystack is strictly longer than needle (e.g. "Please, please. Tom is sympathetic."
 * contains ["please"], or "I'm sorry." contains ["sorry"]).
 */
export function hasContiguousTokens(haystack, needle) {
  if (!needle.length || haystack.length <= needle.length) return false;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Computes word-level comparison between target phrase and recognized text.
 */
export function compareWords(targetText, recognizedText) {
  const targetTokens = tokenize(targetText);
  const recognizedTokens = tokenize(recognizedText);
  const recBag = new Map();
  for (const t of recognizedTokens) {
    recBag.set(t, (recBag.get(t) || 0) + 1);
  }

  const targetDiff = targetTokens.map((word) => {
    const count = recBag.get(word) || 0;
    if (count > 0) {
      recBag.set(word, count - 1);
      return { word, status: "matched" };
    }
    return { word, status: FILLER_WORDS.has(word) ? "optional" : "missed" };
  });

  const targetSet = new Set(targetTokens);
  const extraWords = recognizedTokens.filter((w) => !targetSet.has(w) && !FILLER_WORDS.has(w));

  const contentTargets = targetDiff.filter((t) => !FILLER_WORDS.has(t.word));
  const matchedContent = contentTargets.filter((t) => t.status === "matched").length;
  const recall = contentTargets.length > 0 ? matchedContent / contentTargets.length : 0;

  const contentRec = recognizedTokens.filter((w) => !FILLER_WORDS.has(w));
  const matchedRec = contentRec.filter((w) => targetSet.has(w)).length;
  const precision = contentRec.length > 0 ? matchedRec / contentRec.length : 0;

  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  return {
    targetDiff,
    extraWords,
    recall,
    precision,
    f1,
  };
}

/**
 * Evaluates a Sign-Speak translation against a target phrase and optional accepted variants.
 * Returns one of 3 clear, honest outcomes:
 *  - "matched": Recognized as your target (exact, accepted variant, or whole target clearly present inside a longer read)
 *  - "different": Recognized as something else
 *  - "unclear": Nothing recognized (empty text), or low-confidence text that does not match the target
 *
 * Low confidence alone never overrides a real match: if Sign-Speak's text matches the target
 * (or an accepted variant, or contains the whole target phrase inside a longer read),
 * the result is "matched" and lowConfidence / containedInLongerRead are flagged so the UI can
 * say so transparently. The recognized text is always preserved.
 */
export function evaluateAttempt({ target, acceptedVariants = [], recognizedText = "", confidence = null }) {
  const trimmed = String(recognizedText ?? "").trim();
  const numericConf = typeof confidence === "number" && Number.isFinite(confidence) ? confidence : null;
  const lowConfidence = numericConf !== null && numericConf < LOW_CONFIDENCE_THRESHOLD;

  const candidates = [target, ...acceptedVariants].filter(Boolean);
  const recContent = contentTokens(trimmed);
  let best = null;
  for (const candidate of candidates) {
    const comp = compareWords(candidate, trimmed);
    const candContent = contentTokens(candidate);
    const exactNorm =
      (normalizeText(candidate) === normalizeText(trimmed) && normalizeText(trimmed) !== "") ||
      (candContent.length > 0 && candContent.length === recContent.length && candContent.every((w, idx) => w === recContent[idx]));
    const score = exactNorm ? 1 : comp.f1;
    if (!best || score > best.score) {
      best = { candidate, comp, score, exactNorm, contained: false };
    }
  }

  // Primary visual diff is always shown against the main target phrase unless a variant matched cleanly
  const primaryDiff = compareWords(target, trimmed);
  const directMatch =
    Boolean(trimmed) &&
    Boolean(best) &&
    (best.exactNorm || best.score >= 0.78 || (best.comp.recall >= 0.85 && best.comp.precision >= 0.65));

  // If Sign-Speak inserted extra filler around the actual target word/phrase
  // (e.g., "Please, please. Tom is sympathetic." for "Please", or "I'm sorry." for "Sorry"),
  // check if the whole target or an accepted variant appears contiguously as whole words.
  let containedMatch = null;
  if (!directMatch && trimmed && recContent.length > 0) {
    for (const candidate of candidates) {
      const candContent = contentTokens(candidate);
      if (hasContiguousTokens(recContent, candContent)) {
        containedMatch = candidate;
        break;
      }
    }
  }

  const isMatch = directMatch || Boolean(containedMatch);
  const containedInLongerRead = !directMatch && Boolean(containedMatch);

  if (!trimmed || (lowConfidence && !isMatch)) {
    return {
      outcome: "unclear",
      headline: "Couldn't read that clearly yet",
      summary:
        "Sign-Speak wasn't confident enough in this clip. Try brightening your front lighting, stepping slightly back so both hands stay in frame, and signing at a natural conversational pace.",
      score: 0,
      confidence: numericConf,
      lowConfidence,
      containedInLongerRead: false,
      recognizedText: trimmed,
      comparison: primaryDiff,
      matchedVariant: null,
    };
  }

  if (isMatch) {
    return {
      outcome: "matched",
      headline: "Understood as your target",
      summary: containedInLongerRead
        ? "Sign-Speak caught your target sign inside a longer read."
        : "IRIS 5 recognized your signing with the same meaning as the target phrase. Great natural clarity!",
      score: containedInLongerRead ? 90 : Math.round(best.score * 100),
      confidence: numericConf,
      lowConfidence,
      containedInLongerRead,
      recognizedText: trimmed,
      comparison: primaryDiff,
      matchedVariant: containedInLongerRead ? containedMatch : best.candidate,
    };
  }

  return {
    outcome: "different",
    headline: "Recognized as something else",
    summary:
      "IRIS 5 read clear signing, but interpreted it differently than the target phrase. Compare the words below, adjust framing or pace, and try another natural take.",
    score: Math.round((best?.score || 0) * 100),
    confidence: numericConf,
    lowConfidence,
    containedInLongerRead: false,
    recognizedText: trimmed,
    comparison: primaryDiff,
    matchedVariant: null,
  };
}
