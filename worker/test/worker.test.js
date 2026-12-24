import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerHandler } from "../src/index.js";
import { createQuotaStore } from "../src/guardrails.js";

const FAKE_SECRET = "s8k_sk_test_SUPER_SECRET_DO_NOT_LEAK_998877";
const ALLOWED_ORIGIN = "https://otcmgrove.github.io";

function baseEnv(overrides = {}) {
  return {
    SIGNSPEAK_API_KEY: FAKE_SECRET,
    ALLOWED_ORIGINS: "https://otcmgrove.github.io,http://localhost:8080",
    SIGNSPEAK_BASE_URL: "https://api.sign-speak.com/v1",
    DEFAULT_SLR_MODEL: "iris.5.glance",
    MAX_UPLOAD_BYTES: "1024",
    MAX_CLIP_SECONDS: "15",
    PER_VISITOR_DAILY_LIMIT: "3",
    GLOBAL_DAILY_SECONDS_BUDGET: "30",
    POLL_MAX_ATTEMPTS: "5",
    POLL_INTERVAL_MS: "1",
    ...overrides,
  };
}

function makeTranslateRequest({ bytes = new Uint8Array([1, 2, 3, 4]), filename = "sample.mp4", mime = "video/mp4", duration = "5", origin = ALLOWED_ORIGIN, ip = "203.0.113.10", mode, judgeCode } = {}) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: mime }), filename);
  if (duration !== null) form.append("duration_seconds", String(duration));
  if (mode) form.append("mode", mode);
  const headers = new Headers();
  if (origin) headers.set("Origin", origin);
  if (ip) headers.set("CF-Connecting-IP", ip);
  if (judgeCode) headers.set("X-Judge-Code", judgeCode);
  return new Request("https://proxy.example.workers.dev/api/translate", {
    method: "POST",
    headers,
    body: form,
  });
}

function mockSignSpeakFetch({ pollStates = ["queued", "completed"], leakKeyOnError = false } = {}) {
  const calls = [];
  let pollIdx = 0;

  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", headers: init.headers, body: init.body });

    if (leakKeyOnError) {
      return new Response(
        JSON.stringify({ error: { code: "upstream_boom", message: `Failed with key ${FAKE_SECRET} and Bearer ${FAKE_SECRET}` } }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/files") && init.method === "POST") {
      // Verify purpose is sent before file
      const keys = Array.from(init.body.keys());
      assert.equal(keys[0], "purpose", "purpose must come before file");
      assert.equal(keys[1], "file", "file must be second field");
      assert.equal(init.body.get("purpose"), "input");
      return new Response(JSON.stringify({ id: "file_test_123", purpose: "input" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.endsWith("/sign/translations") && init.method === "POST") {
      const payload = JSON.parse(init.body);
      assert.equal(payload.input.file_id, "file_test_123");
      return new Response(
        JSON.stringify({ id: "slrtx_test_456", status: "queued", model: payload.model }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/sign/translations/slrtx_test_456") && (!init.method || init.method === "GET")) {
      const state = pollStates[Math.min(pollIdx++, pollStates.length - 1)];
      if (state === "completed") {
        return new Response(
          JSON.stringify({
            id: "slrtx_test_456",
            status: "completed",
            model: "iris.5.glance",
            text: "Books. Every day, my daughter and I read a book together.",
            confidence: 0.97856,
            segments: [
              { id: "seg_1", start: 1.001, end: 2.169, text: "Books." },
              { id: "seg_2", start: 5.072, end: 10.644, text: "Every day, my daughter and I read a book together." },
            ],
            usage: { input_seconds: 13.847 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ id: "slrtx_test_456", status: state, model: "iris.5.glance" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.endsWith("/avatars") && (!init.method || init.method === "GET")) {
      if (pollStates[0] === "avatars_fail") {
        return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
      }
      return new Response(
        JSON.stringify({
          object: "list",
          data: [
            { id: "default-female", object: "avatar", name: "Default female signer", custom: false },
            { id: "default-male", object: "avatar", name: "Default male signer", custom: false },
            { id: "v2-subject-1", object: "avatar", name: "Subject 1 (v2, replaceable background)", custom: false },
            { id: "v2-subject-2", object: "avatar", name: "Subject 2 (v2, replaceable background)", custom: false },
            { id: "v2-subject-3", object: "avatar", name: "Subject 3 (v2, replaceable background)", custom: false },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/realtime/client_secrets") && init.method === "POST") {
      return new Response(
        JSON.stringify({ value: "s8k_cs_ephemeral_session_only", expires_at: 1798000000 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/sign/generations") && init.method === "POST") {
      const genPayload = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ id: "slggen_789", status: "queued", model: "slg.3.sm", avatar: genPayload.avatar }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/sign/generations/slggen_789")) {
      return new Response(
        JSON.stringify({
          id: "slggen_789",
          status: "completed",
          model: "slg.3.sm",
          avatar: "default-female",
          output: { url: "https://example.com/avatar.mp4", mime_type: "video/mp4", duration_sec: 1.5, expires_at: 1798000000 },
          segments: [{ id: "seg_g1", start: 0, end: 1.5, text: "Hello, nice to meet you." }],
          usage: { input_seconds: 1.5 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({ error: { message: "Not mocked" } }), { status: 404 });
  };

  return { fetchImpl, calls };
}

test("GET /api/health returns safe config and never leaks API key", async () => {
  const worker = createWorkerHandler({ quotaStore: createQuotaStore() });
  const req = new Request("https://proxy.example.workers.dev/api/health", {
    headers: { Origin: ALLOWED_ORIGIN },
  });
  const res = await worker.fetch(req, baseEnv());
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.equal(raw.includes(FAKE_SECRET), false, "Secret must never appear in health response");
  const json = JSON.parse(raw);
  assert.equal(json.status, "ok");
  assert.equal(json.configured, true);
  assert.equal(json.limits.max_clip_seconds, 15);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
});

test("CORS origin lock rejects disallowed origins and handles OPTIONS preflight", async () => {
  const worker = createWorkerHandler({ quotaStore: createQuotaStore() });

  const badOptions = new Request("https://proxy.example.workers.dev/api/translate", {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example.com" },
  });
  const badOptRes = await worker.fetch(badOptions, baseEnv());
  assert.equal(badOptRes.status, 403);

  const goodOptions = new Request("https://proxy.example.workers.dev/api/translate", {
    method: "OPTIONS",
    headers: { Origin: ALLOWED_ORIGIN },
  });
  const goodOptRes = await worker.fetch(goodOptions, baseEnv());
  assert.equal(goodOptRes.status, 204);
  assert.equal(goodOptRes.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);

  const badPost = makeTranslateRequest({ origin: "https://evil.example.com" });
  const badPostRes = await worker.fetch(badPost, baseEnv());
  assert.equal(badPostRes.status, 403);

  const noOriginPost = makeTranslateRequest({ origin: null });
  const noOriginRes = await worker.fetch(noOriginPost, baseEnv());
  assert.equal(noOriginRes.status, 403);
});

test("POST /api/translate enforces upload size, duration, and MIME limits", async () => {
  const { fetchImpl } = mockSignSpeakFetch();
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });

  const oversized = makeTranslateRequest({ bytes: new Uint8Array(2048) });
  const resSize = await worker.fetch(oversized, baseEnv({ MAX_UPLOAD_BYTES: "1024" }));
  assert.equal(resSize.status, 413);

  const tooLong = makeTranslateRequest({ duration: "22.5" });
  const resDur = await worker.fetch(tooLong, baseEnv({ MAX_CLIP_SECONDS: "15" }));
  assert.equal(resDur.status, 400);
  assert.equal((await resDur.json()).error.code, "clip_too_long");

  const badMime = makeTranslateRequest({ mime: "text/plain" });
  const resMime = await worker.fetch(badMime, baseEnv());
  assert.equal(resMime.status, 415);
});

test("POST /api/translate enforces per-visitor daily rate limit", async () => {
  const { fetchImpl } = mockSignSpeakFetch({ pollStates: ["completed"] });
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });
  const env = baseEnv({ PER_VISITOR_DAILY_LIMIT: "2", GLOBAL_DAILY_SECONDS_BUDGET: "500" });

  const r1 = await worker.fetch(makeTranslateRequest({ ip: "198.51.100.5", duration: "4" }), env);
  const r2 = await worker.fetch(makeTranslateRequest({ ip: "198.51.100.5", duration: "4" }), env);
  const r3 = await worker.fetch(makeTranslateRequest({ ip: "198.51.100.5", duration: "4" }), env);

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 429);
  assert.equal((await r3.json()).error.code, "visitor_rate_limited");
});

test("POST /api/translate enforces global daily seconds budget cap", async () => {
  const { fetchImpl } = mockSignSpeakFetch({ pollStates: ["completed"] });
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });
  const env = baseEnv({ PER_VISITOR_DAILY_LIMIT: "10", GLOBAL_DAILY_SECONDS_BUDGET: "20" });

  // First call consumes 13.847 billed seconds
  const r1 = await worker.fetch(makeTranslateRequest({ ip: "198.51.100.1", duration: "8" }), env);
  assert.equal(r1.status, 200);

  // Second call estimates 8s -> 13.847 + 8 > 20 -> rejected
  const r2 = await worker.fetch(makeTranslateRequest({ ip: "198.51.100.2", duration: "8" }), env);
  assert.equal(r2.status, 429);
  assert.equal((await r2.json()).error.code, "daily_budget_reached");
});

test("POST /api/translate happy path uploads, submits, polls, and returns clean IRIS 5 payload", async () => {
  const { fetchImpl, calls } = mockSignSpeakFetch({ pollStates: ["queued", "completed"] });
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });

  const res = await worker.fetch(makeTranslateRequest({ duration: "13.9" }), baseEnv());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "completed");
  assert.equal(body.text, "Books. Every day, my daughter and I read a book together.");
  assert.ok(body.confidence > 0.97);
  assert.equal(body.segments.length, 2);
  assert.equal(calls.length, 4); // upload + create + 2 polls
  assert.equal(calls[0].headers.Authorization, `Bearer ${FAKE_SECRET}`);
});

test("POST /api/translate async mode + GET /api/translate/:id polling", async () => {
  const { fetchImpl } = mockSignSpeakFetch({ pollStates: ["completed"] });
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });

  const createRes = await worker.fetch(makeTranslateRequest({ mode: "async", duration: "6" }), baseEnv());
  assert.equal(createRes.status, 202);
  const created = await createRes.json();
  assert.equal(created.id, "slrtx_test_456");

  const pollReq = new Request("https://proxy.example.workers.dev/api/translate/slrtx_test_456", {
    method: "GET",
    headers: { Origin: ALLOWED_ORIGIN },
  });
  const pollRes = await worker.fetch(pollReq, baseEnv());
  assert.equal(pollRes.status, 200);
  const polled = await pollRes.json();
  assert.equal(polled.status, "completed");
});

test("Upstream error responses scrub SIGNSPEAK_API_KEY and Bearer tokens", async () => {
  const { fetchImpl } = mockSignSpeakFetch({ leakKeyOnError: true });
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });

  const res = await worker.fetch(makeTranslateRequest({ duration: "5" }), baseEnv());
  assert.equal(res.status, 502);
  const raw = await res.text();
  assert.equal(raw.includes(FAKE_SECRET), false, "API key must be scrubbed from upstream errors");
  assert.equal(raw.includes("[REDACTED]"), true);
});

test("Optional JUDGE_ACCESS_CODE gates protected routes when configured", async () => {
  const { fetchImpl } = mockSignSpeakFetch({ pollStates: ["completed"] });
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });
  const env = baseEnv({ JUDGE_ACCESS_CODE: "IRIS5-2026" });

  const denied = await worker.fetch(makeTranslateRequest({ judgeCode: "WRONG" }), env);
  assert.equal(denied.status, 401);

  const allowed = await worker.fetch(makeTranslateRequest({ judgeCode: "IRIS5-2026" }), env);
  assert.equal(allowed.status, 200);
});

test("POST /api/realtime/session mints ephemeral client secret without leaking main key", async () => {
  const { fetchImpl } = mockSignSpeakFetch();
  const worker = createWorkerHandler({ fetchImpl, quotaStore: createQuotaStore() });

  const req = new Request("https://proxy.example.workers.dev/api/realtime/session", {
    method: "POST",
    headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "iris.5.glance" }),
  });
  const res = await worker.fetch(req, baseEnv());
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.equal(raw.includes(FAKE_SECRET), false);
  // Ephemeral client secret is intentionally scrubbed only for main secret? Wait: check pattern!
  const json = JSON.parse(raw);
  assert.equal(json.model, "iris.5.glance");
  assert.equal(json.client_secret, "s8k_cs_ephemeral_session_only");
});

test("POST /api/generate & GET /api/generate/:id handle sync polling, async mode, and validation", async () => {
  const { fetchImpl } = mockSignSpeakFetch();
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });

  const badReq = new Request("https://proxy.example.workers.dev/api/generate", {
    method: "POST",
    headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "" }),
  });
  const badRes = await worker.fetch(badReq, baseEnv());
  assert.equal(badRes.status, 400);

  // Default sync-polled mode returns completed avatar output directly
  const syncReq = new Request("https://proxy.example.workers.dev/api/generate", {
    method: "POST",
    headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Hello, nice to meet you.", avatar: "default-female" }),
  });
  const syncRes = await worker.fetch(syncReq, baseEnv());
  assert.equal(syncRes.status, 200);
  const syncData = await syncRes.json();
  assert.equal(syncData.status, "completed");
  assert.equal(syncData.output.url, "https://example.com/avatar.mp4");
  assert.equal(syncData.output.duration_sec, 1.5);

  // Async mode returns 202 immediately + GET polling
  const asyncReq = new Request("https://proxy.example.workers.dev/api/generate", {
    method: "POST",
    headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Book", avatar: "default-female", mode: "async" }),
  });
  const asyncRes = await worker.fetch(asyncReq, baseEnv());
  assert.equal(asyncRes.status, 202);
  assert.equal((await asyncRes.json()).id, "slggen_789");

  const pollRes = await worker.fetch(
    new Request("https://proxy.example.workers.dev/api/generate/slggen_789", { headers: { Origin: ALLOWED_ORIGIN } }),
    baseEnv(),
  );
  assert.equal(pollRes.status, 200);
  assert.equal((await pollRes.json()).status, "completed");
});

test("Returns 503 when SIGNSPEAK_API_KEY is missing", async () => {
  const worker = createWorkerHandler({ quotaStore: createQuotaStore() });
  const res = await worker.fetch(makeTranslateRequest(), baseEnv({ SIGNSPEAK_API_KEY: "" }));
  assert.equal(res.status, 503);
});

test("GET /api/avatars returns the 5 Sign-Speak avatars without leaking the key", async () => {
  const { fetchImpl, calls } = mockSignSpeakFetch();
  const worker = createWorkerHandler({ fetchImpl, quotaStore: createQuotaStore() });
  const res = await worker.fetch(
    new Request("https://proxy.example.workers.dev/api/avatars", { headers: { Origin: ALLOWED_ORIGIN } }),
    baseEnv(),
  );
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.equal(raw.includes(FAKE_SECRET), false);
  const body = JSON.parse(raw);
  assert.equal(body.source, "sign_speak");
  assert.deepEqual(body.data.map((a) => a.id), ["default-female", "default-male", "v2-subject-1", "v2-subject-2", "v2-subject-3"]);
  assert.equal(calls[0].headers.Authorization, `Bearer ${FAKE_SECRET}`);
});

test("GET /api/avatars falls back to built-in list when upstream fails, and rejects bad origins", async () => {
  const { fetchImpl } = mockSignSpeakFetch({ pollStates: ["avatars_fail"] });
  const worker = createWorkerHandler({ fetchImpl, quotaStore: createQuotaStore() });
  const res = await worker.fetch(
    new Request("https://proxy.example.workers.dev/api/avatars", { headers: { Origin: ALLOWED_ORIGIN } }),
    baseEnv(),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.source, "builtin_fallback");
  assert.equal(body.data.length, 5);

  const bad = await worker.fetch(
    new Request("https://proxy.example.workers.dev/api/avatars", { headers: { Origin: "https://evil.example.com" } }),
    baseEnv(),
  );
  assert.equal(bad.status, 403);
});

test("POST /api/generate passes the selected avatar through and rejects unknown avatars", async () => {
  const { fetchImpl, calls } = mockSignSpeakFetch();
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });

  const ok = await worker.fetch(
    new Request("https://proxy.example.workers.dev/api/generate", {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello, nice to meet you.", avatar: "v2-subject-2", mode: "async" }),
    }),
    baseEnv(),
  );
  assert.equal(ok.status, 202);
  const createCall = calls.find((c) => c.url.endsWith("/sign/generations") && c.method === "POST");
  assert.equal(JSON.parse(createCall.body).avatar, "v2-subject-2");
  assert.equal((await ok.json()).avatar, "v2-subject-2");

  const bad = await worker.fetch(
    new Request("https://proxy.example.workers.dev/api/generate", {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Book", avatar: "../../etc/passwd" }),
    }),
    baseEnv(),
  );
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, "invalid_avatar");
  assert.equal(calls.filter((c) => c.url.endsWith("/sign/generations")).length, 1, "invalid avatar must not reach Sign-Speak");
});

test("v3: default upload cap is 10 MB (10485760) and clip cap stays 15 s", async () => {
  const { getConfig } = await import("../src/config.js");
  const { readFileSync } = await import("node:fs");
  const cfg = getConfig({});
  assert.equal(cfg.maxUploadBytes, 10485760);
  assert.equal(cfg.maxClipSeconds, 15);
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, /MAX_UPLOAD_BYTES = "10485760"/);
  assert.match(toml, /MAX_CLIP_SECONDS = "15"/);

  const { fetchImpl } = mockSignSpeakFetch();
  const worker = createWorkerHandler({ fetchImpl, sleepImpl: async () => {}, quotaStore: createQuotaStore() });
  const defaults = { ...baseEnv() };
  delete defaults.MAX_UPLOAD_BYTES;
  const ok = makeTranslateRequest({ bytes: new Uint8Array(6 * 1024 * 1024) });
  const resOk = await worker.fetch(ok, defaults);
  assert.notEqual(resOk.status, 413, "6 MB clip (was over old 5 MB cap) is accepted");
  const big = makeTranslateRequest({ bytes: new Uint8Array(10485760 + 1) });
  const resBig = await worker.fetch(big, defaults);
  assert.equal(resBig.status, 413);
  assert.match((await resBig.json()).error.message, /10 MB/);
});

// ---------------- v8: POST /api/report (text-only miss reports) ----------------

function makeReportRequest(body, { origin = ALLOWED_ORIGIN, ip = "203.0.113.77", contentType = "application/json", raw } = {}) {
  const headers = new Headers();
  if (origin) headers.set("Origin", origin);
  if (ip) headers.set("CF-Connecting-IP", ip);
  if (contentType) headers.set("Content-Type", contentType);
  return new Request("https://proxy.example.workers.dev/api/report", {
    method: "POST",
    headers,
    body: raw !== undefined ? raw : JSON.stringify(body),
  });
}

function fakeKV() {
  const data = new Map();
  const puts = [];
  return {
    data,
    puts,
    async put(k, v, opts) { data.set(k, v); puts.push({ k, opts }); },
    async get(k) { return data.get(k) ?? null; },
  };
}

test("v8 POST /api/report stores a text-only report in KV with 90-day TTL and returns { ok, id }", async () => {
  const kv = fakeKV();
  const handler = createWorkerHandler({ fetchImpl: async () => { throw new Error("upstream must not be called"); } });
  const res = await handler.fetch(
    makeReportRequest({ target: "Where is the bathroom?", heard: "Where is the bedroom", confidence: 0.42, note: "Signed twice", appVersion: "v8" }),
    baseEnv({ MISS_REPORTS: kv }),
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.match(body.id, /^miss:\d{4}-\d{2}-\d{2}T[0-9:.]+Z:[0-9a-f]{8}$/);
  assert.equal(kv.data.size, 1);
  const stored = JSON.parse(kv.data.get(body.id));
  assert.equal(stored.target, "Where is the bathroom?");
  assert.equal(stored.heard, "Where is the bedroom");
  assert.equal(stored.confidence, 0.42);
  assert.equal(kv.puts[0].opts.expirationTtl, 90 * 24 * 60 * 60);
  assert.ok(!JSON.stringify(stored).includes("203.0.113.77"), "no IP stored");
});

test("v8 POST /api/report rejects unexpected fields, media, oversize bodies, bad confidence, missing target, and bad origins", async () => {
  const kv = fakeKV();
  const handler = createWorkerHandler({});
  const env = baseEnv({ MISS_REPORTS: kv });
  let res = await handler.fetch(makeReportRequest({ target: "Book", video: "data:video/mp4;base64,AAAA" }), env);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, "unexpected_field");
  res = await handler.fetch(makeReportRequest({ target: "Book", heard: "x".repeat(301) }), env);
  assert.equal(res.status, 400);
  res = await handler.fetch(makeReportRequest({ target: "Book", confidence: 1.5 }), env);
  assert.equal(res.status, 400);
  res = await handler.fetch(makeReportRequest({ target: "Book", heard: { blob: 1 } }), env);
  assert.equal(res.status, 400);
  res = await handler.fetch(makeReportRequest({ heard: "Book" }), env);
  assert.equal((await res.json()).error.code, "missing_target");
  res = await handler.fetch(makeReportRequest(null, { raw: "{not json" }), env);
  assert.equal(res.status, 400);
  res = await handler.fetch(makeReportRequest(null, { raw: JSON.stringify({ target: "Book", note: "n".repeat(3000) }) }), env);
  assert.equal(res.status, 413);
  res = await handler.fetch(makeReportRequest({ target: "Book" }, { contentType: "multipart/form-data" }), env);
  assert.equal(res.status, 415);
  res = await handler.fetch(makeReportRequest({ target: "Book" }, { origin: "https://evil.example" }), env);
  assert.equal(res.status, 403);
  assert.equal(kv.data.size, 0);
});

test("v8 POST /api/report works without a Sign-Speak key and rate-limits a single visitor", async () => {
  const kv = fakeKV();
  const handler = createWorkerHandler({});
  const env = baseEnv({ MISS_REPORTS: kv, SIGNSPEAK_API_KEY: "" });
  for (let i = 0; i < 10; i++) {
    const res = await handler.fetch(makeReportRequest({ target: "Hello", confidence: null }, { ip: "198.51.100.9" }), env);
    assert.equal(res.status, 200, "report " + i);
  }
  const limited = await handler.fetch(makeReportRequest({ target: "Hello" }, { ip: "198.51.100.9" }), env);
  assert.equal(limited.status, 429);
  const other = await handler.fetch(makeReportRequest({ target: "Hello" }, { ip: "198.51.100.10" }), env);
  assert.equal(other.status, 200);
});

test("v8 existing routes are unchanged: health still 200 and unknown routes still 404", async () => {
  const handler = createWorkerHandler({});
  const res = await handler.fetch(new Request("https://proxy.example.workers.dev/api/health"), baseEnv());
  assert.equal(res.status, 200);
  const nf = await handler.fetch(new Request("https://proxy.example.workers.dev/api/report", { method: "GET", headers: { Origin: ALLOWED_ORIGIN } }), baseEnv());
  assert.equal(nf.status, 404);
});
