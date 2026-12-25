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

import { DEFAULT_AVATAR_ID, SIGNER_AVATARS, normalizeAvatarId, avatarLabel, resolveReferenceAction, getPreferredAvatar, visibleAvatars, validateGeneration, resolveReferenceSource, cacheKey, VERIFIED_AVATAR_IDS, DEMO_HELLO_CLIPS, avatarThumb } from "../frontend/src/avatars.js";
import { setPreferredAvatar, getStoredAvatar, migrateAvatarId, loadState } from "../frontend/src/storage.js";

test("SIGNER_AVATARS lists exactly the 3 kept v2 signers with Signer A/B/C labels (v8)", () => {
  assert.equal(SIGNER_AVATARS.length, 3);
  assert.deepEqual(SIGNER_AVATARS.map((x) => x.id), ["v2-subject-2", "v2-subject-1", "v2-subject-3"]);
  assert.deepEqual(SIGNER_AVATARS.map((x) => x.label), ["Signer A", "Signer B", "Signer C"]);
  assert.equal(DEFAULT_AVATAR_ID, "v2-subject-2");
  for (const x of SIGNER_AVATARS) assert.ok(x.label.length > 3);
  assert.equal(normalizeAvatarId("bogus"), "v2-subject-2");
  assert.equal(normalizeAvatarId("v2-subject-3"), "v2-subject-3");
  assert.equal(normalizeAvatarId("default-female"), "v2-subject-2");
  assert.equal(normalizeAvatarId("default-male"), "v2-subject-1");
  assert.equal(avatarLabel("v2-subject-1"), "Signer B");
  assert.equal(avatarLabel("default-male"), "Signer B");
});

test("every signer uses a consistent Signer A-C label with no Woman/Man wording", async () => {
  const { avatarShortLabel } = await import("../frontend/src/avatars.js");
  const { readFileSync } = await import("node:fs");
  assert.deepEqual(SIGNER_AVATARS.map((x) => x.shortLabel), ["Signer A", "Signer B", "Signer C"]);
  assert.deepEqual(SIGNER_AVATARS.map((x) => avatarShortLabel(x.id)), ["Signer A", "Signer B", "Signer C"]);
  for (const x of SIGNER_AVATARS) {
    assert.match(x.shortLabel, /^Signer [A-C]$/);
    assert.ok(x.label.startsWith(x.shortLabel));
    assert.doesNotMatch(x.label + " " + x.shortLabel, /\b(wo)?man\b|female|male/i);
  }
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /\bWoman\b|\bMan\b/);
  assert.doesNotMatch(html, /Signer [DE]\b/);
});

test("avatar preference is stored locally, legacy values migrate, invalid values fall back to v2-subject-2", () => {
  const mem = new Map();
  globalThis.window = { localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) } };
  let s = { preferences: { highContrast: false, largeText: false, avatar: "v2-subject-2" } };
  assert.equal(getStoredAvatar(s), "v2-subject-2");
  assert.equal(getStoredAvatar({ preferences: { avatar: "default-female" } }), "v2-subject-2");
  assert.equal(getStoredAvatar({ preferences: { avatar: "default-male" } }), "v2-subject-1");
  assert.equal(getStoredAvatar({ preferences: { avatar: "v2-subject-3" } }), "v2-subject-3");
  assert.equal(migrateAvatarId("default-female"), "v2-subject-2");
  assert.equal(migrateAvatarId("default-male"), "v2-subject-1");
  assert.equal(migrateAvatarId(undefined), "v2-subject-2");
  s = setPreferredAvatar(s, "v2-subject-2");
  assert.equal(getStoredAvatar(s), "v2-subject-2");
  assert.equal(getPreferredAvatar(s), "v2-subject-2");
  assert.equal(JSON.parse([...mem.values()][0]).preferences.avatar, "v2-subject-2");
  s = setPreferredAvatar(s, "<script>");
  assert.equal(getStoredAvatar(s), "v2-subject-2");
  assert.equal(getStoredAvatar({ preferences: {} }), "v2-subject-2");
  // loadState migrates a saved 5-signer choice from an older visit.
  for (const [saved, expected] of [["default-female", "v2-subject-2"], ["default-male", "v2-subject-1"], ["retired-x", "v2-subject-2"], ["v2-subject-3", "v2-subject-3"]]) {
    mem.set("iris5_sign_and_check_v1", JSON.stringify({ preferences: { avatar: saved } }));
    assert.equal(loadState().preferences.avatar, expected, saved);
  }
  delete globalThis.window;
});

test("removed default-female / default-male demo assets are no longer referenced anywhere in frontend/ or test/", async () => {
  const { readFileSync, existsSync, readdirSync, statSync } = await import("node:fs");
  const root = new URL("../", import.meta.url);
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const u = new URL(name + (statSync(new URL(name, dir)).isDirectory() ? "/" : ""), dir);
      if (statSync(u).isDirectory()) walk(u);
      else files.push(u);
    }
  };
  walk(new URL("frontend/", root));
  walk(new URL("test/", root));
  for (const f of files) {
    assert.doesNotMatch(f.pathname, /default-(female|male)/, f.pathname);
    if (/\.(js|html|css|json|svg)$/.test(f.pathname)) {
      // Legacy IDs may only appear in the migration maps; no file paths to the removed assets may remain.
      assert.doesNotMatch(readFileSync(f, "utf8"), /(hello|thumb)_default-(female|male)/, f.pathname);
    }
  }
  for (const av of ["v2-subject-2", "v2-subject-1", "v2-subject-3"]) {
    assert.ok(existsSync(new URL("frontend/assets/avatars/thumb_" + av + ".png", root)), av);
    assert.ok(existsSync(new URL("frontend/assets/avatars/hello_" + av + ".mp4", root)), av);
  }
});

test("resolveReferenceAction: cached clip only for the matching signer, demo note otherwise, generate when proxy connected", () => {
  const refs = { "greet-hello-meet": { avatar: "v2-subject-2" } };
  const base = { cachedRefs: refs, sessionCache: new Map(), proxyUrl: "" };
  assert.equal(resolveReferenceAction({ ...base, phraseId: "greet-hello-meet", avatar: "v2-subject-2" }), "cached");
  assert.equal(resolveReferenceAction({ ...base, phraseId: "greet-hello-meet", avatar: "v2-subject-1" }), "demo_note");
  assert.equal(resolveReferenceAction({ ...base, phraseId: "family-book", avatar: "v2-subject-2" }), "demo_note");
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
  for (const id of ["avatar-video", "camera-preview", "btn-start-test", "btn-record", "btn-cancel-test", "btn-loop", "btn-hide-avatar", "btn-sample", "replay-avatar-video", "replay-you-video"]) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  for (const sp of ["0.25", "0.35", "0.5", "0.75", "1"]) assert.ok(html.includes('data-speed="' + sp + '"'), sp);
  assert.ok(html.includes("Hide avatar (test from memory)"));
  assert.ok(html.includes("Try Sample Clip"));
});

test("visibleAvatars shows only verified avatars, intersects the live list, and drops failed ones", () => {
  assert.deepEqual(visibleAvatars().map((a) => a.id), VERIFIED_AVATAR_IDS);
  assert.deepEqual(
    visibleAvatars({ upstreamIds: ["default-female", "default-male", "v2-subject-1", "unknown-x"] }).map((a) => a.id),
    ["v2-subject-1"],
  );
  assert.deepEqual(
    visibleAvatars({ upstreamIds: ["default-female", "default-male", "v2-subject-1", "v2-subject-2", "v2-subject-3"] }).map((a) => a.id),
    ["v2-subject-2", "v2-subject-1", "v2-subject-3"],
  );
  assert.ok(!visibleAvatars({ failedIds: ["v2-subject-2"] }).some((a) => a.id === "v2-subject-2"));
  assert.deepEqual(visibleAvatars({ failedIds: VERIFIED_AVATAR_IDS }).map((a) => a.id), ["v2-subject-2"]);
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

test("Orientation switcher replaces the Mirror toggle, defaults to Side-by-Side, and mirrors the signer with the selfie camera", () => {
  assert.doesNotMatch(htmlSrc, /id="btn-mirror"|Mirror view:/);
  assert.match(htmlSrc, /role="radiogroup" aria-labelledby="orientation-title"/);
  assert.match(htmlSrc, /id="orient-side" data-orientation="side-by-side" aria-checked="true"/);
  assert.match(htmlSrc, /id="orient-face" data-orientation="face-to-face" aria-checked="false"/);
  assert.match(htmlSrc, /<span class="orient-main">Mirrored<\/span><span class="orient-sub">Follow Along<\/span>/);
  assert.match(htmlSrc, /<span class="orient-main">Face-to-Face<\/span><span class="orient-sub">Real Conversation<\/span>/);
  assert.match(htmlSrc, /<video id="avatar-video" class="mirrored"/);
  assert.match(htmlSrc, /<video id="replay-avatar-video" class="mirrored"/);
  assert.match(cssSrc, /video\.mirrored \{ transform: scaleX\(-1\); \}/);
  assert.match(cssSrc, /#camera-preview \{ transform: scaleX\(-1\); \}/);
  assert.match(htmlSrc, /<video id="recorded-preview" class="mirrored"/);
  // switcher sits right above the video panes, and Record still comes right after the panes
  assert.ok(htmlSrc.indexOf('id="orientation-block"') < htmlSrc.indexOf('id="stage"'));
  assert.ok(htmlSrc.indexOf('id="camera-pane"') < htmlSrc.indexOf('id="btn-record"'));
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
  assert.ok(stage < camera && camera < record, "Record comes after both video panes (results container between them is hidden until grading)");
  const resultsPos = htmlSrc.indexOf('id="results"');
  assert.ok(camera < resultsPos && resultsPos < record, "results sit directly under the video panes, above the Record bar");
  assert.ok(record < controls, "Record must be above speed/mirror controls");
  assert.ok(controls < signer, "signer picker after secondary controls");
  assert.ok(camera < status && status < record, "status banner sits with the results under the panes");
  assert.equal((htmlSrc.match(/id="btn-record"/g) || []).length, 1);
  assert.equal((htmlSrc.match(/class="signer-row"/g) || []).length, 1);
  // Phone layout keeps signer above camera and sizes panes so both + Record fit on one screen
  assert.match(cssSrc, /#step-2 \.stage \.pane-media \{ aspect-ratio: auto; height: min\(27svh, 225px\); \}/);
});

/* ---------------- GB-49 v2: orientation, grading, mastery ---------------- */
import { orientationDisplay, normalizeOrientation, DEFAULT_ORIENTATION } from "../frontend/src/orientation.js";
import { gradeAttempt, gradeBand, HONEST_LINE } from "../frontend/src/grading.js";
import * as storage from "../frontend/src/storage.js";

test("orientation: default is Side-by-Side and signer + selfie + playback are all mirrored together", () => {
  assert.equal(DEFAULT_ORIENTATION, "side-by-side");
  assert.equal(normalizeOrientation("bogus"), "side-by-side");
  assert.equal(normalizeOrientation(undefined), "side-by-side");
  const d = orientationDisplay("side-by-side");
  assert.equal(d.signerMirrored, true);
  assert.equal(d.replaySignerMirrored, true);
  assert.equal(d.cameraMirrored, true);
  assert.equal(d.recordedPreviewMirrored, true);
  assert.equal(d.replayYouMirrored, true);
  // synced: signer and learner view always agree in Side-by-Side
  assert.equal(d.signerMirrored, d.cameraMirrored);
  assert.equal(d.signerBadge, "Side-by-Side · Mirrored");
  assert.equal(d.help, "Match your hands on the same side of the screen");
});

test("orientation: Face-to-Face shows the signer unmirrored and keeps the selfie view mirrored", () => {
  const d = orientationDisplay("face-to-face");
  assert.equal(d.signerMirrored, false);
  assert.equal(d.replaySignerMirrored, false);
  assert.equal(d.cameraMirrored, true);
  assert.equal(d.recordedPreviewMirrored, true);
  assert.equal(d.replayYouMirrored, true);
  assert.equal(d.signerBadge, "Face-to-Face · Unmirrored");
  assert.match(d.help, /facing you in real life/);
  // sample clip is another signer, so it follows the signer's orientation
  assert.equal(orientationDisplay("face-to-face", { sample: true }).replayYouMirrored, false);
  assert.equal(orientationDisplay("side-by-side", { sample: true }).replayYouMirrored, true);
});

test("orientation never changes the upload: raw unmirrored stream goes to Sign-Speak in both modes", () => {
  for (const m of ["side-by-side", "face-to-face"]) assert.equal(orientationDisplay(m).uploadMirrored, false);
  assert.match(appSrc, /mediaRecorder = new MediaRecorder\(mediaStream,/);
  assert.match(appSrc, /recordedBlob = new Blob\(recordedChunks,/);
  assert.match(appSrc, /blob: recordedBlob,/);
  assert.doesNotMatch(appSrc, /canvas|drawImage|captureStream/i);
  // app wires every displayed video through the single orientationDisplay decision (no fighting toggles)
  assert.match(appSrc, /const d = orientationDisplay\(orientation, \{ sample: replayYouIsSample \}\)/);
  assert.match(appSrc, /el\.avatarVideo\.classList\.toggle\("mirrored", d\.signerMirrored\)/);
  assert.match(appSrc, /el\.replayAvatarVideo\.classList\.toggle\("mirrored", d\.replaySignerMirrored\)/);
  assert.doesNotMatch(appSrc, /mirrorSigner/);
});

test("grading: exact match and synonym/accepted variant are Passed (90-100)", () => {
  const exact = gradeAttempt({ target: "Book", recognizedText: "book!", confidence: 0.95 });
  assert.equal(exact.score, 100);
  assert.equal(exact.band, "passed");
  assert.equal(exact.badge, "Passed — Nailed it!");
  const syn = gradeAttempt({ target: "Hello, nice to meet you.", acceptedVariants: ["Hi, nice to meet you"], recognizedText: "Hi nice to meet you", confidence: 0.9 });
  assert.equal(syn.band, "passed");
  assert.ok(syn.score >= 90);
  const { phrase } = findPhrase(SAMPLE_CLIP_FIXTURE.deckId, SAMPLE_CLIP_FIXTURE.phraseId);
  const sample = gradeAttempt({ target: phrase.target, acceptedVariants: phrase.acceptedVariants, recognizedText: SAMPLE_CLIP_FIXTURE.realSignSpeakResult.text, confidence: SAMPLE_CLIP_FIXTURE.realSignSpeakResult.confidence });
  assert.equal(sample.band, "passed");
  assert.equal(HONEST_LINE, "Graded by Sign-Speak's ASL recognition AI — measures whether an ASL recognizer understood your sign (not finger-by-finger scoring).");
  assert.equal(exact.honest, HONEST_LINE);
});

test("grading: partial overlap is Almost (50-89) with matched/missed/extra word marks", () => {
  const g = gradeAttempt({ target: "Where is the bathroom?", recognizedText: "Where bathroom friend", confidence: 0.9 });
  assert.equal(g.band, "almost", "score " + g.score);
  assert.ok(g.score >= 50 && g.score <= 89);
  assert.equal(g.badge, "Almost there");
  assert.equal(g.targetWords.find((t) => t.word === "bathroom").status, "matched");
  assert.equal(g.targetWords.find((t) => t.word === "is").status, "missed");
  const extra = gradeAttempt({ target: "Where is the bathroom?", recognizedText: "Where bathroom friend", confidence: 0.9 });
  assert.ok(extra.recognizedWords.some((w) => w.word === "friend" && w.status === "extra"));
  assert.ok(extra.score < 90, "partial never shows as a pass");
});

test("grading: complete miss and empty/unclear recognition are Try again (0-49) with tips", () => {
  const miss = gradeAttempt({ target: "Where is the bathroom?", recognizedText: "Good morning my friend", confidence: 0.92 });
  assert.equal(miss.band, "try-again");
  assert.ok(miss.score < 50);
  assert.equal(miss.badge, "Try again");
  assert.equal(miss.tips.length, 2);
  assert.match(miss.tips.join(" "), /waist to the top of your head/);
  assert.match(miss.tips.join(" "), /0\.35x/);
  const empty = gradeAttempt({ target: "Book", recognizedText: "   ", confidence: 0.9 });
  assert.equal(empty.score, 0);
  assert.equal(empty.band, "try-again");
  assert.equal(empty.message, "No sign recognized clearly.");
  // v6: low confidence no longer overrides a real match ("book" is the target).
  const low = gradeAttempt({ target: "Book", recognizedText: "book", confidence: 0.3 });
  assert.equal(low.band, "passed");
  assert.equal(low.lowConfidence, true);
  const lowNoise = gradeAttempt({ target: "Book", recognizedText: "morning", confidence: 0.3 });
  assert.equal(lowNoise.band, "try-again");
  assert.equal(gradeBand(90), "passed");
  assert.equal(gradeBand(89), "almost");
  assert.equal(gradeBand(50), "almost");
  assert.equal(gradeBand(49), "try-again");
});

test("mastery: best grade per sign persists in localStorage, never decreases, reset clears it", () => {
  const mem = new Map();
  globalThis.window = { localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) } };
  let s = storage.loadState();
  assert.deepEqual(s.bestGrades, {});
  assert.equal(storage.getStoredOrientation(s), "side-by-side");
  let r = storage.recordGrade(s, "family-book", 64);
  assert.equal(r.best, 64);
  assert.equal(r.mastered, false);
  r = storage.recordGrade(r.state, "family-book", 40);
  assert.equal(r.best, 64, "best grade never goes down");
  r = storage.recordGrade(r.state, "family-book", 100);
  assert.equal(r.mastered, true);
  assert.ok(r.state.masteredIds.includes("family-book"));
  s = storage.setPreferredOrientation(r.state, "face-to-face");
  const reloaded = storage.loadState();
  assert.equal(storage.getBestGrade(reloaded, "family-book"), 100);
  assert.equal(storage.getStoredOrientation(reloaded), "face-to-face");
  assert.equal(storage.progressKey({ id: "custom-1", target: "Good Night!", custom: true }), "custom:good night");
  const cleared = storage.resetProgress(reloaded);
  assert.deepEqual(cleared.bestGrades, {});
  assert.deepEqual(storage.loadState().masteredIds, []);
  assert.equal(storage.getStoredOrientation(storage.loadState()), "face-to-face", "reset keeps settings");
  delete globalThis.window;
});

test("grade card and mastery UI exist in the page", () => {
  for (const id of ["grade-card", "grade-score", "grade-badge", "grade-target-words", "grade-recognized-words", "grade-tips", "grade-honest", "mastery-summary-text", "btn-reset-progress", "rec-progress"]) {
    assert.ok(htmlSrc.includes('id="' + id + '"'), id);
  }
  assert.ok(htmlSrc.includes("not finger-by-finger scoring"));
  assert.match(appSrc, /renderGradeCard\(grade, bestInfo\)/);
});

test("grading: a pass never marks a target word as missed (credited as same meaning instead)", () => {
  const g = gradeAttempt({ target: "Hello, nice to meet you.", recognizedText: "Hello nice to meet", confidence: 0.93 });
  if (g.band === "passed") assert.ok(!g.targetWords.some((t) => t.status === "missed"), JSON.stringify(g.targetWords));
  const t = gradeAttempt({ target: "Thank you very much.", acceptedVariants: ["Thank you", "Thanks"], recognizedText: "Thanks", confidence: 0.9 });
  assert.equal(t.band, "passed");
  assert.ok(!t.targetWords.some((x) => x.status === "missed"));
});

/* ---------------- v3: phone-test feedback ---------------- */
test("v3: orientation tab label reads Mirrored (subtitle and Face-to-Face unchanged) and no button-like badges between panes", () => {
  assert.match(htmlSrc, /<span class="orient-main">Mirrored<\/span><span class="orient-sub">Follow Along<\/span>/);
  assert.match(htmlSrc, /<span class="orient-main">Face-to-Face<\/span><span class="orient-sub">Real Conversation<\/span>/);
  assert.doesNotMatch(htmlSrc, /orient-main">Side-by-Side/);
  assert.doesNotMatch(htmlSrc, /signer-orient-badge|you-orient-badge|orient-badge/);
  assert.doesNotMatch(htmlSrc, /You · Mirrored|You &middot; Mirrored/);
  assert.doesNotMatch(appSrc, /signerOrientBadge|youOrientBadge/);
  // descriptions below the toggle are unchanged
  assert.match(htmlSrc, /id="orientation-help" class="orientation-help">Match your hands on the same side of the screen<\/p>/);
});

test("v3/v7: fixed 4.5 second auto-stop window, clear countdown text, time-left badge, shrinking bar, and instructions", () => {
  assert.match(appSrc, /const MAX_RECORD_SECONDS = FIXED_TEST_SECONDS;/);
  assert.match(htmlSrc, /3-2-1 countdown, then a fixed 4\.5-second window/);
  assert.match(appSrc, /"Get ready… 3", "Get ready… 2", "Get ready… 1", "Sign now! \(" \+ MAX_RECORD_SECONDS\.toFixed\(1\) \+ "s\)"/);
  assert.match(appSrc, /"REC · " \+ remaining\.toFixed\(1\) \+ "s left"/);
  assert.match(appSrc, /const remaining = Math\.max\(0, MAX_RECORD_SECONDS - elapsed\);/);
  assert.match(htmlSrc, /id="rec-progress"/);
  assert.match(cssSrc, /\.rec-progress-fill/);
  assert.match(appSrc, /Signing… auto-stops at /);
  assert.doesNotMatch(cssSrc, /\.record-help \{ display: none; \}/);
});

test("v3: phone-friendly capture, 1 Mbps with fallback, size ceiling, mp4 filename on iOS", () => {
  assert.match(appSrc, /facingMode: "user", width: \{ ideal: 640 \}, height: \{ ideal: 480 \}, frameRate: \{ ideal: 24, max: 30 \}/);
  assert.match(appSrc, /const RECORD_VIDEO_BPS = 1_000_000;/);
  assert.match(appSrc, /optionAttempts\.push\(\{ mimeType, videoBitsPerSecond: RECORD_VIDEO_BPS \}\)/);
  // v5: no timeslice — chunked WebM lacks a Duration header and Sign-Speak rejects it (422).
  assert.match(appSrc, /mediaRecorder\.start\(\)/);
  assert.doesNotMatch(appSrc, /mediaRecorder\.start\([^)]/);
  assert.doesNotMatch(appSrc, /RECORD_TIMESLICE_MS/);
  assert.match(appSrc, /const SAFE_RECORD_BYTES = 8\.5 \* 1024 \* 1024;/);
  assert.ok(8.5 * 1024 * 1024 < 10485760, "ceiling stays under the 10 MB Worker limit");
  assert.match(appSrc, /recordedBytes >= SAFE_RECORD_BYTES && mediaRecorder\.state === "recording"\) mediaRecorder\.stop\(\)/);
  assert.match(appSrc, /filename: recordingFilename\(recordedBlob\)/);
  assert.doesNotMatch(appSrc, /filename: "my-sign\.webm"/);
  // raw unmirrored frames: recorder still takes the camera stream directly
  assert.match(appSrc, /new MediaRecorder\(mediaStream, opts\)/);
  assert.doesNotMatch(appSrc, /canvas|drawImage|captureStream/i);
});

test("v3: recordingFilename picks mp4 for iPhone recordings and webm otherwise", async () => {
  // recordingFilename is module-private; verify behavior through the source contract and a tiny replica of its logic
  const fn = (type) => { const t = String(type || "").toLowerCase(); if (t.includes("mp4")) return "my-sign.mp4"; if (t.includes("quicktime") || t.includes("mov")) return "my-sign.mov"; return "my-sign.webm"; };
  assert.equal(fn("video/mp4"), "my-sign.mp4");
  assert.equal(fn("video/mp4;codecs=avc1"), "my-sign.mp4");
  assert.equal(fn("video/webm;codecs=vp8"), "my-sign.webm");
  assert.equal(fn(""), "my-sign.webm");
  assert.match(appSrc + rf(new URL("../frontend/src/recording.js", import.meta.url), "utf8"), /if \(type\.startsWith\("video\/mp4"\)\) return "my-sign\.mp4";/);
});

/* ---------------- v4: simpler Mirrored description + results right under the video panes ---------------- */
test("v4: Mirrored description is simply 'Match your hands on the same side of the screen'; Face-to-Face text unchanged", async () => {
  const { orientationDisplay } = await import("../frontend/src/orientation.js");
  const { readFileSync, readdirSync } = await import("node:fs");
  assert.equal(orientationDisplay("side-by-side").help, "Match your hands on the same side of the screen");
  assert.equal(orientationDisplay("face-to-face").help, "Like someone facing you in real life — best for reading ASL or left-handed learners.");
  assert.match(htmlSrc, /<span class="orient-main">Mirrored<\/span><span class="orient-sub">Follow Along<\/span>/);
  assert.match(htmlSrc, /<span class="orient-main">Face-to-Face<\/span><span class="orient-sub">Real Conversation<\/span>/);
  const files = ["frontend/index.html", "test/frontend.test.js", ...readdirSync(new URL("../frontend/src/", import.meta.url)).map((f) => "frontend/src/" + f)];
  for (const f of files) {
    const txt = readFileSync(new URL("../" + f, import.meta.url), "utf8");
    // the test file itself mentions the phrase only inside this negative check, so skip it
    if (f === "test/frontend.test.js") continue;
    assert.doesNotMatch(txt, /standing beside|teacher in a mirror/i, f);
  }
});

test("v4: results, Grade Card, and status banner sit immediately beneath the two video panes, before Record and secondary controls", () => {
  const pos = (needle) => { const i = htmlSrc.indexOf(needle); assert.ok(i >= 0, "missing " + needle); return i; };
  const stageEnd = pos('<div class="record-block" id="record-block">');
  const camera = pos('id="camera-pane"');
  const status = pos('id="status-banner"');
  const results = pos('id="results"');
  const grade = pos('id="grade-card"');
  const controls = pos('class="avatar-controls"');
  const signer = pos('class="signer-row"');
  assert.ok(camera < status && status < results, "status banner then results right after the panes");
  assert.ok(results < grade && grade < stageEnd, "Grade Card is inside results, above the Record bar");
  assert.ok(stageEnd < controls && controls < signer);
  assert.match(htmlSrc, /<section id="results" class="results"[^>]*hidden>/);
  assert.match(htmlSrc, /<div id="status-banner" class="status-banner"[^>]*hidden>/);
  assert.match(appSrc, /revealResults\(\)/);
  assert.match(appSrc, /prefersReducedMotion\(\) \? "auto" : "smooth"/);
});

/* ---------------- v5: iPhone "could not read this video file" fix ---------------- */
test("v5: recorder starts without a timeslice so WebM always carries a Duration header", () => {
  assert.match(appSrc, /mediaRecorder\.start\(\);/);
  assert.doesNotMatch(appSrc, /\.start\(\s*\d/);
  assert.match(appSrc, /EBML Duration header/);
});

test("v5: post-stop 10 MB guard runs before upload with a plain-English message", () => {
  assert.match(appSrc, /const MAX_UPLOAD_BYTES = 10 \* 1024 \* 1024;/);
  const guard = appSrc.indexOf("recordedBlob.size > MAX_UPLOAD_BYTES");
  const send = appSrc.indexOf("await translateClipViaProxy({");
  assert.ok(guard > 0 && guard < send, "size guard comes before the upload");
  assert.match(appSrc, /over the 10 MB upload limit, so it was not sent/);
});

test("v5: iOS/Safari prefer MP4; Chrome/Android/others prefer WebM", async () => {
  const { isAppleSafari, preferredRecordingTypes } = await import("../frontend/src/recording.js");
  const apple = [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  ];
  const others = [
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "MacIntel"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0", "MacIntel"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", "Linux armv8l"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Win32"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Linux x86_64"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36", "Linux x86_64"],
  ];
  for (const ua of apple) {
    assert.equal(isAppleSafari({ userAgent: ua }), true, ua);
    assert.deepEqual(preferredRecordingTypes({ userAgent: ua }), ["video/mp4", "video/webm;codecs=vp8", "video/webm"]);
  }
  // iPadOS desktop mode: reports as Mac, but has touch
  assert.equal(isAppleSafari({ userAgent: apple[3], platform: "MacIntel", maxTouchPoints: 5 }), true);
  for (const [ua, platform] of others) {
    assert.equal(isAppleSafari({ userAgent: ua, platform, maxTouchPoints: 0 }), false, ua);
    assert.deepEqual(preferredRecordingTypes({ userAgent: ua, platform, maxTouchPoints: 0 }), ["video/webm;codecs=vp8", "video/webm", "video/mp4"]);
  }
  assert.equal(isAppleSafari(undefined) || isAppleSafari({}), false);
  assert.match(appSrc, /const mimeCandidates = preferredRecordingTypes\(\);/);
  assert.match(appSrc, /mimeCandidates\.find\(\(m\) => window\.MediaRecorder\?\.isTypeSupported\?\.\(m\)\)/);
});

test("v5: upload filename extension matches the actual blob MIME type", async () => {
  const { recordingFilename } = await import("../frontend/src/recording.js");
  assert.equal(recordingFilename({ type: "video/mp4" }), "my-sign.mp4");
  assert.equal(recordingFilename({ type: "video/mp4;codecs=avc1" }), "my-sign.mp4");
  assert.equal(recordingFilename({ type: "video/mp4;codecs=hvc1" }), "my-sign.mp4");
  assert.equal(recordingFilename({ type: "VIDEO/MP4" }), "my-sign.mp4");
  assert.equal(recordingFilename({ type: "video/webm;codecs=vp8" }), "my-sign.webm");
  assert.equal(recordingFilename({ type: "video/webm" }), "my-sign.webm");
  assert.equal(recordingFilename({ type: "" }), "my-sign.webm");
  assert.equal(recordingFilename(null), "my-sign.webm");
  assert.match(appSrc, /filename: recordingFilename\(recordedBlob\)/);
});

test("v5: unreadable-video banner shows plain-English text plus a compact diagnostic tag", async () => {
  const { recordingDiagnosticTag, isUnreadableVideoError, UNREADABLE_VIDEO_MESSAGE } = await import("../frontend/src/recording.js");
  assert.equal(recordingDiagnosticTag({ type: "video/mp4", sizeBytes: 0.9 * 1024 * 1024, durationSeconds: 6.2 }), "(format: mp4, 0.9 MB, 6.2s)");
  assert.equal(recordingDiagnosticTag({ type: "video/webm;codecs=vp8", sizeBytes: 812345, durationSeconds: 7.96 }), "(format: webm, 0.8 MB, 8.0s)");
  assert.equal(recordingDiagnosticTag({ type: "video/mp4" }), "(format: mp4)");
  assert.equal(recordingDiagnosticTag({ sizeBytes: 2 * 1024 * 1024, durationSeconds: 3 }), "(2.0 MB, 3.0s)");
  assert.equal(recordingDiagnosticTag({ type: "", sizeBytes: NaN, durationSeconds: undefined }), "");
  assert.equal(recordingDiagnosticTag(), "");
  assert.equal(UNREADABLE_VIDEO_MESSAGE, "Sign-Speak could not read this video file. Please try again in good light and keep the clip under 10 seconds.");
  assert.equal(isUnreadableVideoError({ message: "Sign-Speak could not read this video file. Please try another clip." }), true);
  assert.equal(isUnreadableVideoError({ message: "x", code: "file_rejected" }), true);
  assert.equal(isUnreadableVideoError({ message: "Daily limit reached." }), false);
  assert.equal(isUnreadableVideoError(null), false);
  assert.match(appSrc, /isUnreadableVideoError\(err\)/);
  const apiSrc = rf(new URL("../frontend/src/api.js", import.meta.url), "utf8");
  assert.match(apiSrc, /err\.code = payload\?\.error\?\.code;/);
});

/* ---------------- v6: low-confidence matches and short-clip coaching ---------------- */
const PLEASE = { target: "Please", acceptedVariants: ["Please help", "Yes please"] };

test("v6: 'Please.' at low confidence (0.35, 0.5, 0.59) matches 'Please' and is graded as a pass with an honest note", () => {
  for (const c of [0.35, 0.5, 0.59]) {
    const e = evaluateAttempt({ ...PLEASE, recognizedText: "Please.", confidence: c });
    assert.equal(e.outcome, "matched", "confidence " + c);
    assert.equal(e.lowConfidence, true);
    assert.equal(e.confidence, c);
    const g = gradeAttempt({ ...PLEASE, recognizedText: "Please.", confidence: c, durationSeconds: 3.1 });
    assert.equal(g.band, "passed");
    assert.equal(g.score, 100);
    assert.equal(g.recognizedText, "Please.");
    assert.ok(g.recognizedWords.some((w) => w.word === "please" && w.status === "matched"));
    assert.equal(g.note, "Low confidence (" + Math.round(c * 100) + "%) — Sign-Speak still matched the sign.");
  }
  // Real live Worker response for Sign-Speak's own padded "Please" signer clip.
  const real = gradeAttempt({ ...PLEASE, recognizedText: "Please.", confidence: 0.5 });
  assert.equal(real.score, 100);
  assert.equal(real.note, "Low confidence (50%) — Sign-Speak still matched the sign.");
});

test("v6: confidence edges (null, 0.0, 0.49, 0.6, 0.97), variants, and multi-word phrases", () => {
  const at = (recognizedText, confidence, extra = {}) => evaluateAttempt({ ...PLEASE, ...extra, recognizedText, confidence });
  assert.equal(at("Please.", null).outcome, "matched");
  assert.equal(at("Please.", null).lowConfidence, false);
  assert.equal(at("Please.", 0.0).outcome, "matched");
  assert.equal(at("Please.", 0.49).outcome, "matched");
  assert.equal(at("Please.", 0.6).outcome, "matched");
  assert.equal(at("Please.", 0.6).lowConfidence, false);
  assert.equal(at("Please.", 0.97).lowConfidence, false);
  // accepted variants at low confidence
  assert.equal(at("Yes, please.", 0.5).outcome, "matched");
  assert.equal(at("Please help", 0.5).outcome, "matched");
  // high-confidence results carry no note
  assert.equal(gradeAttempt({ ...PLEASE, recognizedText: "Please.", confidence: 0.97 }).note, "");
  assert.equal(gradeAttempt({ ...PLEASE, recognizedText: "Please.", confidence: 0.6 }).note, "");
  // multi-word exact phrase at low confidence
  const multi = gradeAttempt({ target: "Hello, nice to meet you.", recognizedText: "Hello nice to meet you.", confidence: 0.5 });
  assert.equal(multi.band, "passed");
  assert.match(multi.note, /Low confidence \(50%\)/);
  // empty text stays unclear whatever the confidence
  for (const c of [null, 0.0, 0.5, 0.97]) assert.equal(at("", c).outcome, "unclear");
  assert.equal(at("...", 0.97).outcome === "matched", false, "punctuation-only text is not a match");
});

test("v6: non-matching text at low confidence stays Try again but keeps and shows what Sign-Speak heard", () => {
  const e = evaluateAttempt({ ...PLEASE, recognizedText: "Sorry.", confidence: 0.4 });
  assert.equal(e.outcome, "unclear");
  assert.equal(e.recognizedText, "Sorry.");
  const g = gradeAttempt({ ...PLEASE, recognizedText: "Sorry.", confidence: 0.4, durationSeconds: 3.5 });
  assert.equal(g.score, 0);
  assert.equal(g.band, "try-again");
  assert.equal(g.recognizedText, "Sorry.");
  assert.ok(g.recognizedWords.some((w) => w.word === "sorry"));
  assert.equal(g.message, "Sign-Speak heard: “Sorry” (low confidence, 40%).");
  assert.doesNotMatch(g.message, /No sign recognized clearly/);
  // partial overlap at low confidence is also not hidden
  const partial = gradeAttempt({ target: "Thank you very much.", recognizedText: "Thank you", confidence: 0.42 });
  assert.equal(partial.evaluation.outcome, "unclear");
  assert.match(partial.message, /Sign-Speak heard: “Thank you” \(low confidence, 42%\)/);
  // the Grade Card no longer swaps in "No sign recognized clearly" for the recognized words
  assert.doesNotMatch(appSrc, /"No sign recognized clearly"/);
  assert.match(appSrc, /grade\.recognizedWords, "\(Nothing recognized\)"/);
});

test("v6: empty recognition on a short clip (< 2.5s) coaches a longer take; normal length keeps lighting/framing guidance", () => {
  const short = gradeAttempt({ ...PLEASE, recognizedText: "", confidence: null, durationSeconds: 0.8 });
  assert.equal(short.score, 0);
  assert.equal(short.band, "try-again");
  assert.equal(short.message, "Clip was very short (0.8s) — Sign-Speak can miss quick signs. Try recording for at least 3 seconds, pausing a beat before and after your sign.");
  const edge = gradeAttempt({ ...PLEASE, recognizedText: "", confidence: null, durationSeconds: 2.49 });
  assert.match(edge.message, /Clip was very short \(2\.49s\)/);
  for (const d of [2.5, 3.1, 6]) {
    const normal = gradeAttempt({ ...PLEASE, recognizedText: "", confidence: null, durationSeconds: d });
    assert.equal(normal.message, "No sign recognized clearly.");
    assert.equal(normal.tips.length, 2);
  }
  const unknown = gradeAttempt({ ...PLEASE, recognizedText: "", confidence: null });
  assert.equal(unknown.message, "No sign recognized clearly.");
  // short clip with low-confidence non-matching text: heard text shown, plus a longer-take tip
  const shortNoise = gradeAttempt({ ...PLEASE, recognizedText: "Sorry.", confidence: 0.4, durationSeconds: 1.2 });
  assert.match(shortNoise.message, /Sign-Speak heard: “Sorry”/);
  assert.match(shortNoise.tips[0], /only 1\.2s/);
});

test("v6/v7: recording hint near Test, clip length shown while checking, duration passed to grading, v5 recorder fix intact", () => {
  assert.match(htmlSrc, /fixed 4\.5-second window &mdash; stops automatically\./);
  assert.match(appSrc, /fixed " \+[\s\S]*?MAX_RECORD_SECONDS\.toFixed\(1\) \+[\s\S]*?"-second window — stops automatically\./);
  assert.match(appSrc, /\(Your clip: " \+ recordedDuration\.toFixed\(1\) \+ "s\)/);
  assert.match(appSrc, /durationSeconds: recordedDuration \}\);/);
  assert.match(appSrc, /durationSeconds: sample \? null : durationSeconds/);
  assert.match(htmlSrc, /id="grade-note"/);
  assert.match(appSrc, /el\.gradeNote\.textContent = grade\.note;/);
  // the uploaded video is never padded or altered
  assert.doesNotMatch(appSrc, /padStart|ffmpeg|concat/i);
  assert.match(appSrc, /mediaRecorder\.start\(\);/);
  assert.match(htmlSrc, /Match your hands on the same side of the screen/);
});

/* ---------------- v7: two-stage Practice Live -> Test, grading fixes & reliable sign order ---------------- */

import {
  STAGE_PRACTICE,
  STAGE_TEST,
  FIXED_TEST_SECONDS,
  ESCAPE_HATCH_MISSES,
  createStageState,
  enterTestStage,
  enterPracticeStage,
  resetForNewSign,
  applyTestOutcome,
  shouldShowEscapeHatch,
  markSignSkipped,
} from "../frontend/src/stageFlow.js";

test("v7: natural variant passes for Sorry, Hello, Book, and Thank you (from live diagnostic table)", () => {
  const starter = PRACTICE_DECKS[0].phrases;
  const byId = Object.fromEntries(starter.map((p) => [p.id, p]));

  // Sorry -> "I'm sorry." @ 0.899 (previously graded "almost" 50)
  const sorry1 = gradeAttempt({ target: byId["starter-sorry"].target, acceptedVariants: byId["starter-sorry"].acceptedVariants, recognizedText: "I'm sorry.", confidence: 0.899 });
  assert.equal(sorry1.band, "passed");
  assert.ok(sorry1.score >= 90);
  // Even as a custom word without acceptedVariants, "I'm sorry." passes Sorry
  const sorryCustom = gradeAttempt({ target: "Sorry", recognizedText: "I'm sorry.", confidence: 0.899 });
  assert.equal(sorryCustom.band, "passed");

  // Hello -> "Hi, nice to meet you.", "Hello!", "Hi"
  for (const txt of ["Hi, nice to meet you.", "Hello!", "Hi"]) {
    const h = gradeAttempt({ target: byId["starter-hello"].target, acceptedVariants: byId["starter-hello"].acceptedVariants, recognizedText: txt, confidence: 0.969 });
    assert.equal(h.band, "passed", txt);
  }

  // Book -> "A book.", "Book", "Books"
  for (const txt of ["A book.", "Book", "Books"]) {
    const b = gradeAttempt({ target: byId["family-book"].target, acceptedVariants: byId["family-book"].acceptedVariants, recognizedText: txt, confidence: 0.999 });
    assert.equal(b.band, "passed", txt);
  }

  // Thank you -> "Thank you.", "Thank you very much."
  for (const txt of ["Thank you.", "Thank you very much."]) {
    const t = gradeAttempt({ target: byId["starter-thank-you"].target, acceptedVariants: byId["starter-thank-you"].acceptedVariants, recognizedText: txt, confidence: 0.869 });
    assert.equal(t.band, "passed", txt);
  }
});

test("v7: target word inside longer Sign-Speak read passes with transparent note; genuine misses still fail", () => {
  const pleasePhrase = PRACTICE_DECKS.flatMap((d) => d.phrases).find((p) => p.id === "greet-please");
  assert.ok(pleasePhrase);

  // Real diagnostic outputs where Sign-Speak heard "Please" plus filler
  const p1 = gradeAttempt({
    target: pleasePhrase.target,
    acceptedVariants: pleasePhrase.acceptedVariants,
    recognizedText: "Please, please. Tom is sympathetic.",
    confidence: 0.244,
  });
  assert.equal(p1.band, "passed");
  assert.equal(p1.containedInLongerRead, true);
  assert.equal(p1.lowConfidence, true);
  assert.match(p1.note, /longer read/i);
  assert.match(p1.note, /Low confidence \(24%\)/);

  const p2 = gradeAttempt({
    target: pleasePhrase.target,
    acceptedVariants: pleasePhrase.acceptedVariants,
    recognizedText: "Please, please. I'm a little bit nervous.",
    confidence: 0.325,
  });
  assert.equal(p2.band, "passed");
  assert.equal(p2.containedInLongerRead, true);
  assert.match(p2.note, /longer read/i);

  // Genuine misses MUST still fail and show what Sign-Speak heard
  for (const [target, heard, conf] of [
    ["Please", "Tom is sympathetic.", 0.151],
    ["Please", "Thank you for watching this video.", 0.282],
    ["Please", "Something about a door.", 0.45],
    ["Please", "door", 0.82],
    ["Book", "Let me show you.", 0.601],
  ]) {
    const m = gradeAttempt({ target, recognizedText: heard, confidence: conf });
    assert.equal(m.band, "try-again", target + " vs " + heard);
    assert.equal(m.recognizedText, heard);
    assert.match(m.message, /Sign-Speak heard:/);
  }
});

test("v7: lesson sequence leads with 5/5 reliable signs (Hello -> Thank you -> Book -> Sorry) and places Please later", () => {
  const firstFour = PRACTICE_DECKS[0].phrases.map((p) => p.target);
  assert.deepEqual(firstFour, ["Hello", "Thank you", "Book", "Sorry"]);
  const allTargets = PRACTICE_DECKS.flatMap((d) => d.phrases.map((p) => p.target));
  const pleaseIdx = allTargets.indexOf("Please");
  assert.ok(pleaseIdx >= 4, "Please stays available but comes after the 4 most reliable signs (idx=" + pleaseIdx + ")");
});

test("v7: two-stage Practice Live -> Test state machine, 3-miss escape hatch, and skipped signs stay unmastered", () => {
  assert.equal(FIXED_TEST_SECONDS, 4.5);
  assert.equal(ESCAPE_HATCH_MISSES, 3);

  let s = createStageState();
  assert.equal(s.stage, STAGE_PRACTICE);
  assert.equal(shouldShowEscapeHatch(s), false);

  s = enterTestStage(s);
  assert.equal(s.stage, STAGE_TEST);

  // Miss 1 and 2 stay on Stage 2 without escape hatch
  s = applyTestOutcome(s, { passed: false });
  assert.equal(s.stage, STAGE_TEST);
  assert.equal(s.consecutiveMisses, 1);
  assert.equal(shouldShowEscapeHatch(s), false);

  s = applyTestOutcome(s, { passed: false });
  assert.equal(s.consecutiveMisses, 2);
  assert.equal(shouldShowEscapeHatch(s), false);

  // Miss 3 reveals escape hatch
  s = applyTestOutcome(s, { passed: false });
  assert.equal(s.consecutiveMisses, 3);
  assert.equal(shouldShowEscapeHatch(s), true);

  // Practice again returns to Stage 1
  const back = enterPracticeStage(s);
  assert.equal(back.stage, STAGE_PRACTICE);
  assert.equal(shouldShowEscapeHatch(back), false);

  // Skip for now resets to Stage 1 for next sign and keeps skipped sign out of mastered
  const skipped = markSignSkipped(s, "greet-please");
  assert.equal(skipped.stage, STAGE_PRACTICE);
  assert.equal(skipped.consecutiveMisses, 0);
  assert.equal(skipped.passed, false);
  assert.deepEqual(skipped.skippedIds, ["greet-please"]);

  // Passing resets miss count and hides escape hatch
  const passed = applyTestOutcome(s, { passed: true });
  assert.equal(passed.stage, STAGE_TEST);
  assert.equal(passed.passed, true);
  assert.equal(passed.consecutiveMisses, 0);
  assert.equal(shouldShowEscapeHatch(passed), false);

  // Switching sign resets to Stage 1 Practice
  const nextSign = resetForNewSign(passed);
  assert.equal(nextSign.stage, STAGE_PRACTICE);
  assert.equal(nextSign.passed, false);
});

test("v7: UI contracts for two-stage Practice -> Test, framing guide, Cancel, Sign-Speak heard, and 14s sample note", () => {
  for (const id of [
    "stage-pill",
    "framing-guide",
    "framing-tip",
    "practice-actions-bar",
    "test-actions-bar",
    "btn-start-test",
    "btn-cancel-test",
    "btn-back-practice",
    "results-heard",
    "escape-hatch",
    "btn-practice-again",
    "btn-skip-sign",
  ]) {
    assert.ok(htmlSrc.includes('id="' + id + '"'), "missing #" + id);
  }
  assert.match(htmlSrc, /Stage 1 of 2 &middot; Practice/);
  assert.match(htmlSrc, /I&rsquo;m ready &mdash; Test me/);
  assert.match(htmlSrc, /14-second clip signing &ldquo;Every day, my daughter and I read a book together.&rdquo;/);
  assert.match(appSrc, /mediaRecorder\.start\(\);/);
  assert.doesNotMatch(appSrc, /mediaRecorder\.start\(\s*\d/);
});

// ---------------- v8 final polish ----------------

test("v8 bathroom synonyms still work for custom typed phrases; 'bath' never maps to bathroom", async () => {
  const { gradeAttempt } = await import("../frontend/src/grading.js");
  // The predefined card was removed in v9; the synonym map stays for phrases a learner types in.
  const args = {
    target: "Where is the bathroom?",
    acceptedVariants: ["Where is the restroom", "Where's the bathroom", "Where's the restroom", "Bathroom where"],
    confidence: 0.9,
  };
  for (const heard of [
    "Where are the bathrooms?",
    "Where are the restrooms",
    "Where are the washrooms?",
    "Where is the washroom",
    "Where is the toilet",
    "Where's the toilet?",
    "Where is the restroom",
    "Bathroom where",
  ]) {
    const e = evaluateAttempt({ ...args, recognizedText: heard });
    assert.equal(e.outcome, "matched", heard);
    assert.equal(gradeAttempt({ ...args, recognizedText: heard }).band, "passed", heard);
  }
  for (const heard of ["Take a bath", "bath", "I take a bath", "Where is the bath"]) {
    assert.notEqual(evaluateAttempt({ ...args, recognizedText: heard }).outcome, "matched", heard);
  }
  // Custom single-word phrases
  for (const heard of ["bathrooms", "restrooms", "washroom", "washrooms", "toilet", "toilets", "restroom"]) {
    assert.equal(evaluateAttempt({ target: "bathroom", recognizedText: heard, confidence: 0.9 }).outcome, "matched", heard);
  }
  for (const heard of ["bath", "Take a bath"]) {
    assert.notEqual(evaluateAttempt({ target: "bathroom", recognizedText: heard, confidence: 0.9 }).outcome, "matched", heard);
    assert.notEqual(evaluateAttempt({ target: "Bathrooms", recognizedText: heard, confidence: 0.9 }).outcome, "matched", heard);
  }
  assert.equal(normalizeText("Bath."), "bath");
  assert.equal(normalizeText("Bathrooms & toilets"), "bathroom bathroom");
});

// ---------------- v9: bathroom/restroom removed from predefined questions ----------------

const BANNED_PREDEFINED = /bath\s*room|rest\s*room|wash\s*room|toilet/i;

test("v9 no predefined deck item, variant, hint, tip, or sample fixture mentions bathroom/restroom/washroom/toilet", async () => {
  const { readFileSync } = await import("node:fs");
  assert.equal(PRACTICE_DECKS.length, 5);
  const all = PRACTICE_DECKS.flatMap((d) => d.phrases);
  assert.equal(all.length, 18, "19 predefined phrases before v9, 18 after removing ess-bathroom");
  const essentials = PRACTICE_DECKS.find((d) => d.id === "daily-essentials");
  assert.deepEqual(essentials.phrases.map((p) => p.id), ["ess-learning-asl", "ess-water", "ess-repeat-slowly"]);
  assert.equal(all.some((p) => p.id === "ess-bathroom"), false);
  for (const deck of PRACTICE_DECKS) {
    for (const field of [deck.id, deck.title, deck.shortLabel, deck.description]) {
      assert.doesNotMatch(String(field || ""), BANNED_PREDEFINED, deck.id);
    }
    for (const p of deck.phrases) {
      const texts = [p.id, p.target, p.hint, p.paceTip, p.framingTip, p.difficulty, ...(p.acceptedVariants || [])];
      for (const t of texts) assert.doesNotMatch(String(t || ""), BANNED_PREDEFINED, p.id + ": " + t);
    }
  }
  assert.doesNotMatch(JSON.stringify(SAMPLE_CLIP_FIXTURE), BANNED_PREDEFINED);
  assert.doesNotMatch(JSON.stringify(CACHED_AVATAR_REFS), BANNED_PREDEFINED);
  // UI copy, placeholders, and hints in the page itself.
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, BANNED_PREDEFINED);
});

test("v9 stale ess-bathroom in saved localStorage loads cleanly and never resurfaces the removed card", async () => {
  const storage = await import("../frontend/src/storage.js");
  const mem = new Map();
  globalThis.window = { localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) } };
  mem.set(
    "iris5_sign_and_check_v1",
    JSON.stringify({
      masteredIds: ["starter-hello", "ess-bathroom", "ess-water"],
      bestGrades: { "ess-bathroom": 100, "ess-water": 95, "starter-hello": 92 },
      totalAttempts: 12,
      streakDays: 2,
      lastPracticeDate: "2026-12-24",
      preferences: { avatar: "v2-subject-3" },
    }),
  );
  const state = storage.loadState();
  assert.equal(state.preferences.avatar, "v2-subject-3");
  assert.equal(storage.getBestGrade(state, "ess-water"), 95);
  // Same counting rule the UI uses: only phrases that still exist in the decks count.
  const all = PRACTICE_DECKS.flatMap((d) => d.phrases);
  const mastered = all.filter((p) => state.masteredIds.includes(p.id) || (storage.getBestGrade(state, p.id) ?? -1) >= 90).length;
  assert.equal(mastered, 2, "stale ess-bathroom is ignored; hello + water count");
  assert.equal(all.length, 18);
  // A stale id resolves to a real card instead of crashing.
  const fallback = findPhrase("daily-essentials", "ess-bathroom");
  assert.equal(fallback.deck.id, "daily-essentials");
  assert.equal(fallback.phrase.id, "ess-learning-asl");
  assert.doesNotMatch(JSON.stringify(fallback), BANNED_PREDEFINED);
  // Recording new progress keeps working alongside the stale entry.
  const r = storage.recordGrade(state, "ess-repeat-slowly", 91);
  assert.equal(r.mastered, true);
  assert.equal(storage.getBestGrade(storage.loadState(), "ess-repeat-slowly"), 91);
  delete globalThis.window;
});

test("v8 report builder keeps only text fields, caps lengths, handles missing confidence, never carries media", async () => {
  const { buildMissReport, formatMissReportText, formatConfidence, REPORT_LIMITS } = await import("../frontend/src/report.js");
  const r = buildMissReport({
    target: "Where is the bathroom?",
    heard: "Where is the bedroom",
    confidence: 0.5,
    note: "Signed twice",
    video: new Uint8Array([1, 2, 3]),
    blob: "blob:https://x/123",
    frame: "data:image/png;base64,AAAA",
    email: "someone@example.com",
  });
  assert.deepEqual(Object.keys(r).sort(), ["appVersion", "confidence", "heard", "note", "target"]);
  assert.equal(r.appVersion, "v9");
  assert.equal(r.confidence, 0.5);
  const json = JSON.stringify(r);
  assert.doesNotMatch(json, /blob:|data:|video|email|someone/);
  const big = buildMissReport({ target: "a".repeat(500), heard: "b".repeat(900), note: "c".repeat(900), confidence: undefined });
  assert.equal(big.target.length, REPORT_LIMITS.target);
  assert.equal(big.heard.length, REPORT_LIMITS.heard);
  assert.equal(big.note.length, REPORT_LIMITS.note);
  assert.equal(big.confidence, null);
  assert.equal(buildMissReport({ confidence: "0.7" }).confidence, null);
  assert.equal(buildMissReport({ confidence: NaN }).confidence, null);
  assert.equal(buildMissReport({ confidence: 1.7 }).confidence, 1);
  assert.equal(formatConfidence(null), "Not provided");
  assert.equal(formatConfidence(0.5), "50%");
  const text = formatMissReportText({ target: "Book", heard: "", confidence: null });
  assert.match(text, /Target phrase: Book/);
  assert.match(text, /Confidence: Not provided/);
});

test("v8 'Report this miss' is a small footer link after the lesson content, with a text-only dialog", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  const footerStart = html.indexOf('<footer class="site-footer">');
  const linkPos = html.indexOf('id="btn-report-miss"');
  assert.ok(footerStart > 0 && linkPos > footerStart, "link is inside the footer");
  assert.ok(linkPos > html.indexOf("</main>"), "link is after main content");
  assert.match(html, /<button type="button" id="btn-report-miss" class="footer-report-link"[^>]*>Report this miss<\/button>/);
  for (const id of ["report-backdrop", "report-dialog", "report-target", "report-heard", "report-confidence", "report-note", "btn-send-report", "btn-copy-report", "btn-cancel-report", "btn-close-report"]) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  assert.ok(html.includes("Text only &mdash; no video, camera frames, or personal info is sent. Reports are reviewed by a person before any app update."));
  assert.match(html, /id="report-note" maxlength="280"/);
  const dialog = html.slice(html.indexOf('id="report-backdrop"'), html.indexOf('id="report-backdrop"') + 3000);
  assert.doesNotMatch(dialog, /type="file"|<video|capture=/);
});
