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

import { SIGNER_AVATARS, normalizeAvatarId, avatarLabel, resolveReferenceAction, getPreferredAvatar } from "../frontend/src/avatars.js";
import { setPreferredAvatar, getStoredAvatar } from "../frontend/src/storage.js";

test("SIGNER_AVATARS lists all 5 built-in Sign-Speak avatars with friendly labels", () => {
  assert.deepEqual(SIGNER_AVATARS.map((x) => x.id), ["default-female", "default-male", "v2-subject-1", "v2-subject-2", "v2-subject-3"]);
  for (const x of SIGNER_AVATARS) assert.ok(x.label.length > 3);
  assert.equal(normalizeAvatarId("bogus"), "default-female");
  assert.equal(normalizeAvatarId("v2-subject-3"), "v2-subject-3");
  assert.equal(avatarLabel("default-male"), "Male signer");
});

test("avatar preference is stored locally and invalid values fall back to default-female", () => {
  const mem = new Map();
  globalThis.window = { localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) } };
  let s = { preferences: { highContrast: false, largeText: false, avatar: "default-female" } };
  assert.equal(getStoredAvatar(s), "default-female");
  s = setPreferredAvatar(s, "v2-subject-2");
  assert.equal(getStoredAvatar(s), "v2-subject-2");
  assert.equal(getPreferredAvatar(s), "v2-subject-2");
  assert.equal(JSON.parse([...mem.values()][0]).preferences.avatar, "v2-subject-2");
  s = setPreferredAvatar(s, "<script>");
  assert.equal(getStoredAvatar(s), "default-female");
  assert.equal(getStoredAvatar({ preferences: {} }), "default-female");
  delete globalThis.window;
});

test("resolveReferenceAction: cached clip only for default-female, demo note otherwise, generate when proxy connected", () => {
  const refs = { "greet-hello-meet": { avatar: "default-female" } };
  const base = { cachedRefs: refs, sessionCache: new Map(), proxyUrl: "" };
  assert.equal(resolveReferenceAction({ ...base, phraseId: "greet-hello-meet", avatar: "default-female" }), "cached");
  assert.equal(resolveReferenceAction({ ...base, phraseId: "greet-hello-meet", avatar: "default-male" }), "demo_note");
  assert.equal(resolveReferenceAction({ ...base, phraseId: "family-book", avatar: "default-female" }), "demo_note");
  assert.equal(resolveReferenceAction({ ...base, phraseId: "greet-hello-meet", avatar: "v2-subject-1", proxyUrl: "https://w.example" }), "generate");
  const sess = new Map([["greet-hello-meet:v2-subject-1", { url: "x" }]]);
  assert.equal(resolveReferenceAction({ ...base, sessionCache: sess, phraseId: "greet-hello-meet", avatar: "v2-subject-1", proxyUrl: "https://w.example" }), "session");
});

test("index.html exposes an accessible labeled Signer Avatar select with all 5 options", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.ok(html.includes('<label for="select-signer-avatar"'));
  assert.ok(html.includes('id="select-signer-avatar"'));
  for (const id of ["default-female", "default-male", "v2-subject-1", "v2-subject-2", "v2-subject-3"]) {
    assert.ok(html.includes(`value="${id}"`), id);
  }
  assert.ok(html.includes('id="btn-generate-signer"'));
});
