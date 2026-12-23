import { PRACTICE_DECKS, SAMPLE_CLIP_FIXTURE, findPhrase } from "./decks.js";
import { gradeAttempt } from "./grading.js";
import { orientationDisplay, normalizeOrientation, ORIENTATION_MODES } from "./orientation.js";
import { loadState, saveState, recordPracticeAttempt, setPreferredAvatar, getStoredAvatar, setPreferredOrientation, getStoredOrientation, progressKey, recordGrade, getBestGrade, resetProgress, DEMO_MODE_SENTINEL, DEFAULT_PROXY_URL } from "./storage.js";
import {
  SIGNER_AVATARS,
  DEFAULT_AVATAR_ID,
  avatarShortLabel,
  avatarThumb,
  normalizeAvatarId,
  visibleAvatars,
  validateGeneration,
  cacheKey,
  resolveReferenceSource,
  DEMO_HELLO_CLIPS,
} from "./avatars.js";
import { checkProxyHealth, translateClipViaProxy, generateReferenceSignViaProxy } from "./api.js";
import {
  recordingFilename,
  preferredRecordingTypes,
  recordingDiagnosticTag,
  isUnreadableVideoError,
  UNREADABLE_VIDEO_MESSAGE,
} from "./recording.js";

const MAX_RECORD_SECONDS = 8;
const RECORD_HELP_HTML = "<strong>3-2-1 countdown, then up to " + MAX_RECORD_SECONDS + " seconds to sign. Tap Stop when done.</strong> Aim for about 3 seconds \u2014 pause a beat before and after your sign.";

// Auto-stop and submit before the clip gets close to the 10 MB upload limit.
// (Without a timeslice the recorder hands over one blob at stop, so the hard check is the post-stop guard below.)
const SAFE_RECORD_BYTES = 8.5 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const RECORD_VIDEO_BPS = 1_000_000;
let recordedBytes = 0;
const CUSTOM_MAX_CHARS = 120;

const TOPIC_ORDER = [
  { id: "everyday-greetings", label: "Greetings" },
  { id: "daily-essentials", label: "Everyday" },
  { id: "family-reading", label: "Family & Kids" },
  { id: "emergency-help", label: "Emergency" },
];

let appState = loadState();
let activeDeckId = "everyday-greetings";
let activePhraseId = "greet-hello-meet";
let customPhrase = null; // { id, target, acceptedVariants, hint }

let mediaStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let recordedBlob = null;
let recordedDuration = 0;
let recordTimerId = null;
let isRecording = false;

const sessionAvatarCache = new Map(); // cacheKey(text, avatar) -> { url, avatar }
const failedAvatars = new Set();
let upstreamAvatarIds = null;
let referenceToken = 0;
let currentReferenceUrl = null;
let lastReplayObjectUrl = null;
let loopOn = true;
const SPEED_OPTIONS = [0.25, 0.35, 0.5, 0.75, 1];
const DEFAULT_SPEED = 0.5;
let speed = DEFAULT_SPEED;
let avatarHidden = false;
// Orientation: "side-by-side" (default) mirrors the signer to match the mirrored selfie camera;
// "face-to-face" shows the signer unmirrored. Display only — uploads are always raw.
let orientation = getStoredOrientation(appState);
let replayYouIsSample = false;

const $ = (id) => document.getElementById(id);
const el = {
  btnSettings: $("btn-settings"),
  settingsBackdrop: $("settings-backdrop"),
  btnCloseSettings: $("btn-close-settings"),
  setHighContrast: $("set-high-contrast"),
  setLargeText: $("set-large-text"),
  setReducedMotion: $("set-reduced-motion"),
  setCaptions: $("set-captions"),
  setDemo: $("set-demo"),
  techStatus: $("tech-status"),

  topicPills: $("topic-pills"),
  phraseCards: $("phrase-cards"),
  customForm: $("custom-form"),
  customInput: $("custom-input"),
  btnCustomGenerate: $("btn-custom-generate"),

  activePhrase: $("active-phrase"),
  signerChoices: $("signer-choices"),
  stage: $("stage"),
  avatarPane: $("avatar-pane"),
  avatarPaneTitle: $("avatar-pane-title"),
  avatarVideo: $("avatar-video"),
  avatarLoading: $("avatar-loading"),
  avatarLoadingText: $("avatar-loading-text"),
  avatarMessage: $("avatar-message"),
  avatarMessageText: $("avatar-message-text"),
  btnAvatarRetry: $("btn-avatar-retry"),
  avatarHiddenNote: $("avatar-hidden-note"),
  avatarCaption: $("avatar-caption"),

  cameraPreview: $("camera-preview"),
  recordedPreview: $("recorded-preview"),
  cameraCaption: $("camera-caption"),
  cameraPlaceholder: $("camera-placeholder"),
  cameraPlaceholderText: $("camera-placeholder-text"),
  btnEnableCamera: $("btn-enable-camera"),
  countdownOverlay: $("countdown-overlay"),
  recBadge: $("rec-badge"),
  recTimer: $("rec-timer"),

  btnReplayAvatar: $("btn-replay-avatar"),
  btnLoop: $("btn-loop"),
  speedBtns: Array.from(document.querySelectorAll(".speed-btn")),
  btnHideAvatar: $("btn-hide-avatar"),
  orientSide: $("orient-side"),
  orientFace: $("orient-face"),
  orientationHelp: $("orientation-help"),
  recProgress: $("rec-progress"),
  recProgressFill: $("rec-progress-fill"),
  recordHelp: $("record-help"),
  masterySummaryText: $("mastery-summary-text"),
  masteryBarFill: $("mastery-bar-fill"),
  btnResetProgress: $("btn-reset-progress"),
  gradeCard: $("grade-card"),
  gradeScore: $("grade-score"),
  gradeBadge: $("grade-badge"),
  gradeMessage: $("grade-message"),
  gradeBest: $("grade-best"),
  gradeNote: $("grade-note"),
  gradeCompare: $("grade-compare"),
  gradeTargetWords: $("grade-target-words"),
  gradeRecognizedWords: $("grade-recognized-words"),
  gradeLegend: $("grade-legend"),
  gradeTips: $("grade-tips"),
  gradeTipsList: $("grade-tips-list"),
  practiceNote: $("practice-note"),

  btnRecord: $("btn-record"),
  btnStop: $("btn-stop"),
  btnSample: $("btn-sample"),
  sampleCredit: $("sample-credit"),
  statusBanner: $("status-banner"),

  results: $("results"),
  resultsHeading: $("results-heading"),
  resultsMessage: $("results-message"),
  replayCompare: $("replay-compare"),
  replayAvatarPane: $("replay-avatar-pane"),
  replayAvatarVideo: $("replay-avatar-video"),
  replayYouVideo: $("replay-you-video"),
  replayYouLabel: $("replay-you-label"),
  btnReplayBoth: $("btn-replay-both"),
  resultTarget: $("result-target"),
  resultRecognized: $("result-recognized"),
  resultWords: $("result-words"),
  btnTryAgain: $("btn-try-again"),
  btnNext: $("btn-next"),
  progressLine: $("progress-line"),
};

function isDemoMode() {
  return !appState.proxyUrl;
}

function prefersReducedMotion() {
  return Boolean(appState.preferences.reducedMotion) ||
    (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function currentPhrase() {
  if (customPhrase && activePhraseId === customPhrase.id) {
    return { deck: { id: "custom", title: "My own words" }, phrase: customPhrase };
  }
  return findPhrase(activeDeckId, activePhraseId);
}

function currentAvatar() {
  return getStoredAvatar(appState);
}

/* ---------------- Preferences / settings ---------------- */

function applyPreferences() {
  const p = appState.preferences;
  const root = document.documentElement;
  root.classList.toggle("high-contrast", Boolean(p.highContrast));
  root.classList.toggle("large-text", Boolean(p.largeText));
  root.classList.toggle("reduced-motion", Boolean(p.reducedMotion));
  el.setHighContrast.checked = Boolean(p.highContrast);
  el.setLargeText.checked = Boolean(p.largeText);
  el.setReducedMotion.checked = Boolean(p.reducedMotion);
  el.setCaptions.checked = Boolean(p.captions);
  el.setDemo.checked = isDemoMode();
  updateCaptions();
}

function updateCaptions() {
  const on = Boolean(appState.preferences.captions);
  const { phrase } = currentPhrase();
  el.avatarCaption.textContent = phrase.target;
  el.avatarCaption.hidden = !on;
  el.cameraCaption.hidden = !on;
}

let settingsReturnFocus = null;
function openSettings() {
  settingsReturnFocus = document.activeElement;
  el.settingsBackdrop.hidden = false;
  el.btnCloseSettings.focus();
  refreshTechStatus();
}
function closeSettings() {
  el.settingsBackdrop.hidden = true;
  (settingsReturnFocus || el.btnSettings).focus();
}

async function refreshTechStatus() {
  if (isDemoMode()) {
    el.techStatus.textContent = "Demo / Sample Mode is on. Turn it off to use live signer videos and live checking.";
    return;
  }
  el.techStatus.textContent = "Checking connection…";
  const health = await checkProxyHealth(appState.proxyUrl);
  if (health.ok && health.data?.configured) {
    const left = health.data.limits?.global_daily_seconds_remaining;
    el.techStatus.textContent = "Connected to the live Sign & Check service." +
      (typeof left === "number" ? " Today's shared practice budget remaining: " + Math.round(left) + " seconds." : "");
  } else {
    el.techStatus.textContent = "Could not reach the live service right now (" + (health.reason || ("HTTP " + health.status)) + "). Try Sample Clip, or turn on Demo / Sample Mode.";
  }
}

/* ---------------- Step 1: topics, cards, custom text ---------------- */

function renderTopicPills() {
  el.topicPills.innerHTML = "";
  TOPIC_ORDER.forEach((topic) => {
    if (!PRACTICE_DECKS.some((d) => d.id === topic.id)) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "topic-pill";
    btn.textContent = topic.label;
    btn.dataset.deck = topic.id;
    btn.setAttribute("aria-pressed", String(topic.id === activeDeckId && !(customPhrase && activePhraseId === customPhrase.id)));
    btn.addEventListener("click", () => {
      const deck = PRACTICE_DECKS.find((d) => d.id === topic.id);
      activeDeckId = deck.id;
      activePhraseId = deck.phrases[0].id;
      onPhraseChanged();
    });
    el.topicPills.appendChild(btn);
  });
}

function renderPhraseCards() {
  const deck = PRACTICE_DECKS.find((d) => d.id === activeDeckId) || PRACTICE_DECKS[0];
  el.phraseCards.innerHTML = "";
  const cards = deck.phrases.slice();
  cards.forEach((phrase) => {
    const btn = document.createElement("button");
    btn.type = "button";
    const active = phrase.id === activePhraseId;
    btn.className = "phrase-card" + (active ? " active" : "");
    btn.setAttribute("aria-pressed", String(active));
    const text = document.createElement("span");
    text.className = "phrase-card-text";
    text.textContent = phrase.target;
    btn.appendChild(text);
    const pill = progressPill(progressKey(phrase), appState.masteredIds.includes(phrase.id));
    if (pill) btn.appendChild(pill);
    btn.addEventListener("click", () => {
      activePhraseId = phrase.id;
      onPhraseChanged();
    });
    el.phraseCards.appendChild(btn);
  });

  if (customPhrase) {
    const btn = document.createElement("button");
    btn.type = "button";
    const active = customPhrase.id === activePhraseId;
    btn.className = "phrase-card phrase-card-custom" + (active ? " active" : "");
    btn.setAttribute("aria-pressed", String(active));
    btn.textContent = "My words: “" + customPhrase.target + "”";
    const cpill = progressPill(progressKey(customPhrase), false);
    if (cpill) btn.appendChild(cpill);
    btn.addEventListener("click", () => {
      activePhraseId = customPhrase.id;
      onPhraseChanged();
    });
    el.phraseCards.appendChild(btn);
  }
}

function progressPill(key, legacyMastered) {
  const best = getBestGrade(appState, key);
  if (best === null && !legacyMastered) return null;
  const pill = document.createElement("span");
  const mastered = legacyMastered || (best !== null && best >= 90);
  pill.className = "phrase-card-progress " + (mastered ? "mastered" : best >= 50 ? "almost" : "tried");
  if (mastered) pill.textContent = "✓ Mastered" + (best !== null ? " · Best " + best + "%" : "");
  else pill.textContent = "Best " + best + "%";
  return pill;
}

function renderMasterySummary() {
  const all = PRACTICE_DECKS.flatMap((d) => d.phrases);
  const total = all.length;
  const mastered = all.filter((p) => appState.masteredIds.includes(p.id) || (getBestGrade(appState, p.id) ?? -1) >= 90).length;
  const practiced = all.filter((p) => getBestGrade(appState, p.id) !== null).length;
  el.masterySummaryText.textContent = mastered + " / " + total + " signs mastered" + (practiced ? " · " + practiced + " practiced" : "");
  el.masteryBarFill.style.width = (total ? Math.round((mastered / total) * 100) : 0) + "%";
  const anyProgress = practiced > 0 || appState.masteredIds.length > 0 || Object.keys(appState.bestGrades || {}).length > 0;
  el.btnResetProgress.hidden = !anyProgress;
}

function cleanCustomText(raw) {
  return String(raw || "")
    .replace(/[\u0000-\u001f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CUSTOM_MAX_CHARS);
}

function submitCustomText(ev) {
  ev.preventDefault();
  const text = cleanCustomText(el.customInput.value);
  if (!text || !/[a-z0-9]/i.test(text)) {
    showStatus("Type a word or phrase first, then press “Show Me How to Sign It”.", true);
    el.customInput.focus();
    return;
  }
  // If it matches a deck phrase, use that phrase (keeps its accepted answers).
  for (const deck of PRACTICE_DECKS) {
    const hit = deck.phrases.find((p) => p.target.toLowerCase().replace(/[^a-z0-9 ]/g, "") === text.toLowerCase().replace(/[^a-z0-9 ]/g, ""));
    if (hit) {
      activeDeckId = deck.id;
      activePhraseId = hit.id;
      onPhraseChanged();
      scrollToPractice();
      return;
    }
  }
  customPhrase = {
    id: "custom-" + Date.now(),
    target: text,
    acceptedVariants: [],
    hint: text.slice(0, 200),
    custom: true,
  };
  activePhraseId = customPhrase.id;
  onPhraseChanged();
  scrollToPractice();
}

function scrollToPractice() {
  const target = $("step-2");
  target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
}

function onPhraseChanged() {
  if (isRecording) stopRecording({ discard: true });
  renderTopicPills();
  renderPhraseCards();
  renderMasterySummary();
  renderActivePhrase();
  resetResults();
  showCameraLive();
  loadReference();
}

function renderActivePhrase() {
  const { phrase } = currentPhrase();
  el.activePhrase.textContent = phrase.target;
  updateCaptions();
}

/* ---------------- Signer picker ---------------- */

function renderSignerChoices() {
  const list = visibleAvatars({ upstreamIds: upstreamAvatarIds, failedIds: [...failedAvatars] });
  let selected = currentAvatar();
  if (!list.some((a) => a.id === selected)) {
    selected = list[0].id;
    appState = setPreferredAvatar(appState, selected);
  }
  el.signerChoices.innerHTML = "";
  list.forEach((av) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "signer-choice" + (av.id === selected ? " active" : "");
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(av.id === selected));
    btn.dataset.avatar = av.id;
    btn.title = av.label;
    const img = document.createElement("img");
    img.src = avatarThumb(av.id);
    img.alt = "";
    img.width = 56;
    img.height = 40;
    img.loading = "lazy";
    const label = document.createElement("span");
    label.textContent = av.shortLabel;
    btn.appendChild(img);
    btn.appendChild(label);
    btn.addEventListener("click", () => {
      if (currentAvatar() === av.id) return;
      appState = setPreferredAvatar(appState, av.id);
      renderSignerChoices();
      loadReference();
    });
    el.signerChoices.appendChild(btn);
  });
  el.avatarPaneTitle.textContent = "Signer: " + avatarShortLabel(selected);
}

async function loadUpstreamAvatars() {
  if (isDemoMode()) return;
  try {
    const res = await fetch(appState.proxyUrl.replace(/\/+$/, "") + "/api/avatars", { method: "GET" });
    if (!res.ok) return;
    const data = await res.json();
    const ids = Array.isArray(data?.data) ? data.data.map((a) => a && a.id).filter((x) => typeof x === "string") : [];
    if (ids.length > 0) {
      upstreamAvatarIds = ids;
      renderSignerChoices();
    }
  } catch {
    // Keep the verified built-in list.
  }
}

/* ---------------- Reference avatar video ---------------- */

function showAvatarLoading(message) {
  el.avatarLoadingText.textContent = message || "Getting the sign ready…";
  el.avatarLoading.hidden = false;
  el.avatarMessage.hidden = true;
}
function hideAvatarLoading() {
  el.avatarLoading.hidden = true;
}
function showAvatarMessage(message, { retry = false } = {}) {
  hideAvatarLoading();
  el.avatarMessageText.textContent = message;
  el.btnAvatarRetry.hidden = !retry;
  el.avatarMessage.hidden = false;
}

/** Keeps the chosen speed on a video. defaultPlaybackRate matters because browsers reset
 *  playbackRate to defaultPlaybackRate whenever a new source finishes loading (Safari/Chrome, incl. mobile). */
function applySpeed(v, rate = speed) {
  if (!v) return;
  try {
    if (v.defaultPlaybackRate !== rate) v.defaultPlaybackRate = rate;
    if (v.playbackRate !== rate) v.playbackRate = rate;
  } catch {}
}

function setAvatarVideoSource(url) {
  const v = el.avatarVideo;
  try { v.pause(); } catch {}
  // Force a real reload so switching signers always swaps the picture.
  v.removeAttribute("src");
  v.load();
  v.src = url;
  v.loop = loopOn;
  v.load();
  applySpeed(v);
  currentReferenceUrl = url;
  const playNow = () => {
    applySpeed(v);
    v.play().catch(() => {});
  };
  if (v.readyState >= 1) playNow();
  else v.addEventListener("loadedmetadata", playNow, { once: true });
}

async function loadReference({ force = false } = {}) {
  const token = ++referenceToken;
  const { phrase } = currentPhrase();
  const avatar = currentAvatar();
  const key = cacheKey(phrase.target, avatar);
  el.avatarMessage.hidden = true;

  const source = force && !isDemoMode()
    ? "generate"
    : resolveReferenceSource({
        phraseId: phrase.id,
        text: phrase.target,
        avatar,
        demoMode: isDemoMode(),
        sessionCache: sessionAvatarCache,
      });

  if (source === "demo_clip") {
    hideAvatarLoading();
    setAvatarVideoSource(DEMO_HELLO_CLIPS[avatar] || DEMO_HELLO_CLIPS[DEFAULT_AVATAR_ID]);
    el.practiceNote.textContent = "Demo / Sample Mode: showing the saved signer clip. Turn it off in Settings for live signer videos of any word.";
    return;
  }

  if (source === "demo_unavailable") {
    hideAvatarLoading();
    currentReferenceUrl = null;
    showAvatarMessage("Demo / Sample Mode only has saved signer clips for “Hello, nice to meet you.” Turn off Demo Mode in Settings to see the signer for this one.");
    return;
  }

  if (source === "session") {
    hideAvatarLoading();
    setAvatarVideoSource(sessionAvatarCache.get(key).url);
    return;
  }

  showAvatarLoading("Getting the sign ready for " + avatarShortLabel(avatar) + "…");
  try {
    const gen = await generateReferenceSignViaProxy({
      baseUrl: appState.proxyUrl,
      text: phrase.target,
      avatar,
    });
    if (token !== referenceToken) return; // a newer request replaced this one
    const check = validateGeneration(gen, avatar);
    if (!check.ok) {
      throw new Error(check.reason === "avatar_mismatch"
        ? "The signing service returned a different signer than the one you picked."
        : "The signer video was not ready.");
    }
    sessionAvatarCache.set(key, { url: check.url, avatar });
    hideAvatarLoading();
    setAvatarVideoSource(check.url);
    el.practiceNote.textContent = "Copy the signer. Slow it down or loop it as many times as you like.";
  } catch (err) {
    if (token !== referenceToken) return;
    const msg = err?.message || "Could not load the signer video.";
    showAvatarMessage(msg.replace(/[.\s]*$/, "") + ". Press Try Again, or pick another signer.", { retry: true });
  }
}

function restartAvatar({ play = true } = {}) {
  const v = el.avatarVideo;
  if (!currentReferenceUrl) return;
  try {
    v.currentTime = 0;
    applySpeed(v);
    if (play) v.play().catch(() => {});
  } catch {}
  applySpeed(el.replayAvatarVideo);
}

function syncMirror() {
  const d = orientationDisplay(orientation, { sample: replayYouIsSample });
  orientation = d.mode;
  for (const [btn, mode] of [[el.orientSide, "side-by-side"], [el.orientFace, "face-to-face"]]) {
    const on = d.mode === mode;
    btn.setAttribute("aria-checked", String(on));
    btn.tabIndex = on ? 0 : -1;
  }
  el.orientationHelp.textContent = d.help;
  el.avatarVideo.classList.toggle("mirrored", d.signerMirrored);
  el.replayAvatarVideo.classList.toggle("mirrored", d.replaySignerMirrored);
  // The learner's own view (live preview and recording playback) stays mirrored in both modes,
  // like every selfie camera. The sample clip is another signer, so it follows the signer.
  el.cameraPreview.classList.toggle("unmirrored", !d.cameraMirrored);
  el.recordedPreview.classList.toggle("mirrored", d.recordedPreviewMirrored);
  el.replayYouVideo.classList.toggle("mirrored", d.replayYouMirrored);
  el.stage.classList.toggle("side-by-side", d.mode === "side-by-side");
  el.stage.classList.toggle("face-to-face", d.mode === "face-to-face");
  document.body.dataset.orientation = d.mode;
}

function setOrientation(mode) {
  orientation = normalizeOrientation(mode);
  appState = setPreferredOrientation(appState, orientation);
  syncMirror();
}

function syncAvatarControls() {
  el.btnLoop.setAttribute("aria-pressed", String(loopOn));
  el.btnLoop.textContent = "Loop: " + (loopOn ? "On" : "Off");
  el.avatarVideo.loop = loopOn;
  el.speedBtns.forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === speed)));
  applySpeed(el.avatarVideo);
  applySpeed(el.replayAvatarVideo);
  applySpeed(el.replayYouVideo);
  syncMirror();
  el.btnHideAvatar.setAttribute("aria-pressed", String(avatarHidden));
  el.btnHideAvatar.textContent = avatarHidden ? "Show avatar" : "Hide avatar (test from memory)";
  el.avatarVideo.style.visibility = avatarHidden ? "hidden" : "visible";
  el.avatarHiddenNote.hidden = !avatarHidden;
  el.stage.classList.toggle("avatar-hidden", avatarHidden);
}

/* ---------------- Camera & recording ---------------- */

function showStatus(message, isError = false) {
  el.statusBanner.textContent = message;
  el.statusBanner.classList.toggle("error", isError);
  el.statusBanner.hidden = false;
}
function hideStatus() {
  el.statusBanner.hidden = true;
}

async function enableCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showStatus("This browser cannot use a camera. You can still press “Try Sample Clip”.", true);
    return false;
  }
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } }, audio: false });
    el.cameraPreview.srcObject = mediaStream;
    el.cameraPlaceholder.hidden = true;
    el.cameraPreview.hidden = false;
    hideStatus();
    return true;
  } catch (err) {
    showStatus("Could not turn on the camera (" + (err?.message || "permission denied") + "). You can still press “Try Sample Clip”.", true);
    return false;
  }
}

function showCameraLive() {
  if (!mediaStream) return;
  el.recordedPreview.hidden = true;
  el.cameraPreview.hidden = false;
}

async function startRecordingFlow() {
  if (isRecording) return;
  resetResults();
  if (!mediaStream) {
    const ok = await enableCamera();
    if (!ok) return;
  }
  showCameraLive();
  el.btnRecord.disabled = true;

  // 3-2-1 countdown
  el.countdownOverlay.hidden = false;
  const stepMs = prefersReducedMotion() ? 600 : 750;
  for (const step of ["Get ready… 3", "Get ready… 2", "Get ready… 1", "Sign now! (" + MAX_RECORD_SECONDS + "s)"]) {
    el.countdownOverlay.textContent = step;
    await new Promise((r) => setTimeout(r, step.startsWith("Sign now") ? 650 : stepMs));
  }
  el.countdownOverlay.hidden = true;
  el.btnRecord.disabled = false;

  recordedChunks = [];
  recordedBlob = null;
  recordedBytes = 0;
  // iPhone/iPad/Safari prefer MP4 (every MP4 we tested was accepted); Chrome/Android keep WebM VP8.
  const mimeCandidates = preferredRecordingTypes();
  const mimeType = mimeCandidates.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || "";
  // Phone-friendly ~1 Mbps so clips stay small. Fall back if a browser rejects the bitrate option.
  const optionAttempts = [];
  if (mimeType) optionAttempts.push({ mimeType, videoBitsPerSecond: RECORD_VIDEO_BPS });
  optionAttempts.push({ videoBitsPerSecond: RECORD_VIDEO_BPS });
  if (mimeType) optionAttempts.push({ mimeType });
  optionAttempts.push(undefined);
  mediaRecorder = null;
  for (const opts of optionAttempts) {
    try {
      mediaRecorder = new MediaRecorder(mediaStream, opts);
      break;
    } catch {}
  }
  if (!mediaRecorder) {
    showStatus("Recording is not supported in this browser. Try “Try Sample Clip”.", true);
    return;
  }
  const startTime = performance.now();

  mediaRecorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      recordedChunks.push(ev.data);
      recordedBytes += ev.data.size;
      // Safety ceiling: stop cleanly and grade what was recorded instead of failing with "too big".
      if (recordedBytes >= SAFE_RECORD_BYTES && mediaRecorder.state === "recording") mediaRecorder.stop();
    }
  };
  mediaRecorder.onstop = () => {
    isRecording = false;
    if (recordTimerId) { clearInterval(recordTimerId); recordTimerId = null; }
    el.recBadge.hidden = true;
    el.recProgress.hidden = true;
    el.recordHelp.innerHTML = RECORD_HELP_HTML;
    el.btnStop.hidden = true;
    el.btnRecord.hidden = false;
    if (mediaRecorder.__discard) return;
    recordedDuration = Math.max(0.5, (performance.now() - startTime) / 1000);
    recordedBlob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || "video/webm" });
    el.recordedPreview.src = URL.createObjectURL(recordedBlob);
    el.cameraPreview.hidden = true;
    el.recordedPreview.hidden = false;
    checkRecording();
  };

  // Record as ONE finished file: no timeslice.
  // A timeslice writes WebM in chunks, and chunked WebM has no EBML Duration header.
  // Sign-Speak then rejects the clip as unreadable (HTTP 422 file_rejected) and no Grade Card appears.
  mediaRecorder.start();
  isRecording = true;
  // Copy & Sign Along: restart the signer in sync with the recording.
  el.avatarVideo.loop = loopOn;
  restartAvatar();
  el.btnRecord.hidden = true;
  el.btnStop.hidden = false;
  el.recBadge.hidden = false;
  el.recTimer.textContent = "REC · " + MAX_RECORD_SECONDS.toFixed(1) + "s left";
  el.recProgress.hidden = false;
  el.recProgressFill.style.width = "100%";
  el.recordHelp.innerHTML = "<strong>Signing… tap Stop when done (auto-stops at " + MAX_RECORD_SECONDS + "s).</strong>";
  el.practiceNote.textContent = "Signing… tap Stop when done (auto-stops at " + MAX_RECORD_SECONDS + "s).";

  recordTimerId = setInterval(() => {
    const elapsed = (performance.now() - startTime) / 1000;
    const remaining = Math.max(0, MAX_RECORD_SECONDS - elapsed);
    el.recTimer.textContent = "REC · " + remaining.toFixed(1) + "s left";
    el.recProgressFill.style.width = ((remaining / MAX_RECORD_SECONDS) * 100).toFixed(1) + "%";
    if (elapsed >= MAX_RECORD_SECONDS && mediaRecorder?.state === "recording") mediaRecorder.stop();
  }, 150);
}

function stopRecording({ discard = false } = {}) {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.__discard = discard;
    mediaRecorder.stop();
  }
}

async function checkRecording() {
  if (!recordedBlob) return;
  const { phrase } = currentPhrase();
  if (isDemoMode()) {
    showStatus("Demo / Sample Mode is on, so your recording was not sent for checking. Turn off Demo Mode in Settings to check your own signs, or press “Try Sample Clip”.", false);
    showLocalReplayOnly(recordedBlob);
    return;
  }
  // Final size guard before upload (the Worker's limit is 10 MB).
  if (recordedBlob.size > MAX_UPLOAD_BYTES) {
    const tag = recordingDiagnosticTag({ type: recordedBlob.type, sizeBytes: recordedBlob.size, durationSeconds: recordedDuration });
    showStatus("Your recording is over the 10 MB upload limit, so it was not sent. Please record a shorter clip (up to " + MAX_RECORD_SECONDS + " seconds) and try again." + (tag ? " " + tag : ""), true);
    return;
  }
  showStatus("Checking your sign… this usually takes 10–25 seconds." + (recordedDuration > 0 ? " (Your clip: " + recordedDuration.toFixed(1) + "s)" : ""));
  try {
    const result = await translateClipViaProxy({
      baseUrl: appState.proxyUrl,
      blob: recordedBlob,
      filename: recordingFilename(recordedBlob),
      durationSeconds: recordedDuration,
      hint: phrase.hint,
    });
    hideStatus();
    if (lastReplayObjectUrl) URL.revokeObjectURL(lastReplayObjectUrl);
    lastReplayObjectUrl = URL.createObjectURL(recordedBlob);
    renderResults(result, { replayUrl: lastReplayObjectUrl, youLabel: "You", durationSeconds: recordedDuration });
  } catch (err) {
    if (isUnreadableVideoError(err)) {
      // Show the plain-English message plus a compact, non-sensitive tag (format, size, length)
      // so a failed phone re-test tells us exactly what was uploaded.
      const tag = recordingDiagnosticTag({ type: recordedBlob?.type, sizeBytes: recordedBlob?.size, durationSeconds: recordedDuration });
      showStatus(UNREADABLE_VIDEO_MESSAGE + (tag ? " " + tag : "") + " Press Record to try again.", true);
    } else {
      showStatus((err?.message || "Could not check your sign.") + " Press Record to try again.", true);
    }
  }
}

/**
 * Brings freshly shown results into view without making the learner hunt for them.
 * Goal: the Grade Card (score, verdict, word diff) is fully visible, ideally with the camera
 * pane still on screen above it. Never scrolls if everything already fits in the viewport.
 */
function revealResults() {
  requestAnimationFrame(() => {
    const vh = window.innerHeight;
    const card = !el.gradeCard.hidden ? el.gradeCard : el.results;
    const resultsRect = el.results.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const stageRect = el.stage.getBoundingClientRect();
    const tryRect = el.btnTryAgain && !el.btnTryAgain.closest("[hidden]") ? el.btnTryAgain.getBoundingClientRect() : null;
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    const docTop = (rect) => rect.top + window.scrollY;

    // Already good: videos and the Grade Card (score + word diff) are all on screen.
    const cardVisible = cardRect.top >= 0 && cardRect.bottom <= vh;
    if (cardVisible && stageRect.bottom > 0 && stageRect.top < vh) return;

    // Prefer: both video panes on screen with the Grade Card right beneath them.
    const stageTopDoc = docTop(stageRect);
    const cardBottomDoc = cardRect.bottom + window.scrollY;
    if (cardBottomDoc - stageTopDoc <= vh - 12) {
      window.scrollTo({ top: Math.max(0, stageTopDoc - 6), behavior });
      return;
    }
    // Otherwise keep the learner's camera pane and the Grade Card together.
    const camPane = document.getElementById("camera-pane");
    const camRect = camPane.getBoundingClientRect();
    if (cardBottomDoc - docTop(camRect) <= vh - 12) {
      window.scrollTo({ top: Math.max(0, docTop(camRect) - 6), behavior });
      return;
    }
    // Grade Card taller than the remaining space: keep the Grade Card bottom in view while
    // leaving as much of the video panes above it as possible (at least the results top).
    const want = docTop(cardRect) + cardRect.height - vh + 8;
    let target = Math.min(Math.max(0, docTop(resultsRect) - 6), Math.max(0, want));
    // Never scroll past the Grade Card top.
    target = Math.min(target, Math.max(0, docTop(cardRect) - 6));
    window.scrollTo({ top: target, behavior });
  });
}

function showLocalReplayOnly(blob) {
  if (lastReplayObjectUrl) URL.revokeObjectURL(lastReplayObjectUrl);
  lastReplayObjectUrl = URL.createObjectURL(blob);
  el.results.hidden = false;
  el.gradeCard.hidden = true;
  el.resultsHeading.textContent = "Your recording is ready";
  el.resultsHeading.className = "results-heading neutral";
  el.resultsMessage.textContent = "Watch yourself next to the signer and compare.";
  setupReplay(lastReplayObjectUrl, "You", false);
  const { phrase } = currentPhrase();
  el.resultTarget.textContent = phrase.target;
  el.resultRecognized.textContent = "(Not checked in Demo / Sample Mode)";
  el.resultWords.innerHTML = "";
  revealResults();
}

/* ---------------- Sample clip ---------------- */

function runSampleClip() {
  if (isRecording) stopRecording({ discard: true });
  const deck = PRACTICE_DECKS.find((d) => d.id === SAMPLE_CLIP_FIXTURE.deckId);
  activeDeckId = deck.id;
  activePhraseId = SAMPLE_CLIP_FIXTURE.phraseId;
  renderTopicPills();
  renderPhraseCards();
  renderActivePhrase();
  loadReference();
  el.sampleCredit.hidden = false;
  hideStatus();
  renderResults(SAMPLE_CLIP_FIXTURE.realSignSpeakResult, {
    replayUrl: SAMPLE_CLIP_FIXTURE.videoUrl,
    youLabel: "Sample signer",
    sample: true,
  });
}

/* ---------------- Results ---------------- */

function resetResults() {
  el.results.hidden = true;
  el.sampleCredit.hidden = true;
  hideStatus();
  try { el.replayAvatarVideo.pause(); el.replayYouVideo.pause(); } catch {}
}

function setupReplay(youUrl, youLabel, sample = false) {
  replayYouIsSample = Boolean(sample);
  syncMirror();
  el.replayYouLabel.textContent = youLabel;
  el.replayYouVideo.src = youUrl;
  if (currentReferenceUrl) {
    el.replayAvatarVideo.src = currentReferenceUrl;
    el.replayAvatarPane.hidden = false;
    el.replayCompare.classList.remove("single");
  } else {
    el.replayAvatarPane.hidden = true;
    el.replayCompare.classList.add("single");
  }
}

function fillChips(container, tokens, emptyText) {
  container.innerHTML = "";
  if (!tokens.length) {
    const chip = document.createElement("span");
    chip.className = "word-chip none";
    chip.textContent = emptyText;
    container.appendChild(chip);
    return;
  }
  tokens.forEach((tok) => {
    const chip = document.createElement("span");
    chip.className = "word-chip " + tok.status;
    chip.textContent = tok.word + (tok.status === "missed" ? "\u00a0✗" : tok.status === "extra" ? "\u00a0+" : tok.status === "matched" || tok.status === "equivalent" ? "\u00a0✓" : "");
    if (tok.status === "missed") chip.title = "Missed";
    if (tok.status === "extra") chip.title = "Extra word";
    if (tok.status === "equivalent") chip.title = "Counted as the same meaning";
    container.appendChild(chip);
  });
}

function renderGradeCard(grade, bestInfo) {
  el.gradeCard.hidden = false;
  el.gradeCard.dataset.band = grade.band;
  el.gradeScore.textContent = grade.score + "%";
  el.gradeBadge.textContent = grade.badge;
  el.gradeMessage.textContent = grade.message;
  el.gradeCard.setAttribute("aria-label", "Grade " + grade.score + " percent. " + grade.badge + ".");

  if (bestInfo) {
    el.gradeBest.hidden = false;
    el.gradeBest.textContent = (bestInfo.isNewBest && bestInfo.best > 0 ? "New best for this sign! · " : "") +
      "Your best on this sign: " + bestInfo.best + "%" + (bestInfo.mastered ? " · ✓ Mastered" : "");
  } else {
    el.gradeBest.hidden = true;
  }

  // Target vs. what Sign-Speak saw, side by side (always shown so the grade is explainable).
  el.gradeCompare.hidden = false;
  fillChips(el.gradeTargetWords, grade.targetWords, grade.target);
  // Never hide text Sign-Speak returned, even at low confidence.
  fillChips(el.gradeRecognizedWords, grade.recognizedWords, "(Nothing recognized)");
  if (grade.note) {
    el.gradeNote.textContent = grade.note;
    el.gradeNote.hidden = false;
  } else {
    el.gradeNote.textContent = "";
    el.gradeNote.hidden = true;
  }
  el.gradeLegend.hidden = grade.band === "passed";

  el.gradeTipsList.innerHTML = "";
  grade.tips.forEach((tip) => {
    const li = document.createElement("li");
    li.textContent = tip;
    el.gradeTipsList.appendChild(li);
  });
  el.gradeTips.hidden = grade.tips.length === 0;
}

function renderResults(apiResult, { replayUrl, youLabel = "You", sample = false, durationSeconds = null } = {}) {
  const { phrase } = currentPhrase();
  const grade = gradeAttempt({
    target: phrase.target,
    acceptedVariants: phrase.acceptedVariants || [],
    recognizedText: apiResult.text,
    confidence: apiResult.confidence,
    durationSeconds: sample ? null : durationSeconds,
  });
  const evaluation = grade.evaluation;

  let bestInfo = null;
  if (!sample) {
    appState = recordPracticeAttempt(appState, { phraseId: phrase.id, matched: false });
    bestInfo = recordGrade(appState, progressKey(phrase), grade.score);
    appState = bestInfo.state;
    renderPhraseCards();
    renderMasterySummary();
  }

  let heading;
  if (grade.band === "passed") heading = "Great job! Your sign was understood. 🎉";
  else if (grade.band === "almost") heading = "Good try! You’re almost there.";
  else heading = "Nice effort! Let’s practice once more.";
  if (sample) heading = grade.band === "passed" ? "Sample checked: understood! 🎉" : "Sample checked";
  el.resultsHeading.textContent = heading;
  el.resultsHeading.className = "results-heading " + grade.band;
  el.resultsMessage.textContent = sample
    ? "This is the sample clip being checked, so you can see how your grade looks."
    : "Here is your grade for this try.";

  renderGradeCard(grade, bestInfo);

  el.resultTarget.textContent = phrase.target;
  el.resultRecognized.textContent = evaluation.recognizedText || "(Nothing recognized)";

  el.resultWords.innerHTML = "";
  evaluation.comparison.targetDiff.forEach((tok) => {
    const chip = document.createElement("span");
    chip.className = "word-chip " + tok.status;
    chip.textContent = tok.word;
    el.resultWords.appendChild(chip);
  });

  setupReplay(replayUrl, youLabel, sample);

  const total = PRACTICE_DECKS.reduce((s2, d) => s2 + d.phrases.length, 0);
  const mastered = PRACTICE_DECKS.flatMap((d) => d.phrases).filter((p) => appState.masteredIds.includes(p.id) || (getBestGrade(appState, p.id) ?? -1) >= 90).length;
  el.progressLine.textContent = "Signs mastered so far: " + mastered + " of " + total + ".";

  el.results.hidden = false;
  revealResults();
}

function playBothReplays() {
  [el.replayAvatarVideo, el.replayYouVideo].forEach((v) => {
    if (v.hidden || v.closest("[hidden]")) return;
    try { v.currentTime = 0; applySpeed(v); v.play().catch(() => {}); } catch {}
  });
}

function nextPhrase() {
  if (customPhrase && activePhraseId === customPhrase.id) {
    activeDeckId = "everyday-greetings";
    activePhraseId = "greet-hello-meet";
  } else {
    const deck = PRACTICE_DECKS.find((d) => d.id === activeDeckId) || PRACTICE_DECKS[0];
    const idx = deck.phrases.findIndex((p) => p.id === activePhraseId);
    if (idx >= 0 && idx < deck.phrases.length - 1) {
      activePhraseId = deck.phrases[idx + 1].id;
    } else {
      const order = TOPIC_ORDER.map((t) => t.id);
      const nextTopic = order[(order.indexOf(deck.id) + 1) % order.length];
      activeDeckId = nextTopic;
      activePhraseId = PRACTICE_DECKS.find((d) => d.id === nextTopic).phrases[0].id;
    }
  }
  onPhraseChanged();
  scrollToPractice();
}

/* ---------------- Events ---------------- */

el.btnSettings.addEventListener("click", openSettings);
el.btnCloseSettings.addEventListener("click", closeSettings);
el.settingsBackdrop.addEventListener("click", (ev) => { if (ev.target === el.settingsBackdrop) closeSettings(); });
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !el.settingsBackdrop.hidden) closeSettings();
});

el.setHighContrast.addEventListener("change", () => { appState.preferences.highContrast = el.setHighContrast.checked; saveState(appState); applyPreferences(); });
el.setLargeText.addEventListener("change", () => { appState.preferences.largeText = el.setLargeText.checked; saveState(appState); applyPreferences(); });
el.setReducedMotion.addEventListener("change", () => { appState.preferences.reducedMotion = el.setReducedMotion.checked; saveState(appState); applyPreferences(); });
el.setCaptions.addEventListener("change", () => { appState.preferences.captions = el.setCaptions.checked; saveState(appState); applyPreferences(); });
el.setDemo.addEventListener("change", () => {
  if (el.setDemo.checked) {
    appState.proxyUrl = "";
    saveState({ ...appState, proxyUrl: DEMO_MODE_SENTINEL });
  } else {
    appState.proxyUrl = DEFAULT_PROXY_URL;
    saveState(appState);
    loadUpstreamAvatars();
  }
  applyPreferences();
  refreshTechStatus();
  sessionAvatarCache.clear();
  loadReference();
});

el.customForm.addEventListener("submit", submitCustomText);

el.btnReplayAvatar.addEventListener("click", () => restartAvatar());
el.btnLoop.addEventListener("click", () => { loopOn = !loopOn; syncAvatarControls(); });
el.speedBtns.forEach((b) => b.addEventListener("click", () => {
  const next = Number(b.dataset.speed);
  speed = SPEED_OPTIONS.includes(next) ? next : DEFAULT_SPEED;
  syncAvatarControls();
}));
[el.orientSide, el.orientFace].forEach((btn, i, all) => {
  btn.addEventListener("click", () => setOrientation(btn.dataset.orientation));
  btn.addEventListener("keydown", (ev) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(ev.key)) return;
    ev.preventDefault();
    const next = ev.key === "Home" ? all[0] : ev.key === "End" ? all[all.length - 1] : all[(i + 1) % all.length];
    setOrientation(next.dataset.orientation);
    next.focus();
  });
});
el.btnResetProgress.addEventListener("click", () => {
  if (!window.confirm("Reset your saved grades and mastered signs on this device? This cannot be undone.")) return;
  appState = resetProgress(appState);
  renderPhraseCards();
  renderMasterySummary();
});

// Re-apply the chosen speed whenever a video (re)loads, starts, loops back, or the browser resets the rate.
for (const v of [el.avatarVideo, el.replayAvatarVideo, el.replayYouVideo]) {
  for (const evt of ["loadedmetadata", "loadeddata", "canplay", "play", "playing", "seeked", "ratechange"]) {
    v.addEventListener(evt, () => applySpeed(v));
  }
}
el.avatarVideo.addEventListener("ended", () => applySpeed(el.avatarVideo));
el.btnHideAvatar.addEventListener("click", () => { avatarHidden = !avatarHidden; syncAvatarControls(); });
el.btnAvatarRetry.addEventListener("click", () => loadReference({ force: true }));
el.avatarVideo.addEventListener("error", () => {
  if (currentReferenceUrl && el.avatarVideo.getAttribute("src") && !isDemoMode()) {
    showAvatarMessage("The signer video could not play. Press Try Again.", { retry: true });
  }
});

el.btnEnableCamera.addEventListener("click", enableCamera);
el.btnRecord.addEventListener("click", startRecordingFlow);
el.btnStop.addEventListener("click", () => stopRecording());
el.btnSample.addEventListener("click", runSampleClip);
el.btnReplayBoth.addEventListener("click", playBothReplays);
el.btnTryAgain.addEventListener("click", () => {
  resetResults();
  showCameraLive();
  restartAvatar();
  el.btnRecord.focus();
});
el.btnNext.addEventListener("click", nextPhrase);

/* ---------------- Init ---------------- */
applyPreferences();
renderTopicPills();
renderPhraseCards();
renderActivePhrase();
renderSignerChoices();
renderMasterySummary();
syncMirror();
syncAvatarControls();
loadUpstreamAvatars();
loadReference();
