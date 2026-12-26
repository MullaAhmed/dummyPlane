// Upstream's releases: which one, its archives, how they are checked, and what they unpack to.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { createGunzip } from "node:zlib";

/**
 * The tar that reads zips too: Windows' own bsdtar, not the GNU tar a Git Bash puts first on the PATH (which takes
 * `C:\...` for a remote host and cannot read a zip).
 */
export const TAR = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

/** owner/name of a GitHub repository URL. */
export function slugOf(repository) {
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repository);
  if (!m) throw new Error(`not a GitHub repository: ${repository}`);
  return `${m[1]}/${m[2]}`;
}

/** Compares two versions as semver (prerelease after its numbers, below the release). */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre = ""] = v.replace(/^v/, "").split("-", 2);
    return { nums: core.split(".").map(Number), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.nums[i] ?? 0) !== (y.nums[i] ?? 0)) return (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, "en", { numeric: true });
}

const hasGh = (() => {
  try {
    execFileSync("gh", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** GET on GitHub's API: through `gh` when it is there (its login lifts the rate limit), else plain HTTPS. */
export async function githubApi(route) {
  if (hasGh) {
    return JSON.parse(execFileSync("gh", ["api", "-H", "Accept: application/vnd.github+json", route], { maxBuffer: 1 << 28, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  }
  const r = await fetch(`https://api.github.com/${route}`, { headers: { accept: "application/vnd.github+json", "user-agent": "t3-update" } });
  if (!r.ok) throw new Error(`GitHub API ${route}: ${r.status}`);
  return r.json();
}

/**
 * The releases of the repository, newest first. `source`: a JSON file of releases in GitHub's shape (a made-up
 * upstream for a test), else GitHub's API.
 */
export async function listReleases(slug, source) {
  if (source) return JSON.parse(fs.readFileSync(source, "utf8"));
  const all = [];
  for (let page = 1; page <= 10; page++) {
    const got = await githubApi(`repos/${slug}/releases?per_page=100&page=${page}`);
    all.push(...got);
    if (got.length < 100) break;
  }
  return all;
}

/**
 * The release to move to. `wanted`: a version or tag as the person typed it, or undefined for the newest stable.
 * A nightly (prerelease) only when it is named.
 */
export function chooseRelease(releases, wanted, current) {
  const published = releases.filter((r) => !r.draft);
  let release;
  if (wanted) {
    const tag = wanted.startsWith("v") ? wanted : `v${wanted}`;
    release = published.find((r) => r.tag_name === tag);
    if (!release) throw new Error(`no published release ${tag}`);
  } else {
    const stable = published.filter((r) => !r.prerelease).sort((a, b) => compareVersions(b.tag_name, a.tag_name));
    release = stable[0];
    if (!release) throw new Error("no stable release");
  }
  const version = release.tag_name.replace(/^v/, "");
  const order = compareVersions(version, current);
  return { release, version, tag: release.tag_name, nightly: Boolean(release.prerelease), newer: order > 0, same: order === 0 };
}

/** The stable releases after `from` up to and including `to`, oldest first: their notes are the changelog. */
export function releasesBetween(releases, from, to) {
  return releases
    .filter((r) => !r.draft && !r.prerelease && compareVersions(r.tag_name, from) > 0 && compareVersions(r.tag_name, to) <= 0)
    .sort((a, b) => compareVersions(a.tag_name, b.tag_name));
}

/** Downloads a URL to a file (kept when it is there already and `expectSize` matches). */
export async function download(url, file, expectSize) {
  if (fs.existsSync(file) && (expectSize === undefined || fs.statSync(file).size === expectSize)) return { cached: true };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.part`;
  const r = await fetch(url, { headers: { "user-agent": "t3-update" }, redirect: "follow" });
  if (!r.ok || !r.body) throw new Error(`download ${url}: ${r.status}`);
  const out = fs.createWriteStream(part);
  for await (const chunk of r.body) if (!out.write(chunk)) await new Promise((ok) => out.once("drain", ok));
  await new Promise((ok, no) => out.end((e) => (e ? no(e) : ok())));
  fs.renameSync(part, file);
  return { cached: false };
}

export function sha256File(file) {
  const hash = createHash("sha256");
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(1 << 20);
  for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0; ) hash.update(buf.subarray(0, n));
  fs.closeSync(fd);
  return hash.digest("hex");
}

/** `SHA256SUMS` text: archive name -> sha256. */
export function parseSums(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
    if (m) out[m[2].trim()] = m[1];
  }
  return out;
}

/** The bytes a zip unpacks to: the sum of its central directory's sizes (zip64 too). */
export function zipUnpackedSize(file) {
  const fd = fs.openSync(file, "r");
  const size = fs.fstatSync(fd).size;
  const tail = Buffer.alloc(Math.min(size, 65557 + 20));
  fs.readSync(fd, tail, 0, tail.length, size - tail.length);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd === -1) throw new Error(`${file}: not a zip`);
  let entries = tail.readUInt16LE(eocd + 10);
  let cdSize = tail.readUInt32LE(eocd + 12);
  let cdOffset = tail.readUInt32LE(eocd + 16);
  const loc64 = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]), eocd);
  if (loc64 !== -1) {
    const at = Number(tail.readBigUInt64LE(loc64 + 8));
    const rec = Buffer.alloc(56);
    fs.readSync(fd, rec, 0, 56, at);
    entries = Number(rec.readBigUInt64LE(32));
    cdSize = Number(rec.readBigUInt64LE(40));
    cdOffset = Number(rec.readBigUInt64LE(48));
  }
  const cd = Buffer.alloc(cdSize);
  fs.readSync(fd, cd, 0, cdSize, cdOffset);
  fs.closeSync(fd);
  let total = 0;
  let at = 0;
  for (let i = 0; i < entries; i++) {
    if (cd.readUInt32LE(at) !== 0x02014b50) throw new Error(`${file}: bad central directory`);
    let unpacked = cd.readUInt32LE(at + 24);
    const nameLen = cd.readUInt16LE(at + 28);
    const extraLen = cd.readUInt16LE(at + 30);
    const commentLen = cd.readUInt16LE(at + 32);
    if (unpacked === 0xffffffff) {
      // zip64 extra field: the uncompressed size comes first.
      let e = at + 46 + nameLen;
      const end = e + extraLen;
      while (e < end) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          unpacked = Number(cd.readBigUInt64LE(e + 4));
          break;
        }
        e += 4 + len;
      }
    }
    total += unpacked;
    at += 46 + nameLen + extraLen + commentLen;
  }
  return total;
}

/** The bytes a .tar.gz unpacks to: the sum of its regular files' sizes, read as a stream. */
export async function tarGzUnpackedSize(file) {
  let total = 0;
  let pending = Buffer.alloc(0);
  let skip = 0;
  let zeros = 0;
  const stream = fs.createReadStream(file).pipe(createGunzip());
  for await (const chunk of stream) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (true) {
      if (skip > 0) {
        const n = Math.min(skip, pending.length);
        pending = pending.subarray(n);
        skip -= n;
        if (skip > 0) break;
      }
      if (pending.length < 512) break;
      const header = pending.subarray(0, 512);
      pending = pending.subarray(512);
      if (header.every((b) => b === 0)) {
        zeros++;
        continue;
      }
      const sizeField = header.subarray(124, 136);
      const size = sizeField[0] & 0x80 ? Number(sizeField.subarray(4).readBigUInt64BE()) : parseInt(sizeField.toString("ascii").replace(/\0.*$/s, "").trim() || "0", 8);
      const type = String.fromCharCode(header[156] || 48);
      if (type === "0" || type === "7") total += size;
      skip = Math.ceil(size / 512) * 512;
    }
  }
  void zeros;
  return total;
}

/** The bytes an archive unpacks to. */
export async function unpackedSize(file) {
  return file.endsWith(".zip") ? zipUnpackedSize(file) : tarGzUnpackedSize(file);
}

/**
 * The archive of a platform at another version: its name with the version changed, as upstream names them
 * (t3-<version>-<os>-<arch>.<ext>).
 */
export function archiveNameAt(name, from, to) {
  if (!name.includes(`-${from}-`)) throw new Error(`archive ${name} does not name version ${from}`);
  return name.replace(`-${from}-`, `-${to}-`);
}

/**
 * Upstream's pnpm (its package.json packageManager) for this PC, from npm's registry, checked against the integrity the
 * registry gives (trust on first use of the registry). Only the binary package is unpacked: nothing of it runs here.
 */
export async function fetchPnpm(version, cacheDir) {
  const plat = { win32: "win32", darwin: "macos", linux: "linux" }[process.platform];
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const pkg = `@pnpm/exe.${plat}-${arch}`;
  const exe = path.join(cacheDir, `pnpm-${version}`, process.platform === "win32" ? "pnpm.exe" : "pnpm");
  if (fs.existsSync(exe)) return { exe, how: "cached" };
  const meta = await (await fetch(`https://registry.npmjs.org/${pkg}/${version}`, { headers: { "user-agent": "t3-update" } })).json();
  if (!meta?.dist?.tarball || !meta.dist.integrity?.startsWith("sha512-")) throw new Error(`${pkg}@${version}: no tarball or integrity in the registry`);
  const tgz = path.join(cacheDir, `pnpm-${version}.tgz`);
  await download(meta.dist.tarball, tgz);
  const got = `sha512-${createHash("sha512").update(fs.readFileSync(tgz)).digest("base64")}`;
  if (got !== meta.dist.integrity) throw new Error(`${pkg}@${version}: integrity ${got} is not the registry's ${meta.dist.integrity}`);
  const into = path.join(cacheDir, `pnpm-${version}-unpacked`);
  fs.mkdirSync(into, { recursive: true });
  execFileSync(TAR, ["-xzf", tgz, "-C", into], { stdio: "inherit" });
  const inner = path.join(into, "package", path.basename(exe));
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.copyFileSync(inner, exe);
  if (process.platform !== "win32") fs.chmodSync(exe, 0o755);
  return { exe, how: `${pkg}@${version} from registry.npmjs.org, sha512 as the registry lists it` };
}
