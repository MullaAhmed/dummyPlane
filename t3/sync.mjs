#!/usr/bin/env node
// Copies the chat page's upstream source, exactly as it stands at the pinned tag, into vendor/t3code.
//
//   node t3/sync.mjs [--repo <path to a t3code git clone>] [--check] [--update]
//
// What is copied (t3/lock.json "client"):
// - every workspace package the roots need (workspace:* dependencies, followed), whole;
// - every other workspace package's package.json only, so upstream's own lockfile still matches;
// - the listed root files and folders.
// Files are read from git's objects (never a checkout), so they are byte for byte upstream,
// and each one's blob hash is written to t3/manifest.json ("upstream"). The "overrides" and
// "patches" sections of the manifest are ours: they are kept, and any whose upstream file
// changed is listed for review.
//
// The source is the pinned commit, fetched by its full hash (t3/lock.json "commit"), never by its tag (a tag can move):
// into t3/.cache/t3code, once; a later sync that finds the commit there needs no network.
//
// It fails, writing nothing, when a file it would copy is not the one t3/manifest.json names (another blob, a file
// added or gone): the manifest is the pin. Only --update (a new pin, t3/update.mjs) writes a new manifest.
//
// --check copies nothing: it says whether vendor/t3code matches the manifest (exit 1 if not).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const vendor = path.join(root, "vendor", "t3code");
const lockPath = path.join(here, "lock.json");
const manifestPath = path.join(here, "manifest.json");

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const check = args.includes("--check");
const update = args.includes("--update");

const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));

/** Git's blob hash of a file's bytes, as `git hash-object` gives it. */
export function blobHash(bytes) {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function readManifest() {
  if (!fs.existsSync(manifestPath)) return { upstream: {}, overrides: {}, patches: {} };
  return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
}

if (check) {
  const manifest = readManifest();
  const bad = manifest.commit === lock.commit ? [] : [`t3/manifest.json is of ${manifest.commit}, t3/lock.json pins ${lock.commit}`];
  for (const [file, blob] of Object.entries(manifest.upstream)) {
    const p = path.join(vendor, file);
    if (!fs.existsSync(p)) bad.push(`missing ${file}`);
    else if (blobHash(fs.readFileSync(p)) !== blob) bad.push(`changed ${file}`);
  }
  if (bad.length) {
    console.error(`vendor/t3code differs from upstream ${lock.tag}:\n  ${bad.slice(0, 50).join("\n  ")}`);
    process.exit(1);
  }
  console.log(`vendor/t3code: ${Object.keys(manifest.upstream).length} files, all as upstream ${lock.tag}`);
  process.exit(0);
}

if (!/^[0-9a-f]{40}$/.test(lock.commit)) {
  console.error(`t3/lock.json: "commit" must be a full 40-character hash, not ${lock.commit}`);
  process.exit(1);
}

// The source: --repo, T3_REPO, or the pinned commit alone, cached in t3/.cache (not tracked).
let repo = flag("--repo") ?? process.env.T3_REPO;
const has = (dir) => {
  try {
    execFileSync("git", ["-C", dir, "cat-file", "-e", `${lock.commit}^{commit}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
if (!repo) {
  repo = path.join(here, ".cache", "t3code");
  if (!has(repo)) {
    if (!fs.existsSync(path.join(repo, ".git"))) {
      fs.mkdirSync(repo, { recursive: true });
      execFileSync("git", ["init", "-q", repo], { stdio: "inherit" });
    }
    // By its full hash: the commit itself, whatever its tag says now.
    execFileSync("git", ["-C", repo, "fetch", "--depth", "1", "--no-tags", lock.repository, lock.commit], { stdio: "inherit" });
  }
}
if (!has(repo)) {
  console.error(`${repo} does not hold commit ${lock.commit} (t3/lock.json)`);
  process.exit(1);
}
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { maxBuffer: 1 << 30 });
const commit = lock.commit;

// Every path of the tree at the commit.
const tree = new Map();
for (const entry of git("ls-tree", "-r", "-z", "--full-tree", commit).toString().split("\0")) {
  if (!entry) continue;
  const tab = entry.indexOf("\t");
  const [mode, type, blob] = entry.slice(0, tab).split(" ");
  tree.set(entry.slice(tab + 1), { mode, type, blob });
}

/** Reads many blobs at once through one `git cat-file --batch`. */
function readBlobs(blobs) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-C", repo, "cat-file", "--batch"], { stdio: ["pipe", "pipe", "inherit"] });
    const chunks = [];
    child.stdout.on("data", (c) => chunks.push(c));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`git cat-file exited ${code}`));
      const all = Buffer.concat(chunks);
      const out = new Map();
      let at = 0;
      while (at < all.length) {
        const nl = all.indexOf(10, at);
        const [sha, , size] = all.subarray(at, nl).toString().split(" ");
        const start = nl + 1;
        out.set(sha, all.subarray(start, start + Number(size)));
        at = start + Number(size) + 1;
      }
      resolve(out);
    });
    child.stdin.end(blobs.map((b) => `${b}\n`).join(""));
  });
}

// Workspace packages, by name.
const globToRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+")}/package\\.json$`);
const globRes = lock.client.workspaceGlobs.map(globToRe);
const manifestBlobs = [...tree].filter(([p]) => globRes.some((re) => re.test(p)));
const manifestBytes = await readBlobs(manifestBlobs.map(([, e]) => e.blob));
const packages = new Map();
for (const [p, e] of manifestBlobs) {
  const json = JSON.parse(manifestBytes.get(e.blob).toString("utf8"));
  packages.set(json.name, { dir: path.posix.dirname(p), json });
}
const byDir = new Map([...packages.values()].map((p) => [p.dir, p]));

// The packages the roots need: workspace:* runtime and peer dependencies, followed; a root's
// dev dependencies too.
const whole = new Set();
const visit = (dir, withDev) => {
  if (whole.has(dir)) return;
  whole.add(dir);
  const { json } = byDir.get(dir);
  const deps = { ...json.dependencies, ...json.peerDependencies, ...(withDev ? json.devDependencies : {}) };
  for (const [name, spec] of Object.entries(deps)) {
    if (String(spec).startsWith("workspace:") && packages.has(name)) visit(packages.get(name).dir, false);
  }
};
for (const r of lock.client.roots) visit(r, true);

// The notice files upstream's licence manifest reads, wherever they stand (some beside apps the client does not need).
const licenceConfig = tree.get("third-party-licenses.config.json");
const notices = new Set();
if (licenceConfig) {
  const config = (await readBlobs([licenceConfig.blob])).get(licenceConfig.blob).toString("utf8");
  for (const m of config.matchAll(/"noticeFile"\s*:\s*"([^"]+)"/g)) notices.add(m[1]);
}

const wanted = new Map();
const under = (p, dir) => p === dir || p.startsWith(`${dir}/`);
for (const [p, e] of tree) {
  const take =
    [...whole].some((d) => under(p, d)) ||
    manifestBlobs.some(([m]) => m === p) ||
    notices.has(p) ||
    lock.client.files.some((f) => (f.endsWith("/") ? p.startsWith(f) : p === f));
  if (!take) continue;
  if (e.type !== "blob" || e.mode === "120000" || e.mode === "160000") {
    console.warn(`skipped (${e.mode === "120000" ? "symlink" : e.type}): ${p}`);
    continue;
  }
  wanted.set(p, e);
}

const bytes = await readBlobs([...new Set([...wanted.values()].map((e) => e.blob))]);
for (const [p, e] of wanted) {
  if (blobHash(bytes.get(e.blob)) !== e.blob) {
    console.error(`${p}: its bytes do not hash to blob ${e.blob}`);
    process.exit(1);
  }
}

// The manifest is the pin: a file that is not the one it names stops the sync before anything is written.
if (!update) {
  const pinned = readManifest().upstream ?? {};
  const differs = [
    ...[...wanted].filter(([p, e]) => pinned[p] !== e.blob).map(([p, e]) => (pinned[p] ? `changed ${p} (${e.blob.slice(0, 8)}, manifest ${pinned[p].slice(0, 8)})` : `added ${p}`)),
    ...Object.keys(pinned).filter((p) => !wanted.has(p)).map((p) => `gone ${p}`),
  ];
  if (differs.length) {
    console.error(`commit ${commit} differs from t3/manifest.json (run with --update for a new pin):\n  ${differs.slice(0, 50).join("\n  ")}`);
    process.exit(1);
  }
}

// Replace the files of the last sync with exactly that set. What the build made beside them (node_modules,
// dist) stays: a sync never deletes what it did not write.
for (const file of Object.keys(readManifest().upstream ?? {})) {
  if (!wanted.has(file)) fs.rmSync(path.join(vendor, file), { force: true });
}
for (const [p, e] of wanted) {
  const dest = path.join(vendor, p);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, bytes.get(e.blob));
  if (e.mode === "100755") fs.chmodSync(dest, 0o755);
}

// Its own repository's root, empty: tools that walk up to a git root and read its ignores (Tailwind's source scan)
// stop here and read upstream's own .gitignore, not ours, which ignores this whole folder (and makes the scan take node_modules).
if (!fs.existsSync(path.join(vendor, ".git"))) execFileSync("git", ["init", "-q"], { cwd: vendor });

const previous = readManifest();
const upstream = Object.fromEntries([...wanted].map(([p, e]) => [p, e.blob]).sort(([a], [b]) => a.localeCompare(b)));
const review = [];
for (const [kind, entries] of [
  ["override", previous.overrides ?? {}],
  ["patch", previous.patches ?? {}],
]) {
  for (const [file, rec] of Object.entries(entries)) {
    const now = tree.get(rec.upstream ?? file)?.blob ?? null;
    if (now !== rec.upstreamBlob) review.push(`${kind} ${file}: upstream ${rec.upstreamBlob?.slice(0, 8)} -> ${now?.slice(0, 8) ?? "gone"}`);
  }
}
const manifest = {
  comment:
    "Written by t3/sync.mjs. upstream: every vendored file and its git blob hash at the tag. overrides and patches: ours, each with the upstream blob it was written against.",
  tag: lock.tag,
  commit,
  wholePackages: [...whole].sort(),
  upstream,
  overrides: previous.overrides ?? {},
  patches: previous.patches ?? {},
};
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

// The engine's RPC methods and client commands at this tag, for the proxy's gate (t3/gate.json classes each one;
// src/engine/clientGate.tags.test.ts fails on one it does not).
const text = (p) => bytes.get(wanted.get(p).blob).toString("utf8");
const objectValues = (source, name) => {
  const start = source.indexOf(`export const ${name} = {`);
  if (start === -1) throw new Error(`no ${name} in contracts`);
  const body = source.slice(start, source.indexOf("\n}", start));
  return [...body.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]);
};
const v2 = text("packages/contracts/src/orchestrationV2.ts");
const unionStart = v2.indexOf("export const OrchestrationV2Command = Schema.Union([");
const union = v2.slice(unionStart, v2.indexOf("\n]);", unionStart));
const tags = {
  comment: "Written by t3/sync.mjs from packages/contracts at the tag: every WebSocket RPC method and every command orchestration.dispatchCommand takes.",
  tag: lock.tag,
  rpc: [...objectValues(text("packages/contracts/src/rpc.ts"), "WS_METHODS"), ...objectValues(v2, "ORCHESTRATION_V2_WS_METHODS")].sort(),
  commands: [...union.matchAll(/^ {4}type: Schema\.Literal\("([^"]+)"\)/gm)].map((m) => m[1]).sort(),
};
fs.writeFileSync(path.join(here, "rpc-tags.json"), `${JSON.stringify(tags, null, 2)}\n`);

console.log(`vendor/t3code: ${wanted.size} files from ${lock.tag} (${[...whole].length} whole packages)`);
console.log(`t3/rpc-tags.json: ${tags.rpc.length} methods, ${tags.commands.length} commands`);
if (review.length) {
  console.log(`To review, their upstream file changed:\n  ${review.join("\n  ")}`);
  process.exitCode = 2;
}
