/**
 * Orientation modes for Sign & Check (display only).
 *
 *  - "side-by-side" (default, "Follow Along"): the signer AND the learner's selfie view are both
 *    mirrored, like standing beside a teacher in front of a mirror. The learner matches the
 *    signer's hands on the same side of the screen.
 *  - "face-to-face" ("Real Conversation"): the signer is shown unmirrored, like someone sitting
 *    across a table. The learner's own selfie view stays mirrored, because that is how every
 *    phone and video-call camera shows you and feels natural.
 *
 * IMPORTANT: these are CSS display transforms only. The recorded video that is uploaded to
 * Sign-Speak is always the raw, unmirrored camera stream, in both modes.
 */

export const ORIENTATION_SIDE_BY_SIDE = "side-by-side";
export const ORIENTATION_FACE_TO_FACE = "face-to-face";
export const ORIENTATION_MODES = [ORIENTATION_SIDE_BY_SIDE, ORIENTATION_FACE_TO_FACE];
export const DEFAULT_ORIENTATION = ORIENTATION_SIDE_BY_SIDE;

export function normalizeOrientation(mode) {
  return ORIENTATION_MODES.includes(mode) ? mode : DEFAULT_ORIENTATION;
}

export const ORIENTATION_INFO = {
  [ORIENTATION_SIDE_BY_SIDE]: {
    title: "Side-by-Side",
    subtitle: "Follow Along",
    signerBadge: "Side-by-Side · Mirrored",
    help: "Like standing beside a teacher in a mirror — match their hands on the same side of the screen.",
  },
  [ORIENTATION_FACE_TO_FACE]: {
    title: "Face-to-Face",
    subtitle: "Real Conversation",
    signerBadge: "Face-to-Face · Unmirrored",
    help: "Like someone facing you in real life — best for reading ASL or left-handed learners.",
  },
};

/**
 * Returns which on-screen videos are mirrored (flipped left-right) for a mode.
 * @param {string} mode
 * @param {{ sample?: boolean }} opts  sample=true when the "You" replay is the sample clip (another signer).
 */
export function orientationDisplay(mode, { sample = false } = {}) {
  const m = normalizeOrientation(mode);
  const signerMirrored = m === ORIENTATION_SIDE_BY_SIDE;
  return {
    mode: m,
    signerMirrored,            // reference signer (practice pane)
    replaySignerMirrored: signerMirrored, // reference signer (results replay)
    cameraMirrored: true,      // live selfie preview: always mirrored (comfortable selfie view)
    recordedPreviewMirrored: true, // learner's own recording playback: same as the live preview
    replayYouMirrored: sample ? signerMirrored : true, // sample clip is another signer -> follow signer
    uploadMirrored: false,     // the file sent to Sign-Speak is never flipped
    signerBadge: ORIENTATION_INFO[m].signerBadge,
    youBadge: "Mirrored",
    help: ORIENTATION_INFO[m].help,
  };
}
