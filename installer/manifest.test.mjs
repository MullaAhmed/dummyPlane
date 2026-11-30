import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { UsageError } from "./lib/args.mjs";
import { chooseTarget, fetchManifest, manifestUrl, normalizeVersion, parseManifest, targetFromKey, unsupportedMessage } from "./lib/manifest.mjs";

// The real latest.json of v0.5.0.
const live = JSON.parse(readFileSync(new URL("./fixtures/latest-v0.5.0.json", import.meta.url), "utf8"));
const windows = chooseTarget("win32", "x64");
const mac = chooseTarget("darwin", "arm64");

describe("chooseTarget", () => {
  it("covers Windows x64 and Apple Silicon", () => {
    expect(windows.name).toBe("Windows (x64)");
    expect(windows.kind).toBe("nsis");
    expect(mac.name).toBe("macOS (Apple Silicon)");
    expect(mac.kind).toBe("app");
  });

  it("does not cover Intel Macs, Windows on ARM, Linux or anything else", () => {
    expect(chooseTarget("darwin", "x64")).toBeNull();
    expect(chooseTarget("win32", "arm64")).toBeNull();
    expect(chooseTarget("win32", "ia32")).toBeNull();
    expect(chooseTarget("linux", "x64")).toBeNull();
    expect(chooseTarget("freebsd", "x64")).toBeNull();
  });

  it("saves each download under a fixed name, never one read from latest.json", () => {
    expect(windows.saveAs).toBe("dummyPlane-setup.exe");
    expect(mac.saveAs).toBe("dummyPlane.app.tar.gz");
  });

  it("points an uncovered system at Build from source", () => {
    expect(unsupportedMessage("linux", "x64")).toMatch(/Linux on x64/);
    expect(unsupportedMessage("linux", "x64")).toContain("https://github.com/MullaAhmed/dummyPlane#build-from-source");
    expect(unsupportedMessage("darwin", "x64")).toMatch(/macOS on x64/);
  });
});

describe("targetFromKey", () => {
  it("maps the --platform keys and refuses others", () => {
    expect(targetFromKey("windows-x86_64")).toBe(windows);
    expect(targetFromKey("darwin-aarch64")).toBe(mac);
    expect(() => targetFromKey("linux-x86_64")).toThrow(UsageError);
  });
});

describe("normalizeVersion", () => {
  it("takes a version with or without a leading v", () => {
    expect(normalizeVersion("0.5.0")).toBe("0.5.0");
    expect(normalizeVersion("v0.5.0")).toBe("0.5.0");
    expect(normalizeVersion("0.6.0-beta.1")).toBe("0.6.0-beta.1");
  });

  it("refuses anything else, a path included", () => {
    for (const bad of ["0.5", "latest", "../0.5.0", "0.5.0/../../x", "0.5.0 "]) expect(() => normalizeVersion(bad)).toThrow(UsageError);
  });
});

describe("manifestUrl", () => {
  it("is the latest release's latest.json, or an exact version's", () => {
    expect(manifestUrl(null)).toBe("https://github.com/MullaAhmed/dummyPlane/releases/latest/download/latest.json");
    expect(manifestUrl("0.4.0")).toBe("https://github.com/MullaAhmed/dummyPlane/releases/download/v0.4.0/latest.json");
  });
});

describe("parseManifest, on the real v0.5.0 latest.json", () => {
  it("finds the Windows setup and its signature", () => {
    const r = parseManifest(live, windows);
    expect(r.version).toBe("0.5.0");
    expect(r.file).toBe("dummyPlane_0.5.0_x64-setup.exe");
    expect(r.url).toBe("https://github.com/MullaAhmed/dummyPlane/releases/download/v0.5.0/dummyPlane_0.5.0_x64-setup.exe");
    expect(r.signature).toBe(live.platforms["windows-x86_64-nsis"].signature);
  });

  it("finds the macOS .app.tar.gz, never the unsigned .dmg", () => {
    const r = parseManifest(live, mac);
    expect(r.file).toBe("dummyPlane_0.5.0_aarch64.app.tar.gz");
    expect(r.signature).toBe(live.platforms["darwin-aarch64-app"].signature);
  });

  it("falls back to the plain updater key", () => {
    const only = { version: "0.5.0", platforms: { "windows-x86_64": live.platforms["windows-x86_64"] } };
    expect(parseManifest(only, windows).file).toBe("dummyPlane_0.5.0_x64-setup.exe");
  });
});

describe("parseManifest, on a manifest it should not trust", () => {
  const entry = (url) => ({ version: "0.5.0", platforms: { "windows-x86_64-nsis": { url, signature: "x" } } });
  const base = "https://github.com/MullaAhmed/dummyPlane/releases/download/v0.5.0/";

  it("refuses a file from another repository or host", () => {
    expect(() => parseManifest(entry("https://github.com/evil/dummyPlane/releases/download/v0.5.0/dummyPlane_0.5.0_x64-setup.exe"), windows)).toThrow(/not a/);
    expect(() => parseManifest(entry("https://example.com/dummyPlane_0.5.0_x64-setup.exe"), windows)).toThrow(/not a/);
    expect(() => parseManifest(entry("http://github.com/MullaAhmed/dummyPlane/releases/download/v0.5.0/dummyPlane_0.5.0_x64-setup.exe"), windows)).toThrow(/not a/);
  });

  it("refuses a file that is not this platform's installer, or a path in its name", () => {
    expect(() => parseManifest(entry(`${base}dummyPlane_0.5.0_aarch64.dmg`), windows)).toThrow(/not a/);
    expect(() => parseManifest(entry(`${base}..%2Fevil.exe`), windows)).toThrow(/not a/);
    expect(() => parseManifest(entry(`${base}x/dummyPlane_0.5.0_x64-setup.exe.sig`), windows)).toThrow(/not a/);
  });

  it("refuses a manifest without the platform, or one that is not a manifest", () => {
    expect(() => parseManifest({ version: "0.5.0", platforms: {} }, windows)).toThrow(/no file for Windows/);
    expect(() => parseManifest({}, windows)).toThrow(/not a release manifest/);
    expect(() => parseManifest(null, windows)).toThrow(/not a release manifest/);
    expect(() => parseManifest({ version: "0.5.0", platforms: { "windows-x86_64-nsis": { url: 1 } } }, windows)).toThrow(/broken entry/);
  });
});

describe("fetchManifest", () => {
  const answer = (status, body = {}) => async () => new Response(JSON.stringify(body), { status });

  it("returns the manifest", async () => {
    expect(await fetchManifest(null, answer(200, live))).toEqual(live);
  });

  it("says when there is no such release", async () => {
    await expect(fetchManifest("9.9.9", answer(404))).rejects.toThrow(/no release 9\.9\.9/);
  });

  it("says when GitHub fails or cannot be reached", async () => {
    await expect(fetchManifest(null, answer(500))).rejects.toThrow(/answered 500/);
    await expect(fetchManifest(null, async () => { throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); })).rejects.toThrow(/ENOTFOUND/);
  });
});
