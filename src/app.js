import { PRACTICE_DECKS, SAMPLE_CLIP_FIXTURE, CACHED_AVATAR_REFS, findPhrase } from "./decks.js";
import { evaluateAttempt } from "./matcher.js";
import { loadState, saveState, recordPracticeAttempt, setPreferredAvatar, getStoredAvatar, DEMO_MODE_SENTINEL } from "./storage.js";
import { SIGNER_AVATARS, avatarLabel, resolveReferenceAction } from "./avatars.js";
import { checkProxyHealth, translateClipViaProxy, generateReferenceSignViaProxy } from "./api.js";

const MAX_RECORD_SECONDS = 12;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

let appState = loadState();
let activeDeckId = PRACTICE_DECKS[0].id;
let activePhraseId = PRACTICE_DECKS[0].phrases[0].id;
let activeMode = "sample";

let mediaStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let recordedBlob = null;
let recordedDuration = 0;
let recordTimerId = null;
let judgeCodeSession = "";
const sessionAvatarCache = new Map();
let lastReplayObjectUrl = null;

const el = {
  btnHighContrast: document.getElementById("btn-high-contrast"),
  btnLargeText: document.getElementById("btn-large-text"),
  btnProxySettings: document.getElementById("btn-proxy-settings"),
  proxyStatusDot: document.getElementById("proxy-status-dot"),
  proxyStatusLabel: document.getElementById("proxy-status-label"),
  btnInstantSample: document.getElementById("btn-instant-sample"),

  statMastered: document.getElementById("stat-mastered"),
  statStreak: document.getElementById("stat-streak"),
  statAttempts: document.getElementById("stat-attempts"),

  deckTabs: document.getElementById("deck-tabs"),
  deckDescription: document.getElementById("deck-description"),
  phraseList: document.getElementById("phrase-list"),

  activeDeckBadge: document.getElementById("active-deck-badge"),
  studioHeading: document.getElementById("studio-heading"),
  activeDifficulty: document.getElementById("active-difficulty"),
  btnWatchReference: document.getElementById("btn-watch-reference"),
  referenceDrawer: document.getElementById("reference-drawer"),
  referenceMeta: document.getElementById("reference-meta"),
  btnCloseReference: document.getElementById("btn-close-reference"),
  referenceVideoWrap: document.getElementById("reference-video-wrap"),
  referenceVideo: document.getElementById("reference-video"),
  selectSignerAvatar: document.getElementById("select-signer-avatar"),
  btnGenerateSigner: document.getElementById("btn-generate-signer"),
  avatarPickerNote: document.getElementById("avatar-picker-note"),
  referenceDemoNote: document.getElementById("reference-demo-note"),
  btnJumpCachedAvatar: document.getElementById("btn-jump-cached-avatar"),
  replayVideoBox: document.getElementById("replay-video-box"),
  replayVideoTitle: document.getElementById("replay-video-title"),
  replayVideo: document.getElementById("replay-video"),
  tipPace: document.getElementById("tip-pace"),
  tipFraming: document.getElementById("tip-framing"),

  modeBtns: Array.from(document.querySelectorAll(".mode-btn")),
  panelSample: document.getElementById("panel-sample"),
  panelWebcam: document.getElementById("panel-webcam"),
  panelUpload: document.getElementById("panel-upload"),

  sampleVideo: document.getElementById("sample-video"),
  btnRunSample: document.getElementById("btn-run-sample"),

  webcamConsentCard: document.getElementById("webcam-consent-card"),
  webcamConsentCheck: document.getElementById("webcam-consent-check"),
  btnEnableCamera: document.getElementById("btn-enable-camera"),
  webcamStageWrap: document.getElementById("webcam-stage-wrap"),
  webcamPreview: document.getElementById("webcam-preview"),
  recordedPreview: document.getElementById("recorded-preview"),
  countdownOverlay: document.getElementById("countdown-overlay"),
  recBadge: document.getElementById("rec-badge"),
  recTimer: document.getElementById("rec-timer"),
  btnStartRecord: document.getElementById("btn-start-record"),
  btnStopRecord: document.getElementById("btn-stop-record"),
  btnSubmitRecording: document.getElementById("btn-submit-recording"),
  btnRetakeRecording: document.getElementById("btn-retake-recording"),
  btnDisableCamera: document.getElementById("btn-disable-camera"),

  videoFileInput: document.getElementById("video-file-input"),
  uploadFileMeta: document.getElementById("upload-file-meta"),
  uploadConsentCheck: document.getElementById("upload-consent-check"),
  btnSubmitUpload: document.getElementById("btn-submit-upload"),

  statusBanner: document.getElementById("status-banner"),
  feedbackSection: document.getElementById("feedback-section"),
  feedbackBadge: document.getElementById("feedback-badge"),
  feedbackConfidence: document.getElementById("feedback-confidence"),
  confidenceBarWrap: document.getElementById("confidence-bar-wrap"),
  confidenceBarFill: document.getElementById("confidence-bar-fill"),
  feedbackSummary: document.getElementById("feedback-summary"),
  feedbackRecognized: document.getElementById("feedback-recognized"),
  feedbackModelMeta: document.getElementById("feedback-model-meta"),
  feedbackWordChips: document.getElementById("feedback-word-chips"),
  feedbackExtraWords: document.getElementById("feedback-extra-words"),
  segmentsWrap: document.getElementById("segments-wrap"),
  segmentsList: document.getElementById("segments-list"),
  btnNextPhrase: document.getElementById("btn-next-phrase"),

  proxyModalBackdrop: document.getElementById("proxy-modal-backdrop"),
  btnCloseModal: document.getElementById("btn-close-modal"),
  inputProxyUrl: document.getElementById("input-proxy-url"),
  inputJudgeCode: document.getElementById("input-judge-code"),
  proxyTestResult: document.getElementById("proxy-test-result"),
  btnTestProxy: document.getElementById("btn-test-proxy"),
  btnSaveProxy: document.getElementById("btn-save-proxy"),
  btnUseDemo: document.getElementById("btn-use-demo"),
};

function applyPreferences() {
  const { highContrast, largeText } = appState.preferences;
  document.documentElement.classList.toggle("high-contrast", Boolean(highContrast));
  document.documentElement.classList.toggle("large-text", Boolean(largeText));
  el.btnHighContrast.setAttribute("aria-pressed", String(Boolean(highContrast)));
  el.btnLargeText.setAttribute("aria-pressed", String(Boolean(largeText)));
}

function renderStats() {
  const totalPhrases = PRACTICE_DECKS.reduce((sum, d) => sum + d.phrases.length, 0);
  el.statMastered.textContent = `${appState.masteredIds.length} / ${totalPhrases}`;
  el.statStreak.textContent = String(appState.streakDays || 0);
  el.statAttempts.textContent = String(appState.totalAttempts || 0);
}

function renderDeckTabs() {
  el.deckTabs.innerHTML = "";
  PRACTICE_DECKS.forEach((deck, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "deck-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(deck.id === activeDeckId));
    btn.setAttribute("tabindex", deck.id === activeDeckId ? "0" : "-1");
    btn.textContent = deck.title;
    btn.addEventListener("click", () => {
      activeDeckId = deck.id;
      activePhraseId = deck.phrases[0].id;
      renderDeckTabs();
      renderPhraseList();
      renderActivePhrase();
      clearFeedback();
    });
    btn.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
        ev.preventDefault();
        const dir = ev.key === "ArrowRight" ? 1 : -1;
        const nextIdx = (index + dir + PRACTICE_DECKS.length) % PRACTICE_DECKS.length;
        const nextDeck = PRACTICE_DECKS[nextIdx];
        activeDeckId = nextDeck.id;
        activePhraseId = nextDeck.phrases[0].id;
        renderDeckTabs();
        renderPhraseList();
        renderActivePhrase();
        clearFeedback();
        el.deckTabs.children[nextIdx]?.focus();
      }
    });
    el.deckTabs.appendChild(btn);
  });
}

function renderPhraseList() {
  const { deck } = findPhrase(activeDeckId, activePhraseId);
  el.deckDescription.textContent = deck.description;
  el.phraseList.innerHTML = "";

  deck.phrases.forEach((phrase) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `phrase-item-btn${phrase.id === activePhraseId ? " active" : ""}`;
    btn.setAttribute("aria-current", phrase.id === activePhraseId ? "true" : "false");

    const title = document.createElement("span");
    title.className = "phrase-item-text";
    title.textContent = phrase.target;

    const meta = document.createElement("span");
    meta.className = "phrase-item-meta";

    const diffTag = document.createElement("span");
    diffTag.className = "tag";
    diffTag.textContent = phrase.difficulty;
    meta.appendChild(diffTag);

    if (phrase.hasSampleClip) {
      const sampleTag = document.createElement("span");
      sampleTag.className = "tag tag-sample";
      sampleTag.textContent = "Sample Clip";
      meta.appendChild(sampleTag);
    }

    if (phrase.hasCachedAvatar) {
      const avatarTag = document.createElement("span");
      avatarTag.className = "tag tag-avatar";
      avatarTag.textContent = "Avatar Ref";
      meta.appendChild(avatarTag);
    }

    if (appState.masteredIds.includes(phrase.id)) {
      const masteredTag = document.createElement("span");
      masteredTag.className = "tag tag-mastered";
      masteredTag.textContent = "Mastered";
      meta.appendChild(masteredTag);
    }

    btn.appendChild(title);
    btn.appendChild(meta);
    btn.addEventListener("click", () => {
      activePhraseId = phrase.id;
      renderPhraseList();
      renderActivePhrase();
      clearFeedback();
    });

    li.appendChild(btn);
    el.phraseList.appendChild(li);
  });
}

function closeReferenceDrawer() {
  el.referenceDrawer.hidden = true;
  el.btnWatchReference.setAttribute("aria-expanded", "false");
  try { el.referenceVideo.pause(); } catch {}
}

function renderActivePhrase() {
  const { deck, phrase } = findPhrase(activeDeckId, activePhraseId);
  el.activeDeckBadge.textContent = deck.title;
  el.studioHeading.textContent = phrase.target;
  el.activeDifficulty.textContent = phrase.difficulty;
  el.tipPace.textContent = phrase.paceTip;
  el.tipFraming.textContent = phrase.framingTip;
  closeReferenceDrawer();
}

function showAvatarNote(message) {
  el.avatarPickerNote.textContent = message;
  el.avatarPickerNote.hidden = !message;
}

function syncAvatarPicker() {
  const current = getStoredAvatar(appState);
  if (el.selectSignerAvatar.value !== current) el.selectSignerAvatar.value = current;
}

async function openReferenceSign({ forceGenerate = false } = {}) {
  const { phrase } = findPhrase(activeDeckId, activePhraseId);
  const avatar = getStoredAvatar(appState);
  syncAvatarPicker();
  el.referenceDrawer.hidden = false;
  el.btnWatchReference.setAttribute("aria-expanded", "true");
  el.referenceVideoWrap.hidden = true;
  el.referenceDemoNote.hidden = true;
  showAvatarNote("");
  try { el.referenceVideo.pause(); } catch {}

  const action = forceGenerate && appState.proxyUrl
    ? "generate"
    : resolveReferenceAction({
        phraseId: phrase.id,
        avatar,
        cachedRefs: CACHED_AVATAR_REFS,
        sessionCache: sessionAvatarCache,
        proxyUrl: appState.proxyUrl,
      });
  const cacheKey = `${phrase.id}:${avatar}`;

  if (action === "cached") {
    const cachedStatic = CACHED_AVATAR_REFS[phrase.id];
    el.referenceMeta.textContent = `Verified Sign-Speak SLG Avatar · ${avatarLabel(avatar)} · Model: ${cachedStatic.model} · 720p · ${cachedStatic.durationSec}s`;
    el.referenceVideo.src = cachedStatic.videoUrl;
    el.referenceVideoWrap.hidden = false;
    el.referenceVideo.play().catch(() => {});
    return;
  }

  if (action === "session") {
    const cachedLive = sessionAvatarCache.get(cacheKey);
    el.referenceMeta.textContent = `Generated via Sign-Speak SLG · ${avatarLabel(avatar)} · Model: ${cachedLive.model}`;
    el.referenceVideo.src = cachedLive.url;
    el.referenceVideoWrap.hidden = false;
    el.referenceVideo.play().catch(() => {});
    return;
  }

  if (action === "demo_note") {
    const cachedForPhrase = CACHED_AVATAR_REFS[phrase.id];
    if (avatar !== "default-female") {
      el.referenceMeta.textContent = `Demo Mode · ${avatarLabel(avatar)} selected`;
      showAvatarNote(
        `${avatarLabel(avatar)} needs the live proxy. Live avatar generation for all 5 Sign-Speak signers activates automatically once the Cloudflare Worker proxy is connected. For now, choose "Female signer (default)" to watch our verified cached clip of "Hello, nice to meet you."`,
      );
    } else {
      el.referenceMeta.textContent = "Demo Mode — connect the Cloudflare Worker proxy to generate any phrase live.";
    }
    el.referenceDemoNote.hidden = false;
    return;
  }

  el.referenceMeta.textContent = `Generating reference with ${avatarLabel(avatar)}… (usually 3–8 seconds)`;
  try {
    const gen = await generateReferenceSignViaProxy({
      baseUrl: appState.proxyUrl,
      text: phrase.target,
      avatar,
      judgeCode: judgeCodeSession,
    });
    if (gen?.output?.url) {
      sessionAvatarCache.set(cacheKey, { url: gen.output.url, model: gen.model || "slg.3.sm" });
      el.referenceMeta.textContent = `Generated live via Sign-Speak · ${avatarLabel(gen.avatar || avatar)} · Model: ${gen.model || "slg.3.sm"}`;
      el.referenceVideo.src = gen.output.url;
      el.referenceVideoWrap.hidden = false;
      el.referenceVideo.play().catch(() => {});
    } else {
      el.referenceMeta.textContent = "Avatar generation is still processing. Please try again in a moment.";
    }
  } catch (err) {
    el.referenceMeta.textContent = err?.message || "Could not generate reference sign.";
  }
}

function setMode(mode) {
  activeMode = mode;
  el.modeBtns.forEach((btn) => {
    const isCurrent = btn.dataset.mode === mode;
    btn.classList.toggle("active", isCurrent);
    btn.setAttribute("aria-pressed", String(isCurrent));
  });
  el.panelSample.hidden = mode !== "sample";
  el.panelWebcam.hidden = mode !== "webcam";
  el.panelUpload.hidden = mode !== "upload";
  hideStatus();
}

function showStatus(message, isError = false) {
  el.statusBanner.textContent = message;
  el.statusBanner.classList.toggle("error", isError);
  el.statusBanner.hidden = false;
}

function hideStatus() {
  el.statusBanner.hidden = true;
}

function clearFeedback() {
  el.feedbackSection.hidden = true;
  hideStatus();
}

function renderFeedback(apiResult, { sourceLabel = "Sign-Speak IRIS 5", replayUrl = null, replayTitle = "Your Signed Clip Replay" } = {}) {
  const { phrase } = findPhrase(activeDeckId, activePhraseId);
  const evaluation = evaluateAttempt({
    target: phrase.target,
    acceptedVariants: phrase.acceptedVariants,
    recognizedText: apiResult.text,
    confidence: apiResult.confidence,
  });

  appState = recordPracticeAttempt(appState, {
    phraseId: phrase.id,
    matched: evaluation.outcome === "matched",
  });
  renderStats();
  renderPhraseList();

  el.feedbackBadge.textContent = evaluation.headline;
  el.feedbackBadge.className = `outcome-badge ${evaluation.outcome}`;

  const confPct = evaluation.confidence !== null ? Math.round(evaluation.confidence * 1000) / 10 : 0;
  el.feedbackConfidence.textContent = evaluation.confidence !== null ? `${confPct}%` : "N/A";
  el.confidenceBarWrap.setAttribute("aria-valuenow", String(Math.round(confPct)));
  el.confidenceBarFill.style.width = `${Math.min(100, Math.max(0, confPct))}%`;

  el.feedbackSummary.textContent = evaluation.summary;
  el.feedbackRecognized.textContent = evaluation.recognizedText || "(No text returned)";
  const secStr = apiResult.usage?.input_seconds ? ` · ${apiResult.usage.input_seconds.toFixed(1)}s clip` : "";
  el.feedbackModelMeta.textContent = `${sourceLabel} · Model: ${apiResult.model || "iris.5.glance"}${secStr}`;

  // Word-level comparison chips
  el.feedbackWordChips.innerHTML = "";
  evaluation.comparison.targetDiff.forEach((tok) => {
    const chip = document.createElement("span");
    chip.className = `word-chip ${tok.status}`;
    chip.textContent = tok.word;
    chip.title =
      tok.status === "matched"
        ? "Matched in recognized text"
        : tok.status === "optional"
          ? "Optional article"
          : "Not heard in recognized English";
    el.feedbackWordChips.appendChild(chip);
  });

  if (evaluation.comparison.extraWords.length > 0) {
    el.feedbackExtraWords.textContent = `Additional words recognized: ${evaluation.comparison.extraWords.join(", ")}`;
    el.feedbackExtraWords.hidden = false;
  } else {
    el.feedbackExtraWords.hidden = true;
  }

  // Timed segments
  if (Array.isArray(apiResult.segments) && apiResult.segments.length > 0) {
    el.segmentsList.innerHTML = "";
    apiResult.segments.forEach((seg) => {
      const li = document.createElement("li");
      const time = document.createElement("span");
      time.className = "seg-time";
      time.textContent = `${Number(seg.start).toFixed(2)}s – ${Number(seg.end).toFixed(2)}s`;
      const txt = document.createElement("span");
      txt.textContent = seg.text;
      li.appendChild(time);
      li.appendChild(txt);
      el.segmentsList.appendChild(li);
    });
    el.segmentsWrap.hidden = false;
  } else {
    el.segmentsWrap.hidden = true;
  }

  if (replayUrl) {
    el.replayVideoTitle.textContent = replayTitle;
    el.replayVideo.src = replayUrl;
    el.replayVideoBox.hidden = false;
  } else {
    el.replayVideoBox.hidden = true;
  }

  el.feedbackSection.hidden = false;
}

function runSampleClipCheck() {
  activeDeckId = SAMPLE_CLIP_FIXTURE.deckId;
  activePhraseId = SAMPLE_CLIP_FIXTURE.phraseId;
  renderDeckTabs();
  renderPhraseList();
  renderActivePhrase();
  setMode("sample");

  try {
    el.sampleVideo.currentTime = 0;
    el.sampleVideo.play().catch(() => {});
  } catch {
    // Ignore autoplay restrictions
  }

  showStatus("Loaded verified Sign-Speak IRIS 5 translation for the CC BY 3.0 sample clip.");
  renderFeedback(SAMPLE_CLIP_FIXTURE.realSignSpeakResult, {
    sourceLabel: "Verified Sign-Speak IRIS 5 Sample Output",
    replayUrl: SAMPLE_CLIP_FIXTURE.videoUrl,
    replayTitle: "Sample Clip Replay (CC BY 3.0)",
  });
}

// Webcam Recording Flow
async function enableCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showStatus("Camera access is not available in this browser. Try Upload Video or Sample Clip mode.", true);
    return;
  }
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
    el.webcamPreview.srcObject = mediaStream;
    el.webcamConsentCard.hidden = true;
    el.webcamStageWrap.hidden = false;
    el.webcamPreview.hidden = false;
    el.recordedPreview.hidden = true;
    el.btnStartRecord.hidden = false;
    el.btnStopRecord.hidden = true;
    el.btnSubmitRecording.hidden = true;
    el.btnRetakeRecording.hidden = true;
    hideStatus();
  } catch (err) {
    showStatus(`Could not access camera: ${err?.message || "Permission denied"}. You can still use Sample Clip or Upload Video.`, true);
  }
}

function disableCamera() {
  if (recordTimerId) {
    clearInterval(recordTimerId);
    recordTimerId = null;
  }
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  el.webcamPreview.srcObject = null;
  el.webcamStageWrap.hidden = true;
  el.webcamConsentCard.hidden = false;
}

async function startCountdownAndRecord() {
  if (!mediaStream) return;
  el.btnStartRecord.disabled = true;
  el.countdownOverlay.hidden = false;
  for (const step of ["3", "2", "1"]) {
    el.countdownOverlay.textContent = step;
    await new Promise((r) => setTimeout(r, 750));
  }
  el.countdownOverlay.hidden = true;
  el.btnStartRecord.disabled = false;

  recordedChunks = [];
  recordedBlob = null;
  const mimeCandidates = ["video/webm;codecs=vp8", "video/webm", "video/mp4"];
  const mimeType = mimeCandidates.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || "";

  mediaRecorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
  const startTime = performance.now();

  mediaRecorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
  };

  mediaRecorder.onstop = () => {
    if (recordTimerId) {
      clearInterval(recordTimerId);
      recordTimerId = null;
    }
    el.recBadge.hidden = true;
    recordedDuration = Math.max(0.5, (performance.now() - startTime) / 1000);
    recordedBlob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || "video/webm" });
    el.recordedPreview.src = URL.createObjectURL(recordedBlob);
    el.webcamPreview.hidden = true;
    el.recordedPreview.hidden = false;
    el.btnStartRecord.hidden = true;
    el.btnStopRecord.hidden = true;
    el.btnSubmitRecording.hidden = false;
    el.btnRetakeRecording.hidden = false;
    showStatus(`Clip recorded (${recordedDuration.toFixed(1)}s). Review it above, then click Check My Signing.`);
  };

  mediaRecorder.start();
  el.btnStartRecord.hidden = true;
  el.btnStopRecord.hidden = false;
  el.recBadge.hidden = false;
  el.recTimer.textContent = "0.0s";

  recordTimerId = setInterval(() => {
    const elapsed = (performance.now() - startTime) / 1000;
    el.recTimer.textContent = `${elapsed.toFixed(1)}s`;
    if (elapsed >= MAX_RECORD_SECONDS && mediaRecorder?.state === "recording") {
      mediaRecorder.stop();
    }
  }, 150);
}

async function submitClipToProxy(blob, filename, durationSeconds) {
  const { phrase } = findPhrase(activeDeckId, activePhraseId);
  showStatus("Uploading clip to Sign-Speak IRIS 5 and checking your signing… (usually 10–25 seconds)");
  try {
    const result = await translateClipViaProxy({
      baseUrl: appState.proxyUrl,
      blob,
      filename,
      durationSeconds,
      hint: phrase.hint,
      judgeCode: judgeCodeSession,
    });
    hideStatus();
    if (lastReplayObjectUrl) URL.revokeObjectURL(lastReplayObjectUrl);
    lastReplayObjectUrl = URL.createObjectURL(blob);
    renderFeedback(result, {
      sourceLabel: "Live Sign-Speak IRIS 5",
      replayUrl: lastReplayObjectUrl,
      replayTitle: "Your Signed Clip Replay",
    });
  } catch (err) {
    showStatus(err?.message || "Could not complete translation.", true);
  }
}

// Upload Mode helpers
function updateUploadButton() {
  const file = el.videoFileInput.files?.[0];
  const validSize = file && file.size <= MAX_UPLOAD_BYTES;
  el.btnSubmitUpload.disabled = !(file && validSize && el.uploadConsentCheck.checked);
}

// Proxy Modal
async function refreshProxyBadge() {
  if (!appState.proxyUrl) {
    el.proxyStatusDot.classList.remove("connected");
    el.proxyStatusLabel.textContent = "Demo Mode";
    return;
  }
  const health = await checkProxyHealth(appState.proxyUrl);
  if (health.ok && health.data?.configured) {
    el.proxyStatusDot.classList.add("connected");
    el.proxyStatusLabel.textContent = "Live Proxy";
  } else {
    el.proxyStatusDot.classList.remove("connected");
    el.proxyStatusLabel.textContent = "Proxy Offline";
  }
}

function openProxyModal() {
  el.inputProxyUrl.value = appState.proxyUrl || "";
  el.inputJudgeCode.value = judgeCodeSession || "";
  el.proxyTestResult.textContent = "";
  el.proxyModalBackdrop.hidden = false;
  el.inputProxyUrl.focus();
}

function closeProxyModal() {
  el.proxyModalBackdrop.hidden = true;
  el.btnProxySettings.focus();
}

// Event Wiring
el.btnHighContrast.addEventListener("click", () => {
  appState.preferences.highContrast = !appState.preferences.highContrast;
  saveState(appState);
  applyPreferences();
});

el.btnLargeText.addEventListener("click", () => {
  appState.preferences.largeText = !appState.preferences.largeText;
  saveState(appState);
  applyPreferences();
});

el.btnInstantSample.addEventListener("click", runSampleClipCheck);
el.btnWatchReference.addEventListener("click", () => {
  if (!el.referenceDrawer.hidden) closeReferenceDrawer();
  else openReferenceSign();
});
el.btnCloseReference.addEventListener("click", closeReferenceDrawer);
el.btnJumpCachedAvatar.addEventListener("click", () => {
  appState = setPreferredAvatar(appState, "default-female");
  activeDeckId = "everyday-greetings";
  activePhraseId = "greet-hello-meet";
  renderDeckTabs();
  renderPhraseList();
  renderActivePhrase();
  clearFeedback();
  openReferenceSign();
});
el.btnRunSample.addEventListener("click", runSampleClipCheck);

el.modeBtns.forEach((btn) => {
  btn.addEventListener("click", () => setMode(btn.dataset.mode));
});

el.webcamConsentCheck.addEventListener("change", () => {
  el.btnEnableCamera.disabled = !el.webcamConsentCheck.checked;
});
el.btnEnableCamera.addEventListener("click", enableCamera);
el.btnDisableCamera.addEventListener("click", disableCamera);
el.btnStartRecord.addEventListener("click", startCountdownAndRecord);
el.btnStopRecord.addEventListener("click", () => {
  if (mediaRecorder?.state === "recording") mediaRecorder.stop();
});
el.btnRetakeRecording.addEventListener("click", () => {
  el.recordedPreview.hidden = true;
  el.webcamPreview.hidden = false;
  el.btnStartRecord.hidden = false;
  el.btnSubmitRecording.hidden = true;
  el.btnRetakeRecording.hidden = true;
  hideStatus();
});
el.btnSubmitRecording.addEventListener("click", () => {
  if (recordedBlob) {
    submitClipToProxy(recordedBlob, "webcam-practice.webm", recordedDuration);
  }
});

el.videoFileInput.addEventListener("change", () => {
  const file = el.videoFileInput.files?.[0];
  if (!file) {
    el.uploadFileMeta.textContent = "";
  } else if (file.size > MAX_UPLOAD_BYTES) {
    el.uploadFileMeta.textContent = `File is ${(file.size / (1024 * 1024)).toFixed(1)} MB — please pick a clip under 5 MB.`;
  } else {
    el.uploadFileMeta.textContent = `Selected: ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
  }
  updateUploadButton();
});
el.uploadConsentCheck.addEventListener("change", updateUploadButton);
el.btnSubmitUpload.addEventListener("click", () => {
  const file = el.videoFileInput.files?.[0];
  if (file) submitClipToProxy(file, file.name, null);
});

el.btnNextPhrase.addEventListener("click", () => {
  const { deck } = findPhrase(activeDeckId, activePhraseId);
  const idx = deck.phrases.findIndex((p) => p.id === activePhraseId);
  const nextPhrase = deck.phrases[(idx + 1) % deck.phrases.length];
  activePhraseId = nextPhrase.id;
  renderPhraseList();
  renderActivePhrase();
  clearFeedback();
});

el.btnProxySettings.addEventListener("click", openProxyModal);
el.btnCloseModal.addEventListener("click", closeProxyModal);
el.proxyModalBackdrop.addEventListener("click", (ev) => {
  if (ev.target === el.proxyModalBackdrop) closeProxyModal();
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !el.proxyModalBackdrop.hidden) closeProxyModal();
});

el.btnTestProxy.addEventListener("click", async () => {
  const url = el.inputProxyUrl.value.trim();
  el.proxyTestResult.textContent = "Testing connection…";
  const res = await checkProxyHealth(url);
  if (res.ok) {
    el.proxyTestResult.textContent = `Connected! Model: ${res.data.model} · Daily budget remaining: ${res.data.limits?.global_daily_seconds_remaining ?? "?"}s`;
  } else {
    el.proxyTestResult.textContent = `Could not reach proxy (${res.reason || res.status}). Sample Clip mode still works offline.`;
  }
});

el.btnUseDemo.addEventListener("click", async () => {
  appState.proxyUrl = "";
  saveState({ ...appState, proxyUrl: DEMO_MODE_SENTINEL });
  await refreshProxyBadge();
  closeProxyModal();
});

el.btnSaveProxy.addEventListener("click", async () => {
  const entered = el.inputProxyUrl.value.trim();
  appState.proxyUrl = entered;
  judgeCodeSession = el.inputJudgeCode.value.trim();
  // Persist an explicit Demo Mode choice so a reload does not switch back to the live Worker.
  saveState({ ...appState, proxyUrl: entered || DEMO_MODE_SENTINEL });
  await refreshProxyBadge();
  closeProxyModal();
});

el.selectSignerAvatar.addEventListener("change", () => {
  appState = setPreferredAvatar(appState, el.selectSignerAvatar.value);
  if (!el.referenceDrawer.hidden) openReferenceSign();
});
el.btnGenerateSigner.addEventListener("click", () => {
  appState = setPreferredAvatar(appState, el.selectSignerAvatar.value);
  openReferenceSign({ forceGenerate: true });
});

// Initialize
el.selectSignerAvatar.innerHTML = "";
SIGNER_AVATARS.forEach((av) => {
  const opt = document.createElement("option");
  opt.value = av.id;
  opt.textContent = av.label;
  el.selectSignerAvatar.appendChild(opt);
});
syncAvatarPicker();
applyPreferences();
renderStats();
renderDeckTabs();
renderPhraseList();
renderActivePhrase();
refreshProxyBadge();
