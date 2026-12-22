#!/usr/bin/env node
// What src/engine counts on, tried against a real engine: a scratch home, a scratch Claude home, a made-up key and a
// stand-in model server on this PC. No login, no model call, nothing of the person's own homes is read or written.
//
//   node t3/update/contract.mjs --t3 <t3 executable> --version <x.y.z> --out <a new folder> [--protocol 2]
//
// Writes <out>/contract.json ({ checks: [{ name, ok, detail, ms }] }) and exits 1 when a check fails.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const T3 = flag("--t3");
const VERSION = flag("--version");
const OUT = flag("--out") && path.resolve(flag("--out"));
const PROTOCOL = flag("--protocol") ?? "2";
if (!T3 || !VERSION || !OUT) {
  console.error("usage: contract.mjs --t3 <exe> --version <x.y.z> --out <new folder>");
  process.exit(64);
}
if (fs.existsSync(OUT) && fs.readdirSync(OUT).length) throw new Error(`${OUT} is not empty: give a new folder`);
const MARK = "STAND-IN-REPLY-7f3a";
const KEY = "sk-ant-api03-made-up-for-a-contract-test-00000000000000000000000";
const id = () => randomUUID();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const free = () => new Promise((r) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

const home = path.join(OUT, "engine-home");
const claudeHome = path.join(OUT, "claude-home");
const work = path.join(OUT, "example-project");
for (const d of [home, claudeHome, work, path.join(OUT, "codex-home")]) fs.mkdirSync(d, { recursive: true });
const gitInit = (cwd, ...a) => execFileSync("git", ["-c", "user.name=contract", "-c", "user.email=contract@example.invalid", ...a], { cwd, windowsHide: true });
gitInit(work, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(work, "README.md"), "example-project\n");
gitInit(work, "add", "README.md");
gitInit(work, "commit", "-q", "-m", "start");
const fwd = work.replace(/\\/g, "/");
const trust = Object.fromEntries([fwd, fwd.replace(/\//g, "\\")].map((d) => [d, { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }]));
fs.writeFileSync(path.join(claudeHome, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, lastOnboardingVersion: "9.9.9", customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] }, projects: trust }));
fs.writeFileSync(path.join(claudeHome, "settings.json"), "{}");

// The stand-in model: every /v1/messages answers one text block with the mark.
let modelCalls = 0;
const sse = (res, events) => { res.writeHead(200, { "content-type": "text/event-stream" }); for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`); res.end(); };
const api = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (/count_tokens/.test(req.url)) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"input_tokens":1}'); }
    if (!/\/v1\/messages(\?|$)/.test(req.url)) { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"type":"error","error":{"type":"not_found_error","message":"none"}}'); }
    modelCalls++;
    let m = {};
    try { m = JSON.parse(body); } catch {}
    sse(res, [
      { type: "message_start", message: { id: `msg_${modelCalls}`, type: "message", role: "assistant", model: m.model ?? "stand-in", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `${MARK} ${modelCalls}` } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: "message_stop" },
    ]);
  });
});
await new Promise((r) => api.listen(0, "127.0.0.1", r));

const env = { ...process.env };
for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC_|DUMMYPLANE|AI_AGENT|T3CODE|CODEX_)/i.test(k)) delete env[k];
Object.assign(env, {
  CLAUDE_CONFIG_DIR: claudeHome,
  CODEX_HOME: path.join(OUT, "codex-home"),
  ANTHROPIC_API_KEY: KEY,
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}/contract`,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  DISABLE_AUTOUPDATER: "1",
  T3CODE_TELEMETRY_ENABLED: "false",
  DO_NOT_TRACK: "1",
});

const checks = [];
const check = async (name, fn) => {
  const t0 = Date.now();
  try {
    const detail = await fn();
    checks.push({ name, ok: true, detail: typeof detail === "string" ? detail : "", ms: Date.now() - t0 });
  } catch (e) {
    checks.push({ name, ok: false, detail: String(e?.message ?? e).slice(0, 600), ms: Date.now() - t0 });
  }
  const c = checks.at(-1);
  console.log(`${c.ok ? "ok  " : "FAIL"} ${name} (${c.ms} ms)${c.detail ? `: ${c.detail}` : ""}`);
  return c.ok;
};

async function connect(url, token) {
  const r = await fetch(`${url}/api/auth/websocket-ticket`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`ticket ${r.status}`);
  const { ticket } = await r.json();
  const ws = new WebSocket(`${url.replace("http", "ws")}/ws?orchestrationProtocol=${PROTOCOL}&wsTicket=${encodeURIComponent(ticket)}`);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = (e) => no(new Error(`ws ${e.message || "failed"}`)); });
  let n = 0;
  const calls = new Map();
  ws.onmessage = (e) => {
    const d = JSON.parse(String(e.data));
    for (const m of Array.isArray(d) ? d : [d]) {
      if (m._tag === "Ping") { ws.send(JSON.stringify({ _tag: "Pong" })); continue; }
      const c = calls.get(String(m.requestId));
      if (!c) continue;
      if (m._tag === "Chunk") { for (const v of m.values) c.on?.(typeof v === "string" ? JSON.parse(v) : v); ws.send(JSON.stringify({ _tag: "Ack", requestId: m.requestId })); }
      if (m._tag === "Exit") { calls.delete(String(m.requestId)); m.exit._tag === "Success" ? c.ok(m.exit.value) : c.no(new Error(JSON.stringify(m.exit.cause).slice(0, 900))); }
    }
  };
  const call = (tag, payload, on) => new Promise((ok, no) => { const i = String(++n); calls.set(i, { ok, no, on }); ws.send(JSON.stringify({ _tag: "Request", id: i, tag, payload, headers: [] })); });
  return { call, close: () => ws.close() };
}

let engine;
const stopEngine = () => {
  if (!engine || engine.exitCode !== null) return;
  if (process.platform === "win32") {
    try { execFileSync("taskkill", ["/pid", String(engine.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  } else engine.kill();
};
const limit = setTimeout(() => { console.error("contract: stopped by its own 5 minute limit"); stopEngine(); process.exit(1); }, 300_000);

try {
  await check("t3 --version names the pinned version", () => {
    const said = execFileSync(T3, ["--version"], { env, windowsHide: true, encoding: "utf8" }).trim();
    if (!said.includes(VERSION)) throw new Error(`says ${said}`);
    return said;
  });

  const port = await free();
  const url = `http://127.0.0.1:${port}`;
  const started = await check("serve starts on a scratch home and answers /.well-known/t3/environment", async () => {
    const log = fs.openSync(path.join(OUT, "serve.log"), "a");
    engine = spawn(T3, ["serve", "--base-dir", home, "--host", "127.0.0.1", "--port", String(port), "--no-browser", work], { env, stdio: ["ignore", log, log], windowsHide: true });
    const t0 = Date.now();
    for (;;) {
      if (engine.exitCode !== null) throw new Error(`engine exited ${engine.exitCode} (serve.log)`);
      try {
        const r = await fetch(`${url}/.well-known/t3/environment`);
        if (r.ok) { const j = await r.json(); if (!j.environmentId) throw new Error("no environmentId"); return `ready in ${Date.now() - t0} ms`; }
      } catch (e) { if (/environmentId/.test(e.message)) throw e; }
      if (Date.now() - t0 > 60_000) throw new Error("no answer in 60 s");
      await sleep(150);
    }
  });
  if (!started) throw new Error("the engine did not start");

  let token;
  await check("auth session issue --token-only gives a token", () => {
    token = execFileSync(T3, ["auth", "session", "issue", "--base-dir", home, "--token-only", "--label", "dummyPlane"], { env, windowsHide: true, encoding: "utf8" }).trim();
    if (!token || token.includes("\n")) throw new Error("no single-line token");
  });
  let c;
  await check(`websocket ticket and /ws?orchestrationProtocol=${PROTOCOL}`, async () => { c = await connect(url, token); });
  if (!c) throw new Error("no connection");

  await check("server.getConfig", async () => { const cfg = await c.call("server.getConfig", {}); return `keys ${Object.keys(cfg ?? {}).slice(0, 8).join(",")}`; });
  await check("server.getSettings", async () => { const s = await c.call("server.getSettings", {}); if (!s || typeof s !== "object") throw new Error("no settings"); });

  const projectId = id();
  await check("projects.mutate project.create", () => c.call("projects.mutate", { type: "project.create", commandId: id(), projectId, title: "example-project", workspaceRoot: work }));

  await check("subscribeThread on a thread it lacks ends at once with ThreadNotFound (chatSession.isMissingThread)", async () => {
    const t0 = Date.now();
    const got = await Promise.race([
      c.call("orchestration.subscribeThread", { threadId: id(), acceptTextDeltas: true }, () => {}).then(() => "success", (e) => e.message),
      sleep(10_000).then(() => "nothing in 10 s"),
    ]);
    if (!/ThreadNotFound|No orchestration projection exists/.test(got)) throw new Error(got.slice(0, 300));
    return `${Date.now() - t0} ms`;
  });

  const threadId = id();
  const shell = [];
  c.call("orchestration.subscribeShell", {}, (m) => shell.push(m)).catch(() => {});
  await check("orchestration.launchThread with a first message (launchChat's payload)", () =>
    c.call("orchestration.launchThread", {
      commandId: id(),
      threadId,
      projectId,
      title: "example chat",
      modelSelection: { instanceId: "claudeAgent", model: "claude-haiku-4-5" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: { messageId: id(), text: "Say the mark.", attachments: [] },
    }),
  );
  await check("launchThread again: ThreadAlreadyExists (chatSession.isThereAlready)", async () => {
    const got = await c.call("orchestration.launchThread", { commandId: id(), threadId, projectId, title: "again", modelSelection: { instanceId: "claudeAgent", model: "claude-haiku-4-5" }, runtimeMode: "approval-required", interactionMode: "default", workspaceStrategy: { type: "root" }, initialMessage: { messageId: id(), text: "x", attachments: [] } }).then(() => "accepted", (e) => e.message);
    if (!/ThreadAlreadyExists/.test(got)) throw new Error(got.slice(0, 300));
  });

  const items = [];
  c.call("orchestration.subscribeThread", { threadId, acceptTextDeltas: true }, (m) => items.push(m)).catch(() => {});
  const replied = async (n) => {
    const t0 = Date.now();
    while (Date.now() - t0 < 120_000) {
      const p = await c.call("orchestration.getThreadProjection", { threadId }).catch(() => null);
      if (p && JSON.stringify(p).includes(`${MARK} ${n}`)) return `in ${Date.now() - t0} ms`;
      await sleep(500);
    }
    throw new Error(`no reply ${n} in 120 s (model calls: ${modelCalls}, stream items: ${items.length})`);
  };
  await check("a turn runs on the stand-in model and its reply is in getThreadProjection", () => replied(1));
  await check("the thread's stream carries items", () => { if (!items.length) throw new Error("none"); return `${items.length} items`; });
  await check("getThreadProjection fields providerThreads (a session's id, src/engine/imports)", async () => {
    const p = await c.call("orchestration.getThreadProjection", { threadId, fields: ["providerThreads"] });
    if (!JSON.stringify(p).includes("nativeId")) throw new Error(JSON.stringify(p).slice(0, 300));
  });
  await check("message.dispatch queue_after_active runs a second turn", async () => {
    await c.call("orchestration.dispatchCommand", { type: "message.dispatch", createdBy: "user", creationSource: "web", commandId: id(), threadId, messageId: id(), text: "Again.", attachments: [], dispatchMode: { type: "queue_after_active" } });
    return replied(2);
  });
  await check("thread.runtime-mode.set auto-accept-edits", () => c.call("orchestration.dispatchCommand", { type: "thread.runtime-mode.set", commandId: id(), threadId, runtimeMode: "auto-accept-edits" }));
  await check("thread.archive, then the thread is in getArchivedShellSnapshot", async () => {
    await c.call("orchestration.dispatchCommand", { type: "thread.archive", commandId: id(), threadId });
    const t0 = Date.now();
    while (Date.now() - t0 < 10_000) {
      const snap = await c.call("orchestration.getArchivedShellSnapshot", {});
      if (JSON.stringify(snap).includes(threadId)) return;
      await sleep(300);
    }
    throw new Error("not archived after 10 s");
  });
  await check("subscribeShell sent the thread", () => { if (!JSON.stringify(shell).includes(threadId)) throw new Error(`${shell.length} items, none with the thread`); });
  await check("a read-only pairing code gives a session that reads and cannot dispatch (T3 links)", async () => {
    const code = JSON.parse(execFileSync(T3, ["auth", "pairing", "create", "--base-dir", home, "--scope", "orchestration:read", "--ttl", "10m", "--label", "contract", "--json"], { env, windowsHide: true, encoding: "utf8" }));
    const form = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:token-exchange", subject_token: code.credential ?? code.token, subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap", requested_token_type: "urn:ietf:params:oauth:token-type:access_token", scope: "orchestration:read", client_label: "contract", client_device_type: "desktop" });
    const r = await fetch(`${url}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form });
    if (!r.ok) throw new Error(`token exchange ${r.status}`);
    const reader = await connect(url, (await r.json()).access_token);
    await reader.call("orchestration.getThreadProjection", { threadId });
    const write = await reader.call("orchestration.dispatchCommand", { type: "thread.metadata.update", commandId: id(), threadId, title: "x" }).then(() => "allowed", () => "refused");
    reader.close();
    if (write !== "refused") throw new Error("a read-only session could dispatch");
  });
  c.close();
} catch (e) {
  checks.push({ name: "contract run", ok: false, detail: String(e?.message ?? e), ms: 0 });
} finally {
  clearTimeout(limit);
  stopEngine();
  api.close();
}
const failed = checks.filter((x) => !x.ok).length;
fs.writeFileSync(path.join(OUT, "contract.json"), `${JSON.stringify({ version: VERSION, modelCalls, checks }, null, 2)}\n`);
console.log(`contract: ${checks.length - failed} of ${checks.length} passed`);
process.exitCode = failed ? 1 : 0;
