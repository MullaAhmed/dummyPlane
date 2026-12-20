// The gallery's pictures: one per component and theme, into .storybook/thumbs (git-ignored).
//   pnpm storybook:thumbs [--from=http://127.0.0.1:6006] [--workers=6] [--only=regexp]
// Takes them from a running Storybook (--from), else from the last build (storybook-static). Needs Chrome
// (CHROME_PATH, or where Windows installs it). A build has them once they are taken from it too.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]));
const OUT = here("../thumbs");
const THEMES = ["expressive", "calm"];
const CARD = { width: 480, height: 320 };
/** A picture no taller than this share of its width: of a taller component, a menu or a panel, its top is shown. */
const TALLEST = 0.62;
/** And no wider than this many times its height, from this width on: of a bar across the window, its start is shown. */
const WIDEST = 6;
const BAR = 560;
/** States that say little of a component: its picture is of another story when it has one. */
const QUIET = /empty|loading|reading|error|failed|broken|missing|disabled|closed|hidden|none|nothing|playground/i;

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".jpg": "image/jpeg" };
let server;
let from = typeof opt.from === "string" ? opt.from.replace(/\/$/, "") : null;
if (!from) {
  const root = here("../../storybook-static");
  if (!existsSync(join(root, "index.json"))) throw new Error("No build in storybook-static: run pnpm build-storybook first, or pass --from=<a running Storybook>");
  server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const body = await readFile(join(root, path === "/" ? "index.html" : path)).catch(() => null);
    res.writeHead(body ? 200 : 404, { "content-type": types[extname(path)] ?? "application/octet-stream" });
    res.end(body ?? undefined);
  });
  await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
  from = `http://127.0.0.1:${server.address().port}`;
}

const { entries } = await (await fetch(`${from}/index.json`)).json();
const components = new Map();
for (const entry of Object.values(entries)) {
  if (entry.type !== "story" || !entry.title.includes("/")) continue;
  if (opt.only && !new RegExp(opt.only, "i").test(entry.title)) continue;
  components.set(entry.title, [...(components.get(entry.title) ?? []), entry]);
}
// The stories worth a picture first; the next is tried when one draws nothing.
const jobs = THEMES.flatMap((theme) => [...components].map(([title, stories]) => ({ theme, title, stories: [...stories.filter((s) => !QUIET.test(s.name)), ...stories.filter((s) => QUIET.test(s.name))].slice(0, 4) })));

const chromePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((p) => p && existsSync(p));
if (!chromePath) throw new Error("No Chrome found: set CHROME_PATH");
const profile = mkdtempSync(join(opt.tmp ?? tmpdir(), "dummyplane-thumbs-"));
const chrome = spawn(chromePath, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let address;
for (let i = 0; i < 100 && !address; i++) {
  await sleep(150);
  const file = join(profile, "DevToolsActivePort");
  if (existsSync(file)) address = readFileSync(file, "utf8").trim().split("\n");
}
const ws = new WebSocket(`ws://127.0.0.1:${address[0]}${address[1]}`);
await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
let next = 0;
const waiting = new Map();
/** The requests each page still waits for. */
const loading = new Map();
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  const asked = loading.get(message.sessionId);
  if (message.method === "Network.requestWillBeSent") asked?.add(message.params.requestId);
  if (message.method === "Network.loadingFinished" || message.method === "Network.loadingFailed") asked?.delete(message.params.requestId);
  const call = waiting.get(message.id);
  if (!call) return;
  waiting.delete(message.id);
  message.error ? call.no(new Error(message.error.message)) : call.ok(message.result);
};
const send = (method, params = {}, sessionId, patience = 20000) => new Promise((ok, no) => {
  const id = ++next;
  const timer = setTimeout(() => (waiting.delete(id), no(new Error(`${method} timed out`))), patience);
  waiting.set(id, { ok: (v) => (clearTimeout(timer), ok(v)), no: (e) => (clearTimeout(timer), no(e)) });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});

/** What the story draws, on screen: the box around all that paints, without the ground it stands on; of a dialog
 *  or a toast, that alone, without the page it stands over. */
const BOX = `(() => {
  const root = document.querySelector("#storybook-root");
  if (!root || document.body.classList.contains("sb-show-errordisplay")) return null;
  const ground = root.querySelector(":scope > .dp-ambient");
  const own = (el) => el === ground || el.parentElement === ground || el.closest("[data-sonner-toaster]:empty, #storybook-docs, .sb-wrapper, .sb-preparing-story, .sb-preparing-docs");
  const over = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].find((el) => el.checkVisibility() && getComputedStyle(el).position === "fixed") ?? document.querySelector("[data-sonner-toast]");
  let box = null;
  const add = (r) => {
    const x = Math.max(0, r.left), y = Math.max(0, r.top), right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
    if (right - x < 2 || bottom - y < 2) return;
    box = box ? { x: Math.min(box.x, x), y: Math.min(box.y, y), right: Math.max(box.right, right), bottom: Math.max(box.bottom, bottom) } : { x, y, right, bottom };
  };
  if (over) add(over.getBoundingClientRect());
  else for (const el of document.body.querySelectorAll("*")) {
    if (own(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|LINK)$/.test(el.tagName)) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const css = getComputedStyle(el);
    const paints = /^(svg|img|canvas|input|textarea|video|iframe)$/i.test(el.tagName) || css.backgroundImage !== "none" || !/^(rgba\\(0, 0, 0, 0\\)|transparent)$/.test(css.backgroundColor) || parseFloat(css.borderTopWidth) > 0 && css.borderTopStyle !== "none";
    if (paints) add(el.getBoundingClientRect());
    // Words take the room they fill, not their line's.
    for (const text of el.childNodes) {
      if (text.nodeType !== 3 || !text.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const words = range.getBoundingClientRect(), line = el.getBoundingClientRect();
      add({ left: Math.max(words.left, line.left), top: words.top, right: Math.min(words.right, line.right), bottom: words.bottom });
    }
  }
  return box && { x: box.x, y: box.y, width: box.right - box.x, height: box.bottom - box.y };
})()`;

/** Whether the story and the stories framed in it are drawn, and nothing of them moved for a while. */
const SETTLED = `(() => {
  const drawn = (w) => ["completed", "finished", "errored", "aborted"].includes(w.__STORYBOOK_PREVIEW__?.currentRender?.phase);
  if (![window, ...[...document.querySelectorAll('iframe[src*="iframe.html"]')].map((f) => f.contentWindow)].every(drawn)) return false;
  if (!window.__moved) {
    window.__moved = performance.now();
    new MutationObserver(() => (window.__moved = performance.now())).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  return performance.now() - window.__moved > 350;
})()`;

const taken = Object.fromEntries(THEMES.map((theme) => [theme, {}]));
if (opt.only && existsSync(join(OUT, "thumbs.json"))) Object.assign(taken, JSON.parse(readFileSync(join(OUT, "thumbs.json"), "utf8")));
for (const theme of THEMES) mkdirSync(join(OUT, theme), { recursive: true });
const without = [];

/** A dev server compiles the app on its first page: one page loads it whole before the workers ask for theirs. */
async function warmUp() {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.navigate", { url: `${from}/iframe.html?id=${jobs[0].stories[0].id}&viewMode=story` }, sessionId, 180000);
  for (let i = 0; i < 900; i++) {
    const { result } = await send("Runtime.evaluate", { expression: `!!window.__STORYBOOK_PREVIEW__?.currentRender` }, sessionId, 180000);
    if (result.value) break;
    await sleep(200);
  }
  await send("Target.closeTarget", { targetId });
}

async function worker() {
  const { targetId } = await send("Target.createTarget", { url: "about:blank", newWindow: true });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value;
  await send("Page.enable", {}, sessionId);
  await send("Network.enable", {}, sessionId);
  loading.set(sessionId, new Set());
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, sessionId);
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    let done = false;
    for (const story of job.stories) {
      try {
        loading.get(sessionId).clear();
        await send("Page.navigate", { url: `${from}/iframe.html?id=${story.id}&viewMode=story&globals=palette:${job.theme};ground:plain` }, sessionId);
        for (let i = 0; i < 130; i++) {
          await sleep(60);
          // What a story loads late (the outputs' kit, an image) counts; one that never rests is taken as it is.
          if (loading.get(sessionId).size === 0 && (await evaluate(SETTLED).catch(() => false))) break;
        }
        await evaluate("document.fonts.ready.then(() => true)");
        let box = await evaluate(BOX);
        // Nothing but a ground of its own (the canvas's dots): a piece of it.
        if (!box && story === job.stories.at(-1)) box = { x: 12, y: 12, width: 456, height: 280 };
        if (!box) continue;
        const pad = 12;
        const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
        const full = Math.min(1280, box.x + box.width + pad) - x, whole = Math.min(800, box.y + box.height + pad) - y;
        const width = Math.min(full, Math.max(BAR, whole * WIDEST));
        const height = Math.min(whole, Math.max(140, Math.round(width * TALLEST)));
        // Twice a card's pixels at most; a small component keeps its own size.
        const shown = Math.min(1, CARD.width / width, CARD.height / height);
        const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 82, clip: { x, y, width, height, scale: shown * 2 } }, sessionId);
        const file = `${job.theme}/${story.id}.webp`;
        writeFileSync(join(OUT, file), Buffer.from(data, "base64"));
        taken[job.theme][job.title] = { id: story.id, file, width: Math.round(width * shown), height: Math.round(height * shown), cut: height < whole };
        done = true;
        break;
      } catch (error) {
        console.warn(`${story.id} (${job.theme}): ${error.message}`);
      }
    }
    if (!done) without.push(`${job.title} (${job.theme})`);
  }
}

const started = Date.now();
const count = jobs.length;
try {
  await warmUp();
  await Promise.all(Array.from({ length: Number(opt.workers ?? 6) }, worker));
  writeFileSync(join(OUT, "thumbs.json"), JSON.stringify(taken));
  if (server) cpSync(OUT, here("../../storybook-static/thumbs"), { recursive: true });
  console.log(`${count - without.length} of ${count} pictures in ${Math.round((Date.now() - started) / 1000)} s, in ${OUT}`);
  if (without.length) console.log(`Nothing drawn: ${without.join(", ")}`);
} finally {
  await send("Browser.close").catch(() => {});
  ws.close();
  server?.close();
  await sleep(800);
  chrome.kill();
}
