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

import { SIGNER_AVATARS, normalizeAvatarId, avatarLabel, resolveReferenceAction, getPreferredAvatar, visibleAvatars, validateGeneration, resolveReferenceSource, cacheKey, VERIFIED_AVATAR_IDS, DEMO_HELLO_CLIPS, avatarThumb } from "../frontend/src/avatars.js";
import { setPreferredAvatar, getStoredAvatar } from "../frontend/src/storage.js";

test("SIGNER_AVATARS lists all 5 built-in Sign-Speak avatars with friendly labels", () => {
  assert.deepEqual(SIGNER_AVATARS.map((x) => x.id), ["default-female", "default-male", "v2-subject-1", "v2-subject-2", "v2-subject-3"]);
  for (const x of SIGNER_AVATARS) assert.ok(x.label.length > 3);
  assert.equal(normalizeAvatarId("bogus"), "default-female");
  assert.equal(normalizeAvatarId("v2-subject-3"), "v2-subject-3");
  assert.equal(avatarLabel("default-male"), "Signer B");
});

test("every signer uses a consistent Signer A-E label with no Woman/Man wording", async () => {
  const { avatarShortLabel } = await import("../frontend/src/avatars.js");
  const { readFileSync } = await import("node:fs");
  assert.deepEqual(SIGNER_AVATARS.map((x) => x.shortLabel), ["Signer A", "Signer B", "Signer C", "Signer D", "Signer E"]);
  assert.deepEqual(SIGNER_AVATARS.map((x) => avatarShortLabel(x.id)), ["Signer A", "Signer B", "Signer C", "Signer D", "Signer E"]);
  for (const x of SIGNER_AVATARS) {
    assert.match(x.shortLabel, /^Signer [A-E]$/);
    assert.ok(x.label.startsWith(x.shortLabel));
    assert.doesNotMatch(x.label + " " + x.shortLabel, /\b(wo)?man\b|female|male/i);
  }
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /\bWoman\b|\bMan\b/);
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

test("index.html has a simple top bar, Settings & Accessibility dialog, and signer choices container", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.ok(html.includes('id="signer-choices"'));
  assert.ok(html.includes('role="radiogroup"'));
  assert.ok(html.includes("Settings &amp; Accessibility"));
  for (const id of ["set-high-contrast", "set-large-text", "set-reduced-motion", "set-captions", "set-demo", "tech-status"]) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  for (const jargon of ["Live Proxy", "SLG", "IRIS 5", "Gloss", "Proxy"]) {
    assert.ok(!main.includes(jargon), "jargon in main: " + jargon);
  }
});

test("index.html links a clean SVG favicon that exists", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.ok(html.includes('<link rel="icon" href="./favicon.svg" type="image/svg+xml">'));
  const svg = readFileSync(new URL("../frontend/favicon.svg", import.meta.url), "utf8");
  assert.ok(svg.startsWith("<svg"));
  assert.ok(existsSync(new URL("../frontend/favicon.svg", import.meta.url)));
});

test("index.html offers the custom phrase text box and the 1-2-3 Copy & Sign Along controls", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.ok(html.includes("Or type any word or phrase you want to learn"));
  assert.ok(html.includes("Show Me How to Sign It"));
  assert.ok(html.includes('id="custom-input"'));
  for (const id of ["avatar-video", "camera-preview", "btn-record", "btn-stop", "btn-loop", "btn-hide-avatar", "btn-sample", "replay-avatar-video", "replay-you-video"]) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  for (const sp of ["0.25", "0.35", "0.5", "0.75", "1"]) assert.ok(html.includes('data-speed="' + sp + '"'), sp);
  assert.ok(html.includes("Hide avatar (test from memory)"));
  assert.ok(html.includes("Try Sample Clip"));
});

test("visibleAvatars shows only verified avatars, intersects the live list, and drops failed ones", () => {
  assert.deepEqual(visibleAvatars().map((a) => a.id), VERIFIED_AVATAR_IDS);
  assert.deepEqual(
    visibleAvatars({ upstreamIds: ["default-female", "default-male", "unknown-x"] }).map((a) => a.id),
    ["default-female", "default-male"],
  );
  assert.ok(!visibleAvatars({ failedIds: ["v2-subject-2"] }).some((a) => a.id === "v2-subject-2"));
  assert.deepEqual(visibleAvatars({ failedIds: VERIFIED_AVATAR_IDS }).map((a) => a.id), ["default-female"]);
});

test("validateGeneration requires a completed video from the requested avatar", () => {
  assert.equal(validateGeneration({ status: "completed", avatar: "default-male", output: { url: "https://x/y.mp4" } }, "default-male").ok, true);
  assert.equal(validateGeneration({ status: "completed", avatar: "default-female", output: { url: "https://x/y.mp4" } }, "default-male").reason, "avatar_mismatch");
  assert.equal(validateGeneration({ status: "completed", avatar: "default-male", output: null }, "default-male").reason, "no_video");
  assert.equal(validateGeneration({ status: "failed", avatar: "default-male", output: { url: "u" } }, "default-male").reason, "not_completed");
});

test("resolveReferenceSource: demo clips per avatar for Hello, session cache, live generate otherwise", async () => {
  const { existsSync } = await import("node:fs");
  const base = { text: "Hello, nice to meet you.", sessionCache: new Map() };
  for (const av of VERIFIED_AVATAR_IDS) {
    assert.equal(resolveReferenceSource({ ...base, phraseId: "greet-hello-meet", avatar: av, demoMode: true }), "demo_clip");
    assert.ok(existsSync(new URL("../frontend/" + DEMO_HELLO_CLIPS[av].replace("./", ""), import.meta.url)), av);
    assert.ok(existsSync(new URL("../frontend/" + avatarThumb(av).replace("./", ""), import.meta.url)), av);
    assert.equal(resolveReferenceSource({ ...base, phraseId: "greet-hello-meet", avatar: av, demoMode: false }), "generate");
  }
  assert.equal(resolveReferenceSource({ ...base, text: "Book", phraseId: "family-book", avatar: "default-male", demoMode: true }), "demo_unavailable");
  const sess = new Map([[cacheKey("Book", "v2-subject-1"), { url: "x" }]]);
  assert.equal(resolveReferenceSource({ phraseId: "family-book", text: "book ", avatar: "v2-subject-1", demoMode: false, sessionCache: sess }), "session");
  assert.notEqual(cacheKey("Book", "default-male"), cacheKey("Book", "default-female"));
});

import { readFileSync as rf } from "node:fs";
const htmlSrc = rf(new URL("../frontend/index.html", import.meta.url), "utf8");
const appSrc = rf(new URL("../frontend/src/app.js", import.meta.url), "utf8");
const cssSrc = rf(new URL("../frontend/styles/main.css", import.meta.url), "utf8");

test("speed options are 0.25x, 0.35x, 0.5x, 0.75x, 1x and 0.5x is the default", () => {
  const btns = [...htmlSrc.matchAll(/<button[^>]*class="[^"]*speed-btn[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(btns.map((b) => b.match(/data-speed="([\d.]+)"/)[1]), ["0.25", "0.35", "0.5", "0.75", "1"]);
  const pressed = btns.filter((b) => b.includes('aria-pressed="true"')).map((b) => b.match(/data-speed="([\d.]+)"/)[1]);
  assert.deepEqual(pressed, ["0.5"]);
  assert.match(appSrc, /const DEFAULT_SPEED = 0\.5;/);
  assert.match(appSrc, /let speed = DEFAULT_SPEED;/);
  assert.match(appSrc, /const SPEED_OPTIONS = \[0\.25, 0\.35, 0\.5, 0\.75, 1\];/);
  // defaultPlaybackRate is set too, so browsers (incl. mobile Safari) don't reset to 1x when a new clip loads
  assert.match(appSrc, /v\.defaultPlaybackRate = rate/);
  assert.match(appSrc, /"loadedmetadata", "loadeddata", "canplay", "play", "playing", "seeked", "ratechange"/);
});

test("Mirror view toggle exists on the stage controls, defaults On, and flips only the signer display", () => {
  assert.match(htmlSrc, /<button type="button" id="btn-mirror"[^>]*aria-pressed="true"[^>]*>Mirror view: On<\/button>/);
  assert.match(htmlSrc, /<video id="avatar-video" class="mirrored"/);
  assert.match(htmlSrc, /<video id="replay-avatar-video" class="mirrored"/);
  assert.match(appSrc, /let mirrorSigner = true;/);
  assert.match(appSrc, /el\.avatarVideo\.classList\.toggle\("mirrored", mirrorSigner\)/);
  assert.match(cssSrc, /video\.mirrored \{ transform: scaleX\(-1\); \}/);
  assert.match(cssSrc, /#camera-preview \{ transform: scaleX\(-1\); \}/);
  assert.match(htmlSrc, /<video id="recorded-preview" class="mirrored"/);
});

test("the recording sent to Sign-Speak is the raw, unmirrored camera stream (no canvas flip)", () => {
  assert.match(appSrc, /mediaRecorder = new MediaRecorder\(mediaStream,/);
  assert.doesNotMatch(appSrc, /canvas|drawImage|captureStream/i);
  assert.match(appSrc, /blob: recordedBlob,/);
});

test("mobile/DOM order: video panes, then Record bar, then speed/mirror controls, then signer picker", () => {
  const pos = (needle) => {
    const i = htmlSrc.indexOf(needle);
    assert.ok(i >= 0, "missing " + needle);
    return i;
  };
  const stage = pos('id="stage"');
  const camera = pos('id="camera-pane"');
  const record = pos('id="btn-record"');
  const controls = pos('class="avatar-controls"');
  const signer = pos('class="signer-row"');
  const status = pos('id="status-banner"');
  assert.ok(stage < camera && camera < record, "Record must come right after both video panes");
  assert.ok(record < controls, "Record must be above speed/mirror controls");
  assert.ok(controls < signer, "signer picker after secondary controls");
  assert.ok(signer < status);
  assert.equal((htmlSrc.match(/id="btn-record"/g) || []).length, 1);
  assert.equal((htmlSrc.match(/class="signer-row"/g) || []).length, 1);
  // Phone layout keeps signer above camera and sizes panes so both + Record fit on one screen
  assert.match(cssSrc, /#step-2 \.stage \.pane-media \{ aspect-ratio: auto; height: min\(27svh, 225px\); \}/);
});
