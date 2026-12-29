#!/usr/bin/env node
// Fails when the built Chat view client shows upstream's brand (TRADEMARK.md): its name, a link to its sites or its
// repository (t3/links.mjs), its wordmark's drawing or one of its icons, anywhere in the bundle but the licence manifest (whose copyright lines stay as written).
//   node t3/brand-check.mjs [<built client folder>]   (default src-tauri/chat-client)
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { t3LinksIn } from "./links.mjs";
import { t3WordsIn } from "./words.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const vendor = path.join(root, "vendor", "t3code");
const bundle = path.resolve(process.argv[2] ?? path.join(root, "src-tauri", "chat-client"));

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Words that must not be shown. */
const WORDS = [/T3 Code/, /T3 Connect/, /T3 Tools/];
/** The licence manifest: the MIT notices of upstream and of every package keep their copyright lines. */
const NOTICES = new Set(["third-party-licenses.json"]);

// The wordmark's drawing: the start of each path of T3Wordmark.tsx, as upstream has it.
// Read from vendor/t3code when it is there (t3/sync.mjs); the words are checked either way.
const wordmarkFile = path.join(vendor, "apps/web/src/components/T3Wordmark.tsx");
const wordmark = fs.existsSync(wordmarkFile) ? fs.readFileSync(wordmarkFile, "utf8") : "";
const drawings = [...wordmark.matchAll(/\bd="([^"]{24,})/g)].map((m) => m[1].slice(0, 24));
// Its icons: every image of its public folder and of its brand assets the client has.
const iconDirs = [path.join(vendor, "apps/web/public"), path.join(vendor, "assets")].filter((d) => fs.existsSync(d));
const icons = new Map(iconDirs.flatMap(walk).filter((f) => /\.(png|ico|svg|webp)$/.test(f)).map((f) => [sha(fs.readFileSync(f)), path.relative(vendor, f)]));

const hits = [];
for (const file of walk(bundle)) {
  const rel = path.relative(bundle, file).replace(/\\/g, "/");
  const bytes = fs.readFileSync(file);
  const icon = icons.get(sha(bytes));
  if (icon) hits.push(`${rel}: T3's icon ${icon}`);
  if (NOTICES.has(path.basename(rel)) || !/\.(m?js|css|html|json|webmanifest|svg|txt)$/.test(rel)) continue;
  const text = bytes.toString("utf8");
  for (const word of WORDS) {
    const m = word.exec(text);
    if (m) hits.push(`${rel}: "${text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, " ")}"`);
  }
  for (const { index } of t3WordsIn(text).slice(0, 5)) hits.push(`${rel}: "T3" in "${text.slice(Math.max(0, index - 40), index + 40).replace(/\s+/g, " ")}"`);
  for (const { index } of t3LinksIn(text)) hits.push(`${rel}: a T3 link "${text.slice(Math.max(0, index - 40), index + 60).replace(/\s+/g, " ")}"`);
  for (const d of drawings) if (text.includes(d)) hits.push(`${rel}: T3's wordmark`);
}
if (hits.length) {
  console.error(`The client shows T3's brand in ${hits.length} place(s):\n  ${hits.slice(0, 60).join("\n  ")}`);
  process.exit(1);
}
console.log(`brand check: ${bundle} shows no T3 brand`);
