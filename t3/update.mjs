#!/usr/bin/env node
// Moves dummyPlane's engine and Chat view client to another upstream release, on a branch of its own.
//
//   node t3/update.mjs [<version>] [options]
//
// <version>   a release, as 0.1.17 or v0.1.17. Without one: the newest stable release. A nightly only when named.
// --base <ref>          the branch to start from (default HEAD)
// --branch <name>       the new branch (default t3/update-<version>)
// --worktree <dir>      where the new worktree goes (default <project>/.dummyplane/worktrees/t3-update-<version>)
// --repo <dir>          a git clone of upstream to fetch the tags into (default t3/.cache/t3code)
// --cache <dir>         downloads and clones (default t3/.cache, not tracked)
// --pnpm <binary>       upstream's pnpm for the client's build (else T3_PNPM, else fetched from npm's registry)
// --skip <a,b>          checks to leave out: install, tsc, vitest, rust, contract, build
// --cold                no copy of this checkout's compiled Rust dependencies into the new worktree
// --upstream <url|dir>  an upstream repository other than the pin's (a made-up one, for a test)
// --releases <file>     the releases as JSON in GitHub's shape, instead of GitHub's API
// --assets <dir>        the release's archives and SHA256SUMS from a folder, instead of downloads
// --allow-same          let the target be the pinned version (a test of the flow)
//
// Steps: 1. the release, its commit and its archives, checked; 2. a new branch t3/update-<version> in a new worktree
// (nothing is written before this, but caches); the pin of engine and client together; 3. the sync of the vendored
// files, patches re-applied with a 3-way merge, overrides whose upstream file changed; 4. the protocol's changes from
// Upstream's contracts package, new message tags listed with a suggested class (never classed here); 5. the checks;
// 6. t3/UPDATE-REPORT.md on the branch. Nothing is merged or pushed. Exit 0: ready; 3: needs you; 1: failed.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { patchJsonText } from "./update/json.mjs";
import { blobAt, patchFiles, reapplyEdits, reapplyPatch, reviewOverrides } from "./update/merge.mjs";
import { diffProtocol, readProtocol, suggestClass } from "./update/protocol.mjs";
import {
  archiveNameAt,
  chooseRelease,
  download,
  fetchPnpm,
  githubApi,
  listReleases,
  parseSums,
  releasesBetween,
  sha256File,
  slugOf,
  TAR,
  unpackedSize,
} from "./update/release.mjs";
import { entriesToReview, splitNotes, writeReport } from "./update/report.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const argv = process.argv.slice(2);
const VALUED = new Set(["--branch", "--base", "--worktree", "--repo", "--cache", "--pnpm", "--skip", "--upstream", "--releases", "--assets"]);
const flags = {};
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (VALUED.has(argv[i])) flags[argv[i]] = argv[++i];
  else if (argv[i].startsWith("--")) flags[argv[i]] = true;
  else positional.push(argv[i]);
}
const skip = new Set(String(flags["--skip"] ?? "").split(",").filter(Boolean));
const cache = path.resolve(flags["--cache"] ?? path.join(root, "t3", ".cache"));
const began = Date.now();
const timings = [];
const log = (...a) => console.log(...a);
let logFile = null;
const note = (line) => {
  log(line);
  if (logFile) fs.appendFileSync(logFile, `${line}\n`);
};
async function timed(name, fn) {
  const t0 = Date.now();
  try {
    return await fn();
  } finally {
    timings.push({ name, ms: Date.now() - t0 });
  }
}
function fail(message) {
  console.error(`t3 update: ${message}`);
  process.exit(1);
}
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const tryGit = (cwd, ...a) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });

/** Runs a check to a log file: { ok, ms, code, tail }. */
function runCheck(name, cmd, args, { cwd, env, logPath, timeoutMs = 3_600_000, shell = false }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const out = fs.openSync(logPath, "w");
    const child = spawn(cmd, args, { cwd, env: env ?? process.env, stdio: ["ignore", out, out], shell, windowsHide: true });
    const timer = setTimeout(() => {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
      else child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      fs.closeSync(out);
      const text = fs.readFileSync(logPath, "utf8");
      resolve({ name, ok: code === 0, code, ms: Date.now() - t0, text, tail: text.split(/\r?\n/).slice(-40).join("\n") });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ name, ok: false, code: -1, ms: Date.now() - t0, text: String(e), tail: String(e) });
    });
  });
}

/** The files of a package's contracts at a commit: path under packages/contracts/src -> text, tests left out. */
function contractsAt(repo, commit) {
  const prefix = "packages/contracts/src/";
  const names = git(repo, "ls-tree", "-r", "--name-only", commit, prefix).split("\n").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  return new Map(names.map((f) => [f.slice(prefix.length), git(repo, "show", `${commit}:${f}`)]));
}

/** The database's newest migration at a commit (apps/server's migration list), or null. */
function migrationAt(repo, commit) {
  const r = tryGit(repo, "show", `${commit}:apps/server/src/persistence/Migrations.ts`);
  if (r.status !== 0) return null;
  const ids = [...r.stdout.matchAll(/^\s*\[\s*(\d+)\s*,/gm)].map((m) => Number(m[1]));
  return ids.length ? Math.max(...ids) : null;
}

/** Bytes of the given paths at a commit, from git's tree (no checkout). */
function treeBytes(repo, commit, paths) {
  const want = new Set(paths);
  let total = 0;
  for (const line of git(repo, "ls-tree", "-r", "-l", commit).split("\n")) {
    const m = /^\d+ blob [0-9a-f]+\s+(\d+)\t(.+)$/.exec(line);
    if (m && want.has(m[2])) total += Number(m[1]);
  }
  return total;
}

const folderBytes = (dir) => {
  if (!fs.existsSync(dir)) return null;
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? folderBytes(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size;
  return n;
};

/** Every string literal of our own code (TypeScript and Rust), to know which tags dummyPlane names. */
function literalsOfOurCode(dir) {
  const found = new Set();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (["node_modules", "target", "vendor", ".cache", "chat-client", "t3-overrides"].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|rs|mjs)$/.test(e.name) && !/\.test\.|_tests?\.rs$/.test(e.name)) {
        for (const m of fs.readFileSync(p, "utf8").matchAll(/"([a-zA-Z][\w.-]*\.[\w.-]+)"/g)) found.add(m[1]);
      }
    }
  };
  for (const d of ["src", "src-tauri/src"]) if (fs.existsSync(path.join(dir, d))) walk(path.join(dir, d));
  return found;
}

// ---------------------------------------------------------------------------------------------------------------
// 1. The release, before anything is written.
const base = flags["--base"] ?? "HEAD";
const show = (file) => JSON.parse(git(root, "show", `${base}:${file}`));
const lock = show("t3/lock.json");
const engineJson = show("src-tauri/engine.json");
const gate = show("t3/gate.json");
const baseCommit = git(root, "rev-parse", "--short=12", base);
const slug = slugOf(lock.repository);
const upstream = flags["--upstream"] ?? lock.repository;

const releases = await timed("Releases", () => listReleases(slug, flags["--releases"]));
let choice;
try {
  choice = chooseRelease(releases, positional[0], lock.version);
} catch (e) {
  fail(e.message);
}
const V = choice.version;
const TAG = choice.tag;
if (!choice.newer && !(choice.same && flags["--allow-same"])) fail(`${TAG} is not newer than the pin ${lock.tag}: nothing to do`);
log(
  `upstream ${lock.version} -> ${V}${choice.nightly ? " (a NIGHTLY: you named it)" : positional[0] ? " (stable)" : " (the newest stable release)"}, published ${String(choice.release.published_at ?? "?").slice(0, 10)}.`,
);
const projectRoot = path.dirname(path.resolve(root, git(root, "rev-parse", "--git-common-dir")));
const branch = flags["--branch"] ?? `t3/update-${V}`;
const worktree = path.resolve(flags["--worktree"] ?? `${projectRoot}/.dummyplane/worktrees/${branch.replace(/^t3\//, "t3-").replace(/\//g, "-")}`);
if (tryGit(root, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).status === 0) fail(`branch ${branch} exists already: nothing was done`);
if (fs.existsSync(worktree)) fail(`${worktree} exists already: nothing was done`);
if (!lock.engine.from.includes(`/${lock.tag}/`)) fail(`t3/lock.json engine.from does not name ${lock.tag}: nothing was done`);
log(`Branch ${branch} in ${worktree}, from ${base} (${baseCommit}).`);

// The source: both tags, shallow, in the clone (sync.mjs reads the files from its objects).
const repo = path.resolve(flags["--repo"] ?? path.join(cache, "t3code"));
const trust = [];
const { oldCommit, newCommit } = await timed("Source", () => {
  if (!fs.existsSync(path.join(repo, ".git")) && !fs.existsSync(path.join(repo, "HEAD"))) {
    fs.mkdirSync(path.dirname(repo), { recursive: true });
    execFileSync("git", ["clone", "-q", "--depth", "1", "--branch", lock.tag, "--no-checkout", upstream, repo], { stdio: "inherit" });
  }
  execFileSync("git", ["-C", repo, "fetch", "-q", "--depth", "1", upstream, `refs/tags/${lock.tag}:refs/tags/${lock.tag}`, `refs/tags/${TAG}:refs/tags/${TAG}`], { stdio: "inherit" });
  const oldC = git(repo, "rev-parse", `${lock.tag}^{commit}`);
  const newC = git(repo, "rev-parse", `${TAG}^{commit}`);
  if (oldC !== lock.commit) fail(`${lock.tag} is ${oldC} upstream, the pin says ${lock.commit}: the tag moved, nothing was done`);
  const remote = tryGit(root, "ls-remote", upstream, `refs/tags/${TAG}`, `refs/tags/${TAG}^{}`).stdout.trim().split("\n").map((l) => l.split("\t"));
  const peeled = (remote.find(([, r]) => r.endsWith("^{}")) ?? remote[0] ?? [])[0];
  if (peeled && peeled !== newC) fail(`${TAG}: the clone has ${newC}, the remote ${peeled}`);
  trust.push(`Tag ${code(TAG)} is commit ${code(newC)}, the same in the fetched clone and in \`git ls-remote\` of ${upstream.replace(/^https?:\/\//, "")}.`);
  const type = git(repo, "cat-file", "-t", TAG);
  const object = git(repo, "cat-file", type, TAG);
  const signedTag = type === "tag" && /-----BEGIN (PGP|SSH) SIGNATURE-----/.test(object);
  trust.push(type === "tag" ? `The tag is annotated, ${signedTag ? "signed (not verified here: no key of upstream's is pinned)" : "not signed"}.` : "The tag is a plain tag: no tag signature.");
  return { oldCommit: oldC, newCommit: newC };
});
if (!flags["--releases"]) {
  try {
    const v = (await githubApi(`repos/${slug}/commits/${newCommit}`)).commit?.verification;
    if (v) trust.push(`GitHub says the commit's signature is ${v.verified ? "verified" : "not verified"} (${v.reason})${/committer GitHub/.test(v.payload ?? "") ? ": made by GitHub's web flow, so it says who merged on GitHub, not who built the archives" : ""}.`);
  } catch {
    trust.push("GitHub's commit verification could not be read.");
  }
}

// The engine's archives: each one's sha256 against the release's SHA256SUMS and GitHub's own digest.
const assets = new Map((choice.release.assets ?? []).map((a) => [a.name, a]));
const engineDir = path.join(cache, "engine", V);
const builds = await timed("Archives", async () => {
  let sums = {};
  if (flags["--assets"] && fs.existsSync(path.join(flags["--assets"], "SHA256SUMS"))) sums = parseSums(fs.readFileSync(path.join(flags["--assets"], "SHA256SUMS"), "utf8"));
  else if (assets.has("SHA256SUMS")) {
    await download(assets.get("SHA256SUMS").browser_download_url, path.join(engineDir, "SHA256SUMS"));
    sums = parseSums(fs.readFileSync(path.join(engineDir, "SHA256SUMS"), "utf8"));
  }
  const out = {};
  let attested = false;
  for (const [platform, b] of Object.entries(lock.engine.builds)) {
    const name = archiveNameAt(b.archive, lock.version, V);
    const asset = assets.get(name);
    if (!asset && !flags["--assets"]) fail(`${TAG} has no ${name}: nothing was done`);
    const file = flags["--assets"] ? path.join(flags["--assets"], name) : path.join(engineDir, name);
    if (!flags["--assets"]) {
      log(`  ${name} (${(asset.size / 1e6).toFixed(0)} MB)...`);
      await download(asset.browser_download_url, file, asset.size);
    }
    const sha = sha256File(file);
    const listed = sums[name];
    const digest = asset?.digest?.replace(/^sha256:/, "");
    if (listed && listed !== sha) fail(`${name}: sha256 ${sha} is not SHA256SUMS's ${listed}: nothing was done`);
    if (digest && digest !== sha) fail(`${name}: sha256 ${sha} is not GitHub's digest ${digest}: nothing was done`);
    if (!flags["--releases"]) {
      try {
        const a = await githubApi(`repos/${slug}/attestations/sha256:${sha}`);
        if (a.attestations?.length) attested = true;
      } catch {}
    }
    out[platform] = { archive: name, file, sha256: sha, size: fs.statSync(file).size, unpacked: await unpackedSize(file), checked: [listed && "SHA256SUMS", digest && "GitHub's asset digest"].filter(Boolean) };
  }
  const how = [...new Set(Object.values(out).flatMap((x) => x.checked))];
  trust.push(
    how.length
      ? `Each archive's sha256 equals ${how.join(" and ")}. Both come from the same release on GitHub: they show the download is whole, not who made it.`
      : "No checksum is published with the release: each archive's sha256 is only what was downloaded now.",
  );
  trust.push(
    attested
      ? "GitHub holds a build attestation for the archives (check it with `gh attestation verify <file> -R " + slug + "`)."
      : "No signature and no build attestation exist for the archives: trusting them is trust on first use of GitHub and of upstream's release account. The sha256 now pinned makes every later download match these bytes.",
  );
  return out;
});

// This PC's engine, unpacked into the cache, for the contract tests.
const platformKey = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : null;
const localExe = await timed("Unpack", () => {
  const b = platformKey && builds[platformKey];
  if (!b) return null;
  const into = path.join(engineDir, "unpacked");
  const exeName = process.platform === "win32" ? "t3.exe" : "t3";
  const find = (dir, depth = 0) => {
    if (!fs.existsSync(dir) || depth > 3) return null;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isFile() && e.name === exeName) return p;
      if (e.isDirectory()) {
        const f = find(p, depth + 1);
        if (f) return f;
      }
    }
    return null;
  };
  if (!find(into)) {
    fs.mkdirSync(into, { recursive: true });
    execFileSync(TAR, ["-xf", b.file, "-C", into], { stdio: "inherit" });
  }
  return find(into);
});

// ---------------------------------------------------------------------------------------------------------------
// 2. The branch, in its own worktree. From here on every write is in it.
execFileSync("git", ["-C", root, "worktree", "add", "-q", "-b", branch, worktree, base], { stdio: "inherit" });
const W = worktree;
const updDir = path.join(W, "t3", ".cache", "update");
fs.mkdirSync(updDir, { recursive: true });
logFile = path.join(updDir, "update.log");
note(`worktree ${W} on ${branch}`);
const commit = (message, files) => {
  execFileSync("git", ["-C", W, "add", "--", ...files]);
  if (tryGit(W, "diff", "--cached", "--quiet").status === 0) return null;
  execFileSync("git", ["-C", W, "commit", "-q", "-m", message]);
  return git(W, "rev-parse", "--short", "HEAD");
};

const newProtocolFiles = contractsAt(repo, newCommit);
const oldProtocolFiles = contractsAt(repo, oldCommit);
const before = readProtocol(oldProtocolFiles);
const after = readProtocol(newProtocolFiles);
const migration = migrationAt(repo, newCommit);

await timed("Pin", () => {
  const newLock = structuredClone(lock);
  Object.assign(newLock, { version: V, tag: TAG, commit: newCommit });
  if (newLock.protocol) {
    if (after.constants.orchestrationProtocolVersion != null) newLock.protocol.orchestrationProtocolVersion = after.constants.orchestrationProtocolVersion;
    if (migration != null) newLock.protocol.databaseMigration = migration;
  }
  newLock.engine.from = lock.engine.from.replace(`/${lock.tag}/`, `/${TAG}/`);
  for (const [k, b] of Object.entries(builds)) Object.assign(newLock.engine.builds[k], { archive: b.archive, sha256: b.sha256 });
  const lockPath = path.join(W, "t3", "lock.json");
  fs.writeFileSync(lockPath, patchJsonText(fs.readFileSync(lockPath, "utf8"), lock, newLock));

  const newEngine = structuredClone(engineJson);
  Object.assign(newEngine, { version: V, from: newLock.engine.from });
  for (const [k, b] of Object.entries(builds)) {
    if (!newEngine.builds[k]) continue;
    Object.assign(newEngine.builds[k], { archive: b.archive, size: b.size, unpacked: b.unpacked, sha256: b.sha256 });
  }
  const enginePath = path.join(W, "src-tauri", "engine.json");
  fs.writeFileSync(enginePath, patchJsonText(fs.readFileSync(enginePath, "utf8"), engineJson, newEngine));
  note(`pinned ${commit(`t3: pin upstream ${TAG} for the engine and the client together`, ["t3/lock.json", "src-tauri/engine.json"])}`);
});

// ---------------------------------------------------------------------------------------------------------------
// 3. The vendored files, the patches, the overrides.
const needs = [];
const review = [];
const syncRun = await timed("Sync", () => runCheck("sync", process.execPath, [path.join(W, "t3", "sync.mjs"), "--repo", repo], { cwd: W, logPath: path.join(updDir, "sync.log") }));
if (syncRun.code !== 0 && syncRun.code !== 2) {
  needs.push(`\`t3/sync.mjs\` failed (exit ${syncRun.code}): see \`t3/.cache/update/sync.log\`.`);
} else {
  note(`synced ${commit(`t3: sync the client's source and its RPC tags to ${TAG}`, ["t3/manifest.json", "t3/rpc-tags.json"])}`);
}
const manifestPath = path.join(W, "t3", "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

const patches = await timed("Patches", () => {
  const out = [];
  let changedManifest = false;
  const written = [];
  for (const [key, rec] of Object.entries(manifest.patches ?? {})) {
    // A patch kept as edits (the build's own form, t3/edits.mjs): each edit checked on the new file, none dropped.
    if (Array.isArray(rec.edits)) {
      const r = reapplyEdits(repo, oldCommit, newCommit, key, rec.edits);
      out.push({ name: key, ...r });
      if ((r.state === "clean" || r.state === "unchanged") && r.blob && r.blob !== rec.upstreamBlob) {
        rec.upstreamBlob = r.blob;
        changedManifest = true;
      } else if (r.state === "gone") {
        needs.push(`Patch \`${key}\`: its upstream file is gone in ${TAG}. Find what replaced it and move its edits, or drop the patch.`);
      } else if (r.state === "conflict" || r.state === "broken") {
        const which = r.misfits.map((m) => `#${m.index ?? "?"} ${m.together ? "(fits alone, not after the edits before it)" : m.twice ? "(there twice)" : "(gone)"}: \`${String(m.find).split("\n")[0].slice(0, 70)}\``).join("; ");
        needs.push(`Patch \`${key}\` ${r.state === "broken" ? "does not fit its own base" : "no longer fits"}: ${which}. Rewrite those finds against ${TAG} in \`t3/manifest.json\`, then set its \`upstreamBlob\` to \`${blobAt(repo, newCommit, key) ?? "?"}\`.`);
      }
      continue;
    }
    const name = rec.patch ?? key;
    const file = path.join(W, "t3", "patches", name);
    if (!fs.existsSync(file)) {
      out.push({ name, files: [rec.upstream ?? key], state: "missing", conflicts: [] });
      needs.push(`Patch \`${name}\` is in the manifest but not in \`t3/patches\`.`);
      continue;
    }
    const text = fs.readFileSync(file, "utf8");
    const r = reapplyPatch(repo, oldCommit, newCommit, text);
    out.push({ name, ...r });
    if (r.state === "clean") {
      fs.writeFileSync(file, r.patch);
      written.push(path.relative(W, file).replace(/\\/g, "/"));
      const target = rec.upstream ?? patchFiles(text)[0];
      const blob = blobAt(repo, newCommit, target);
      if (blob && blob !== rec.upstreamBlob) {
        rec.upstreamBlob = blob;
        changedManifest = true;
      }
    } else if (r.state === "conflict" || r.state === "broken") {
      fs.mkdirSync(path.join(updDir, "conflicts"), { recursive: true });
      if (r.conflicted) fs.writeFileSync(path.join(updDir, "conflicts", `${name}.diff`), r.conflicted);
      needs.push(`Patch \`${name}\` ${r.state === "conflict" ? `conflicts in ${r.conflicts.join(", ")}` : "does not apply"}: resolve it by hand (the merged text with its markers is in the report and in \`t3/.cache/update/conflicts/${name}.diff\`), then set its \`upstreamBlob\`.`);
    }
  }
  if (changedManifest || written.length) {
    if (changedManifest) fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    note(`patches ${commit(`t3: re-apply the patches on ${TAG} with a 3-way merge`, [...written, "t3/manifest.json"])}`);
  }
  return out;
});
// What the page can send now, for t3/commandFields.test.ts: of the new source, with our patches on it.
const fieldsRun = await timed("Fields", () => runCheck("fields", process.execPath, [path.join(W, "t3", "fields.mjs")], { cwd: W, logPath: path.join(updDir, "fields.log") }));
if (fieldsRun.ok) note(`fields ${commit(`t3: the fields the page's commands carry in ${TAG}`, ["t3/command-fields.json"])}`);
else needs.push("`t3/fields.mjs` failed (see `t3/.cache/update/fields.log`): once the patches fit, run it again and commit `t3/command-fields.json`.");

const overrides = reviewOverrides(repo, manifest.overrides ?? {}, oldCommit, newCommit).map((o) => ({
  ...o,
  missing: !fs.existsSync(path.join(W, "src", "t3-overrides", o.file)),
}));
for (const o of overrides.filter((x) => x.state !== "unchanged")) {
  needs.push(
    o.state === "gone"
      ? `Override \`${o.file}\`: its upstream file is gone in ${TAG}. Find what replaced it, move or drop the override, and its manifest entry.`
      : `Override \`${o.file}\`: upstream changed it (diff in the report). Carry the change into \`src/t3-overrides/${o.file}\` if it matters, then set its \`upstreamBlob\` to \`${o.to}\`.`,
  );
}
for (const o of overrides.filter((x) => x.missing)) needs.push(`Override \`${o.file}\` is in the manifest but \`src/t3-overrides/${o.file}\` is missing.`);

// ---------------------------------------------------------------------------------------------------------------
// 4. The protocol, and the gate.
const protocol = diffProtocol(before, after);
const tags = JSON.parse(fs.readFileSync(path.join(W, "t3", "rpc-tags.json"), "utf8"));
const proxyScopes = (() => {
  const rs = path.join(W, "src-tauri", "src", "chat_client", "mod.rs");
  if (!fs.existsSync(rs)) return null;
  const m = /pub const SCOPES: \[&str; \d+\] = \[([^\]]*)\]/.exec(fs.readFileSync(rs, "utf8"));
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : null;
})();
const unclassed = [];
const stale = [];
for (const [kind, list, table] of [
  ["rpc", tags.rpc, gate.rpc],
  ["commands", tags.commands, gate.commands],
]) {
  const bucket = kind === "rpc" ? after.rpc : after.commands;
  for (const tag of list.filter((t) => !(t in table))) {
    unclassed.push({ kind, tag, ...suggestClass(kind, tag, gate, { own: bucket[tag]?.own, guardedScope: after.guardedScopes[tag]?.own }, proxyScopes) });
  }
  for (const tag of Object.keys(table).filter((t) => !list.includes(t))) stale.push({ kind, tag, class: table[tag] });
}
if (unclassed.length) needs.push(`Class ${unclassed.length} new message tag(s) in \`t3/gate.json\`: ${unclassed.map((u) => `\`${u.tag}\``).join(", ")}. Until then the proxy refuses them and \`cargo test chat_client\` fails.`);
if (stale.length) needs.push(`Take ${stale.length} tag(s) the engine no longer has out of \`t3/gate.json\`: ${stale.map((s) => `\`${s.tag}\``).join(", ")}.`);
if (!unclassed.length && !stale.length && gate.tag !== TAG) {
  const gatePath = path.join(W, "t3", "gate.json");
  fs.writeFileSync(gatePath, fs.readFileSync(gatePath, "utf8").replace(`"tag": "${gate.tag}"`, `"tag": "${TAG}"`));
  note(`gate ${commit(`t3: the gate's table holds every tag of ${TAG}`, ["t3/gate.json"])}`);
}
const ours = literalsOfOurCode(W);
const usedChanged = [];
for (const bucket of ["rpc", "commands", "events"]) {
  for (const c of protocol[bucket].changed) if (ours.has(c.name)) usedChanged.push({ bucket, ...c });
  for (const name of protocol[bucket].removed) if (ours.has(name)) needs.push(`dummyPlane's code names \`${name}\` (${bucket}), which ${TAG} removed.`);
}
if (usedChanged.length) review.push(`${usedChanged.length} method(s), command(s) or event(s) dummyPlane names changed their schema: read their list under Protocol; the contract tests below cover the ones src/engine needs most.`);
if (after.constants.orchestrationProtocolVersion !== before.constants.orchestrationProtocolVersion) {
  needs.push(`The orchestration protocol moved from ${before.constants.orchestrationProtocolVersion} to ${after.constants.orchestrationProtocolVersion}: src/engine connects with \`orchestrationProtocol=${before.constants.orchestrationProtocolVersion}\`; change it where it is set.`);
}
const oldMigration = lock.protocol?.databaseMigration ?? null;
if (migration != null && oldMigration != null && migration !== oldMigration) {
  review.push(`The engine's database goes from migration ${oldMigration} to ${migration}: once a person's engine runs ${V}, going back to ${lock.version} means a database it does not know. Keep that in mind before a release.`);
}
if (protocol.scopes.added.length || protocol.scopes.removed.length) review.push(`Auth scopes changed (${[...protocol.scopes.added.map((s) => `+${s}`), ...protocol.scopes.removed.map((s) => `-${s}`)].join(", ")}): check \`chat_client::SCOPES\`.`);
const guardedNew = protocol.guardedScopes.added.concat(protocol.guardedScopes.changed.map((c) => c.name));
if (guardedNew.length) review.push(`Methods that now need a scope: ${guardedNew.map((m) => `\`${m}\` (${after.guardedScopes[m].own})`).join(", ")}.`);
if (protocol.settings.added.length || protocol.settings.removed.length) review.push(`Settings keys: ${protocol.settings.added.length} new, ${protocol.settings.removed.length} removed (list under Protocol): check src/engine's settings writes and the Settings the Chat view hides.`);
const devProxy = tryGit(repo, "diff", "--stat", oldCommit, newCommit, "--", "packages/shared/src/devProxy.ts").stdout.trim();
if (devProxy) review.push(`\`packages/shared/src/devProxy.ts\` changed: check the proxy's HTTP routes (\`proxy::route\`) against it.`);

// ---------------------------------------------------------------------------------------------------------------
// 5. The checks.
const checks = [];
const envClean = { ...process.env };
delete envClean.CARGO_TARGET_DIR;
const record = (r, summary) => {
  const entry = { name: r.name, ok: r.ok, ms: r.ms, summary, log: r.logRel, tail: r.ok ? undefined : r.tail };
  checks.push(entry);
  note(`${r.ok ? "passed" : "FAILED"} ${r.name}${summary ? `: ${summary}` : ""} (${Math.round(r.ms / 1000)} s)`);
  return r.ok;
};
const skipped = (name, why) => {
  checks.push({ name, ok: true, skipped: true, summary: why });
  note(`skipped ${name}: ${why}`);
};
const check = async (key, name, cmd, args, opts = {}) => {
  if (skip.has(key)) return skipped(name, "--skip"), null;
  const logRel = `t3/.cache/update/${name.replace(/[^\w]+/g, "-").toLowerCase()}.log`;
  const r = await timed(name, () => runCheck(name, cmd, args, { cwd: W, env: envClean, logPath: path.join(W, logRel), ...opts }));
  r.logRel = logRel;
  return r;
};
const testSummary = (text) => {
  const vt = /Tests\s+(.+?)\s*\(/.exec(text.replace(/\x1b\[[0-9;]*m/g, ""));
  if (vt) return vt[1].trim();
  const rust = [...text.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/g)];
  if (rust.length) {
    const sum = rust.reduce((a, m) => [a[0] + +m[1], a[1] + +m[2], a[2] + +m[3]], [0, 0, 0]);
    return `${sum[0]} passed, ${sum[1]} failed, ${sum[2]} ignored`;
  }
  return undefined;
};

/**
 * Failures that are not the update's: the failed tests run again in the checkout this script runs from (the version
 * before the update). Marks the check's entry: `before` lists those failing there too, `new` the others.
 */
const rootHead = git(root, "rev-parse", "--short=12", "HEAD");
const cargoArgs = ["test", "--manifest-path", "src-tauri/Cargo.toml"];
async function againBefore(kind, r) {
  const entry = checks.find((c) => c.name === r.name);
  if (!entry || r.ok) return;
  const failedIn = (text) => {
    const clean = text.replace(/\x1b\[[0-9;]*m/g, "");
    return kind === "vitest"
      ? [...new Set([...clean.matchAll(/^ FAIL {2}(\S+)/gm)].map((m) => m[1]))]
      : [...new Set([...clean.matchAll(/^test (\S+) \.\.\. FAILED$/gm)].map((m) => m[1]))];
  };
  const failed = failedIn(r.text);
  if (!failed.length) return;
  const logPath = path.join(updDir, `${kind}-before.log`);
  const again =
    kind === "vitest"
      ? await runCheck(`${kind} before`, process.execPath, ["node_modules/vitest/vitest.mjs", "run", ...failed, "--testTimeout=60000"], { cwd: root, env: envClean, logPath })
      : await runCheck(`${kind} before`, "cargo", [...cargoArgs, "--", ...failed, "--exact"], { cwd: root, env: envClean, logPath });
  const still = new Set(failedIn(again.text));
  entry.before = failed.filter((f) => still.has(f));
  entry.new = failed.filter((f) => !still.has(f));
  entry.summary = `${entry.summary ?? "failed"}; ${entry.before.length} of ${failed.length} failing before the update too, in ${rootHead}${entry.before.length ? ` (${entry.before.join(", ")})` : ""}`;
  note(`  ${entry.before.length} of ${failed.length} failing before the update too`);
}

const install =await check("install", "Install (pnpm 10.12.1, frozen lockfile)", "bunx", ["pnpm@10.12.1", "install", "--frozen-lockfile"]);
if (install) record(install);
const installed = !install || install.ok;
if (installed) {
  const tsc = await check("tsc", "Type check (tsc --noEmit)", process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "-p", "."]);
  if (tsc) record(tsc);
  const vitest = await check("vitest", "Tests (vitest)", process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--maxWorkers=4", "--testTimeout=60000"]);
  if (vitest) {
    record(vitest, testSummary(vitest.text));
    await againBefore("vitest", vitest);
  }
} else {
  skipped("Type check (tsc --noEmit)", "the install failed");
  skipped("Tests (vitest)", "the install failed");
}

if (!skip.has("rust")) {
  const from = path.join(root, "src-tauri", "target");
  const to = path.join(W, "src-tauri", "target");
  if (!flags["--cold"] && fs.existsSync(from) && !fs.existsSync(to)) {
    await timed("Warm Rust target", () => {
      note(`copying ${from} (compiled dependencies) into the worktree...`);
      fs.cpSync(from, to, { recursive: true });
    });
  }
}
const rust = await check("rust", "Rust suite (cargo test)", "cargo", cargoArgs, { timeoutMs: 5_400_000 });
if (rust) {
  record(rust, testSummary(rust.text));
  await againBefore("rust", rust);
  // The gate's own test fails while a tag is unclassed: that is the refusal working, already the first item of the list.
  const entry = checks.find((c) => c.name === rust.name);
  const GATE_TEST = "chat_client::gate::tests::every_method_and_command_of_the_pinned_engine_is_classed";
  if (entry?.new?.length && entry.new.every((t) => t === GATE_TEST) && (unclassed.length || stale.length)) {
    entry.expected = true;
    entry.summary += `; the one new failure is ${GATE_TEST}, which passes once the tags above are classed`;
  }
}

if (skip.has("contract")) skipped("Contract tests (src/engine on the new engine)", "--skip");
else if (!localExe) skipped("Contract tests (src/engine on the new engine)", "no engine build for this PC");
else {
  const out = path.join(updDir, `contract-${Date.now()}`);
  const js = await check("contract", "Contract tests (src/engine on the new engine)", process.execPath, [
    path.join(here, "update", "contract.mjs"),
    "--t3",
    localExe,
    "--version",
    V,
    "--out",
    out,
    "--protocol",
    String(after.constants.orchestrationProtocolVersion ?? 2),
  ]);
  if (js) {
    const res = fs.existsSync(path.join(out, "contract.json")) ? JSON.parse(fs.readFileSync(path.join(out, "contract.json"), "utf8")) : null;
    record(js, res ? `${res.checks.filter((c) => c.ok).length} of ${res.checks.length}${res.checks.some((c) => !c.ok) ? `; failed: ${res.checks.filter((c) => !c.ok).map((c) => c.name).join("; ")}` : ""}` : undefined);
  }
  const liveEnv = { ...envClean, DUMMYPLANE_ENGINE_EXE: localExe, DUMMYPLANE_ENGINE_ARCHIVE: builds[platformKey].file };
  const live = await check("contract", "Engine live tests (cargo, --ignored)", "cargo", [...cargoArgs, "--lib", "engine_live", "--", "--ignored", "--test-threads=1"], { env: liveEnv });
  if (live) record(live, testSummary(live.text));
  const fetched = await check("contract", "Engine archive unpacks and runs (cargo, --ignored)", "cargo", [...cargoArgs, "--lib", "the_real_engine_is_unpacked_and_runs", "--", "--ignored"], { env: liveEnv });
  if (fetched) record(fetched, testSummary(fetched.text));
}

let pnpmHow = null;
const buildOut = path.join(W, "src-tauri", "chat-client");
if (skip.has("build")) skipped("Client build (t3/build.mjs)", "--skip");
else {
  let pnpm = flags["--pnpm"] ?? process.env.T3_PNPM;
  if (!pnpm) {
    try {
      const want = JSON.parse(fs.readFileSync(path.join(W, "vendor", "t3code", "package.json"), "utf8")).packageManager.split("@")[1];
      const got = await fetchPnpm(want, cache);
      pnpm = got.exe;
      pnpmHow = got.how;
    } catch (e) {
      needs.push(`upstream's pnpm could not be fetched (${e.message}): pass --pnpm.`);
    }
  }
  if (pnpm) {
    const build = await check("build", "Client build (t3/build.mjs)", process.execPath, [path.join(W, "t3", "build.mjs"), "--repo", repo, "--pnpm", pnpm]);
    if (build) record(build, fs.existsSync(buildOut) ? `${(folderBytes(buildOut) / 1e6).toFixed(1)} MB` : undefined);
    const brand = path.join(W, "t3", "brand-check.mjs");
    if (!fs.existsSync(brand)) skipped("Branding scan (t3/brand-check.mjs)", "not on this branch yet");
    else if (/brand-check/.test(fs.readFileSync(path.join(W, "t3", "build.mjs"), "utf8"))) {
      checks.push({ name: "Branding scan (t3/brand-check.mjs)", ok: build?.ok ?? false, summary: build?.ok ? "ran inside the build: no upstream brand" : "runs inside the build, which failed", log: build?.logRel });
    } else if (build?.ok) {
      const scan = await check("build", "Branding scan (t3/brand-check.mjs)", process.execPath, [brand, buildOut]);
      if (scan) record(scan);
    } else skipped("Branding scan (t3/brand-check.mjs)", "no client was built");
  }
}
for (const c of checks.filter((x) => x.skipped && x.summary === "--skip")) needs.push(`Check left out with --skip: ${c.name}. Run the update without it before a merge.`);
for (const c of checks.filter((x) => !x.ok && !x.skipped && x.before?.length && !x.new?.length)) {
  review.push(`${c.name} fails, but every failing test fails before the update too (${c.before.join(", ")}): not this update's doing.`);
}
for (const c of checks.filter((x) => !x.ok && !x.skipped && !x.expected && !(x.before?.length && !x.new?.length))) needs.push(`Check failed: ${c.name}${c.summary ? ` (${c.summary})` : ""}. Its log: \`${c.log}\`.`);

// ---------------------------------------------------------------------------------------------------------------
// 6. The report.
const notes = releasesBetween(releases, lock.tag, TAG).map((r) => {
  const { highlights, entries } = splitNotes(r.body);
  return { tag: r.tag_name, highlights, entries, review: entriesToReview(entries) };
});
if (choice.nightly && !notes.some((n) => n.tag === TAG)) {
  const { highlights, entries } = splitNotes(choice.release.body);
  notes.push({ tag: TAG, highlights, entries, review: entriesToReview(entries) });
}
const notesFile = path.join(updDir, "release-notes.md");
fs.writeFileSync(notesFile, notes.map((n) => `# ${n.tag}\n\n${n.highlights}\n\n${n.entries.map((e) => `* ${e}`).join("\n")}\n`).join("\n"));
let commitsBetween = null;
if (!flags["--releases"]) {
  try {
    commitsBetween = (await githubApi(`repos/${slug}/compare/${lock.tag}...${TAG}?per_page=1`)).total_commits;
  } catch {}
}
if (pnpmHow) trust.push(`upstream's pnpm for the client's build: ${pnpmHow} (trust on first use of the registry).`);
const oldFiles = Object.keys(show("t3/manifest.json").upstream ?? {});
const newFiles = Object.keys(manifest.upstream ?? {});
const sizes = [
  ...Object.entries(builds).map(([k, b]) => ({ label: `Engine archive, ${k}`, before: engineJson.builds[k]?.size ?? null, after: b.size })),
  ...Object.entries(builds).map(([k, b]) => ({ label: `Engine unpacked, ${k}`, before: engineJson.builds[k]?.unpacked ?? null, after: b.unpacked })),
  { label: "Vendored client source (files)", unit: "files", before: oldFiles.length, after: newFiles.length },
  { label: "Vendored client source", before: treeBytes(repo, oldCommit, oldFiles), after: treeBytes(repo, newCommit, newFiles) },
  { label: "Built client (src-tauri/chat-client)", before: folderBytes(path.join(root, "src-tauri", "chat-client")), after: folderBytes(buildOut) },
];
const totalMs = Date.now() - began;
const report = writeReport({
  date: new Date().toISOString().slice(0, 16).replace("T", " "),
  branch,
  base: `${base} ${baseCommit}`,
  from: { version: lock.version, tag: lock.tag, commit: oldCommit, protocol: before.constants.orchestrationProtocolVersion, migration: oldMigration },
  to: { version: V, tag: TAG, commit: newCommit, nightly: choice.nightly, protocol: after.constants.orchestrationProtocolVersion, migration },
  commitsBetween,
  trust,
  needs,
  review,
  patches,
  overrides,
  protocol,
  unclassed,
  stale,
  usedChanged,
  checks,
  sizes,
  notes,
  notesFile: path.relative(W, notesFile).replace(/\\/g, "/"),
  timings,
  totalMs,
});
fs.writeFileSync(path.join(W, "t3", "UPDATE-REPORT.md"), report);
note(`report ${commit(`t3: the update report for ${TAG}`, ["t3/UPDATE-REPORT.md"])}`);
log("");
log(`${needs.length ? "NEEDS YOU" : "READY"}: ${path.join(W, "t3", "UPDATE-REPORT.md")} on ${branch} (${Math.round(totalMs / 1000)} s).`);
for (const [i, n] of needs.entries()) log(`  ${i + 1}. ${n}`);
log("Nothing was merged or pushed.");
process.exitCode = needs.length ? 3 : 0;

function code(s) {
  return `\`${s}\``;
}
