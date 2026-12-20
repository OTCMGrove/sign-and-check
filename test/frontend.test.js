import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAttempt, normalizeText, compareWords } from "../frontend/src/matcher.js";
import { PRACTICE_DECKS, SAMPLE_CLIP_FIXTURE, CACHED_AVATAR_REFS, findPhrase } from "../frontend/src/decks.js";

test("normalizeText handles punctuation, case, numbers, and common synonyms", () => {
  assert.equal(normalizeText("Hello, Nice to Meet You!"), "hello nice to meet you");
  assert.equal(normalizeText("Hi!"), "hello");
  assert.equal(normalizeText("Everyday, 2 books."), "every day two book");
  assert.equal(normalizeText("I'm learning ASL."), "i am learning asl");
});

test("evaluateAttempt matches the real verified Sign-Speak IRIS 5 output for ASL BOOK", () => {
  const { phrase } = findPhrase(SAMPLE_CLIP_FIXTURE.deckId, SAMPLE_CLIP_FIXTURE.phraseId);
  const res = evaluateAttempt({
    target: phrase.target,
    acceptedVariants: phrase.acceptedVariants,
    recognizedText: SAMPLE_CLIP_FIXTURE.realSignSpeakResult.text,
    confidence: SAMPLE_CLIP_FIXTURE.realSignSpeakResult.confidence,
  });
  assert.equal(res.outcome, "matched");
  assert.equal(res.score, 100);
  assert.ok(res.confidence > 0.97);
});

test("evaluateAttempt flags low-confidence or empty recognition as unclear", () => {
  const lowConf = evaluateAttempt({
    target: "Thank you very much.",
    recognizedText: "Thank you",
    confidence: 0.42,
  });
  assert.equal(lowConf.outcome, "unclear");

  const empty = evaluateAttempt({
    target: "Book",
    recognizedText: "   ",
    confidence: 0.91,
  });
  assert.equal(empty.outcome, "unclear");
});

test("evaluateAttempt flags clear but mismatched recognition as different with word diff", () => {
  const res = evaluateAttempt({
    target: "Where is the bathroom?",
    recognizedText: "Good morning my friend",
    confidence: 0.92,
  });
  assert.equal(res.outcome, "different");
  assert.ok(res.comparison.extraWords.includes("morning"));
});

test("evaluateAttempt accepts natural synonyms and contractions", () => {
  const res = evaluateAttempt({
    target: "Hello, nice to meet you.",
    acceptedVariants: ["Hi, nice to meet you"],
    recognizedText: "Hi nice to meet you!",
    confidence: 0.89,
  });
  assert.equal(res.outcome, "matched");
});

test("compareWords identifies matched and missed tokens cleanly", () => {
  const diff = compareWords("I need water, please.", "I need water");
  assert.equal(diff.targetDiff.find((t) => t.word === "water").status, "matched");
  assert.equal(diff.targetDiff.find((t) => t.word === "please").status, "missed");
});

test("All practice decks have valid unique IDs, tips, and at least 16 total phrases", () => {
  const ids = new Set();
  let total = 0;
  for (const deck of PRACTICE_DECKS) {
    assert.ok(deck.id && deck.title && deck.description);
    for (const p of deck.phrases) {
      assert.equal(ids.has(p.id), false, `Duplicate phrase id: ${p.id}`);
      ids.add(p.id);
      assert.ok(p.target && p.paceTip && p.framingTip);
      total++;
    }
  }
  assert.ok(total >= 16);
  assert.ok(SAMPLE_CLIP_FIXTURE.attribution.licenseUrl.includes("creativecommons.org"));
});

test("CACHED_AVATAR_REFS references valid deck phrase and local verified MP4", () => {
  const ref = CACHED_AVATAR_REFS["greet-hello-meet"];
  assert.ok(ref);
  assert.equal(ref.model, "slg.3.sm");
  assert.ok(ref.videoUrl.endsWith("avatar_hello_slg3.mp4"));
  const { phrase } = findPhrase(ref.deckId, ref.phraseId);
  assert.equal(phrase.target, ref.text);
});
