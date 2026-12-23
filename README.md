# Sign & Check — Accessible ASL Practice Studio (IRIS 5)

Built by **Perpetual Grove Software Engineering & Research (PG-SER)** for the **Sign-Speak IRIS 5 Hackathon**.

**Sign & Check** is a warm, privacy-first, WCAG AA+ accessible ASL practice web app designed for learners and judges alike. It pairs guided everyday ASL phrase decks with honest, visual feedback powered by Sign-Speak's direct **v1 REST API** (`iris.5.glance`) — with zero account required, zero sound reliance, and a one-click **Try Sample Clip** mode that works immediately without a webcam.

---

## Folder Structure

```
/workspace/iris5/app/
├── README.md
├── package.json                 # Unified test & local server scripts
├── worker/                      # Deploy-ready Cloudflare Worker Proxy
│   ├── wrangler.toml            # Worker config (origins, size/duration/budget caps)
│   ├── package.json
│   ├── src/
│   │   ├── index.js             # Routes: /api/health, /api/translate, /api/realtime/session, /api/generate
│   │   ├── config.js            # Environment & limit defaults
│   │   ├── guardrails.js        # CORS origin lock, hashed-IP daily rate limit, global budget, secret scrubbing
│   │   └── signspeak.js         # Direct Sign-Speak v1 REST client (Bearer auth, no legacy SDK)
│   └── test/
│       └── worker.test.js       # 12 unit tests (CORS, quotas, size/duration caps, secret non-leakage, mocked API)
├── frontend/                    # Static web app ready for GitHub Pages (zero build step)
│   ├── index.html               # Semantic HTML5, WCAG AA+, skip link, ARIA landmarks & live regions
│   ├── styles/main.css          # Warm editorial palette + High Contrast & Large Text modes + reduced motion
│   ├── assets/clips/
│   │   ├── asl_book_ccby3.mp4   # Verified CC BY 3.0 sample clip ("ASL BOOK" by Richard Goodrow)
│   │   └── avatar_hello_slg3.mp4 # Verified Sign-Speak slg.3.sm 720p reference avatar clip
│   └── src/
│       ├── app.js               # Decks, Sample Clip instant mode, Webcam MediaRecorder w/ consent, Upload
│       ├── decks.js             # 4 guided decks (16 phrases) + verified IRIS 5 sample output
│       ├── matcher.js           # Normalized English comparison & honest 3-state feedback engine
│       ├── storage.js           # Local-only browser progress & accessibility preference storage
│       └── api.js               # Worker proxy client
└── test/
    └── frontend.test.js         # 7 unit tests for phrase normalization, matching, and deck integrity
```

---

## Running Locally

### 1. Run All Automated Tests
```bash
cd /workspace/iris5/app
npm test
```

### 2. Serve the Frontend Locally
```bash
cd /workspace/iris5/app
npm run serve:frontend
# Open http://localhost:8080
```
Click **Try Sample Clip (No Camera Needed)** to experience the complete Sign-Speak IRIS 5 recognition & word-comparison loop immediately with zero webcam and zero API spend.

---

## Deploying (Milestone 2)

### 1. Deploy the Cloudflare Worker Proxy
```bash
cd /workspace/iris5/app/worker
# Store your Sign-Speak secret key securely as a Worker secret (never commit it):
wrangler secret put SIGNSPEAK_API_KEY
# Optional: set a shared judge access code if desired
# wrangler secret put JUDGE_ACCESS_CODE
# Deploy to Cloudflare's free tier:
wrangler deploy
```
Update `ALLOWED_ORIGINS` in `worker/wrangler.toml` to include your production GitHub Pages origin (e.g., `https://otcmgrove.github.io`).

### 2. Deploy the Static Frontend to GitHub Pages
Live demo on GitHub Pages: `https://otcmgrove.github.io/sign-and-check/` (published from `frontend/` via `gh-pages`), then open **Demo Mode / Proxy Settings** in the app header (or set the default proxy URL) to connect your deployed Worker.

---

## Security, Privacy & Attribution

- **API Key Protection:** `SIGNSPEAK_API_KEY` lives strictly in Cloudflare Worker secrets, is never sent to the browser, and is automatically scrubbed from any upstream error response.
- **Abuse Controls:** Strict `ALLOWED_ORIGINS` CORS lock, 10 MB upload cap, 15-second clip cap, hashed-IP per-visitor daily rate limit (20/day), and global daily input-seconds budget cap (600 s/day).
- **Consent & Privacy:** Camera access is never requested automatically; learners must explicitly confirm consent before enabling video-only capture (audio is never recorded) or uploading a video. Progress and streaks are stored strictly in browser `localStorage`.
- **Sample Video Attribution:** *"ASL BOOK"* by **Richard Goodrow**, sourced from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:ASL_BOOK.ogv) and licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0). Converted from OGV to MP4 with audio removed.
- **Honest Feedback Framing:** Sign & Check measures whether Sign-Speak IRIS 5 understood your signing as the target English phrase — it never claims to grade handshape or regional ASL variation.

## Live Deployment

- Frontend: https://otcmgrove.github.io/sign-and-check/ (Live Mode by default; Demo Mode available via the status button in the header)
- Worker proxy: https://sign-and-check-api.otcmgrove.workers.dev (`ALLOWED_ORIGINS` locked to `https://otcmgrove.github.io`; `SIGNSPEAK_API_KEY` stored only as an encrypted Worker secret)
