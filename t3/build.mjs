#!/usr/bin/env node
// Builds the Chat view's client: the chat engine's own web client at the pinned tag, with our overrides, into src-tauri/chat-client.
//
//   node t3/build.mjs [--repo <t3code clone>] [--pnpm <pnpm binary>] [--out <folder>] [--plain] [--optional]
//
// 1. vendor/t3code is synced (t3/sync.mjs: the pinned commit by its full hash, cached in t3/.cache) unless it already
//    matches t3/manifest.json;
// 2. Upstream's own dependencies are installed with upstream's own pnpm (its packageManager version, its binary pinned by sha256
//    in t3/lock.json: --pnpm, T3_PNPM, or one npm or Bun installs once into t3/.cache/pnpm-<version>) and its lockfile,
//    frozen, offline where its store has them, for the web app alone;
// 3. t3/vite.config.ts is laid beside upstream's config and `vp build` runs with it, then the brand scan.
// --plain builds with no override (the check that our build of the source equals upstream's own).
// Every app build runs it (tauri.conf.json, beforeBuildCommand): on a PC it fails loudly, as an app without the client
// quietly shows its old Chat view.
// --optional (the release build, any run in CI): a build that fails (no network on a first build, say) leaves no client and exits 0;
// the app then starts on the present Chat view. The output folder is always there, for the bundle's resources.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { writeStamp } from "./stamp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const vendor = path.join(root, "vendor", "t3code");
const web = path.join(vendor, "apps", "web");
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const out = path.resolve(flag("--out") ?? path.join(root, "src-tauri", "chat-client"));
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: "inherit", ...opts });
const win = process.platform === "win32";

try {
  build();
} catch (error) {
  if (!args.includes("--optional") && !process.env.CI) throw error;
  // No client: the app finds no index.html and keeps the present Chat view (src-tauri/src/chat_client bundle_dir).
  fs.rmSync(path.join(out, "index.html"), { force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "NO-CLIENT.txt"), "Built without the Chat view's client: the app shows its present Chat view.\n");
  console.warn(`chat client not built (${error instanceof Error ? error.message.split("\n")[0] : error}): the app keeps its present Chat view`);
}

/**
 * Upstream's pnpm, of the version its package.json names, and no other binary: its native program, checked by its sha256
 * against t3/lock.json "pnpm" for this platform (`--pnpm`, `T3_PNPM`, or one npm, else Bun, installs once into
 * t3/.cache/pnpm-<version>). A binary that does not hash so is never run.
 */
function pnpmOf(want) {
  const pin = JSON.parse(fs.readFileSync(path.join(here, "lock.json"), "utf8")).pnpm;
  if (pin?.version !== want) throw new Error(`t3/lock.json pins pnpm ${pin?.version}; upstream's package.json names ${want}`);
  const platform = `${process.platform}-${process.arch}`;
  const expected = pin.sha256?.[platform];
  if (!expected) throw new Error(`t3/lock.json pins no pnpm for ${platform}`);
  const pinned = (file) => fs.existsSync(file) && createHash("sha256").update(fs.readFileSync(file)).digest("hex") === expected;
  const named = flag("--pnpm") ?? process.env.T3_PNPM;
  if (named) {
    if (!pinned(named)) throw new Error(`${named} is not the pinned pnpm ${want} for ${platform} (sha256)`);
    return named;
  }
  const prefix = path.join(here, ".cache", `pnpm-${want}`);
  const exe = path.join(prefix, "node_modules", "@pnpm", `exe.${platform}`, win ? "pnpm.exe" : "pnpm");
  if (!pinned(exe)) {
    fs.mkdirSync(prefix, { recursive: true });
    try {
      run(win ? "npm.cmd" : "npm", ["install", "--prefix", prefix, "--no-save", "--no-audit", "--no-fund", "--ignore-scripts", `pnpm@${want}`], { shell: win });
    } catch {
      // No npm on this PC. Whoever fetches it, only the pinned binary is run (the check below).
      console.log("npm did not install pnpm: trying Bun");
      fs.writeFileSync(path.join(prefix, "package.json"), '{ "private": true }\n');
      run("bun", ["add", "--cwd", prefix, "--ignore-scripts", `pnpm@${want}`]);
    }
  }
  if (!pinned(exe)) throw new Error(`neither npm nor Bun gave the pinned pnpm ${want} for ${platform}`);
  if (!win) fs.chmodSync(exe, 0o755);
  return exe;
}

function build() {

const synced = (() => {
  try {
    run(process.execPath, [path.join(here, "sync.mjs"), "--check"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
})();
if (!synced) {
  const repo = flag("--repo");
  run(process.execPath, [path.join(here, "sync.mjs"), ...(repo ? ["--repo", repo] : [])]);
}

// Upstream's pnpm (packageManager in its package.json), never ours: its lockfile is pnpm 12's.
const want = JSON.parse(fs.readFileSync(path.join(vendor, "package.json"), "utf8")).packageManager.split("@")[1];
const pnpm = pnpmOf(want);
run(pnpm, ["install", "--frozen-lockfile", "--prefer-offline", "--filter", "@t3tools/web..."], { cwd: vendor });

// What draws agents' outputs in the page (src/outputPage), by the app's own Vite and dependencies: files of the bundle.
const outputs = path.join(here, ".cache", "outputs");
let told = { script: "", styles: [], files: [] };
if (!args.includes("--plain")) {
  run(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build", "--logLevel", "warn", "--config", path.join(here, "outputs.vite.config.ts")], { cwd: root, env: { ...process.env, DP_OUTPUTS_OUT: outputs } });
  told = JSON.parse(fs.readFileSync(path.join(outputs, "told.json"), "utf8"));
}

const config = path.join(web, "dummyplane.vite.config.ts");
fs.copyFileSync(path.join(here, "vite.config.ts"), config);
const ours = path.join(here, ".cache", "our-files.json");
fs.rmSync(ours, { force: true });
const env = { ...process.env, DP_ROOT: root, DP_CHAT_OUT: out, DP_OURS: ours, DP_OUTPUTS: JSON.stringify({ script: told.script, styles: told.styles }) };
if (args.includes("--plain")) env.DP_NO_OVERRIDES = "1";
const vp = path.join(vendor, "node_modules", ".bin", win ? "vp.cmd" : "vp");
run(vp, ["build", "--config", "dummyplane.vite.config.ts"], { cwd: web, env, shell: win });

if (told.script) fs.cpSync(path.join(outputs, "assets"), path.join(out, "assets"), { recursive: true });

// Upstream's brand never ships (TRADEMARK.md): the build fails on a trace of it.
if (!args.includes("--plain")) run(process.execPath, [path.join(here, "brand-check.mjs"), out]);

// What it was made of, so that an app is never built with an older one (src-tauri/build.rs).
if (!args.includes("--plain")) writeStamp(out, [...JSON.parse(fs.readFileSync(ours, "utf8")), ...told.files]);

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
fs.rmSync(path.join(out, "NO-CLIENT.txt"), { force: true });
console.log(`chat client: ${out} (${(size(out) / 1e6).toFixed(1)} MB)`);
}
