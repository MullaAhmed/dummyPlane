// What to download: pick the platform, read latest.json, find that platform's file.
import { UsageError } from "./args.mjs";

export const REPO = "MullaAhmed/dummyPlane";
export const BUILD_FROM_SOURCE = `https://github.com/${REPO}#build-from-source`;
const DOWNLOADS = `https://github.com/${REPO}/releases/download/`;

// The updater keys latest.json carries for each platform we have an installer for.
// macOS installs from the signed .app.tar.gz: the .dmg has no signature.
// `saveAs` is the download's name on disk, fixed: the path that is run never comes from latest.json.
const TARGETS = {
  win32: { x64: { name: "Windows (x64)", kind: "nsis", keys: ["windows-x86_64-nsis", "windows-x86_64"], file: /^dummyPlane_.+_x64-setup\.exe$/, saveAs: "dummyPlane-setup.exe" } },
  darwin: { arm64: { name: "macOS (Apple Silicon)", kind: "app", keys: ["darwin-aarch64-app", "darwin-aarch64"], file: /^dummyPlane_.+_aarch64\.app\.tar\.gz$/, saveAs: "dummyPlane.app.tar.gz" } },
};
const BY_KEY = { "windows-x86_64": ["win32", "x64"], "darwin-aarch64": ["darwin", "arm64"] };

/** The target for this OS and CPU (node's `process.platform` and `process.arch`), or null. */
export function chooseTarget(os, arch) {
  return TARGETS[os]?.[arch] ?? null;
}

/** The target for a `--platform` key such as `darwin-aarch64`. */
export function targetFromKey(key) {
  const pair = BY_KEY[key];
  if (!pair) throw new UsageError(`Unknown platform ${key}. Use ${Object.keys(BY_KEY).join(" or ")}.`);
  return chooseTarget(...pair);
}

export function unsupportedMessage(os, arch) {
  const system = { win32: "Windows", darwin: "macOS", linux: "Linux" }[os] ?? os;
  return `dummyPlane has no ready-made installer for ${system} on ${arch} yet.\nBuild it from source instead: ${BUILD_FROM_SOURCE}`;
}

/** "0.5.0" or "v0.5.0" → "0.5.0". */
export function normalizeVersion(v) {
  const m = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(v);
  if (!m) throw new UsageError(`${v} is not a version like 0.5.0.`);
  return m[1];
}

export function manifestUrl(version) {
  const releases = `https://github.com/${REPO}/releases`;
  return version ? `${releases}/download/v${version}/latest.json` : `${releases}/latest/download/latest.json`;
}

/** The release's file for this target: `{ version, url, file, signature }`. Throws when it is not there or not ours. */
export function parseManifest(json, target) {
  const platforms = json?.platforms;
  if (typeof json?.version !== "string" || !platforms || typeof platforms !== "object") {
    throw new Error("latest.json is not a release manifest.");
  }
  const key = target.keys.find((k) => platforms[k]);
  if (!key) throw new Error(`Release ${json.version} has no file for ${target.name}.`);
  const { url, signature } = platforms[key];
  if (typeof url !== "string" || typeof signature !== "string") throw new Error(`latest.json has a broken entry for ${key}.`);
  // The signature is the real check; this keeps the download on our own releases anyway.
  const file = url.startsWith(DOWNLOADS) ? url.slice(DOWNLOADS.length).split("/").pop() : "";
  if (!target.file.test(file)) throw new Error(`latest.json points at a file that is not a ${REPO} ${target.name} installer: ${url}`);
  return { version: json.version, url, file, signature };
}

export async function fetchManifest(version, fetchImpl = fetch) {
  const url = manifestUrl(version);
  let res;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000), headers: { accept: "application/json" } });
  } catch (e) {
    throw new Error(`Could not reach GitHub (${e.cause?.code ?? e.message}). Check your connection and try again.`);
  }
  if (res.status === 404 && version) throw new Error(`There is no release ${version}. See https://github.com/${REPO}/releases.`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${url}.`);
  return res.json();
}
