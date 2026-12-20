import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const engine = JSON.parse(read("src-tauri/engine.json"));
const release = read(".github/workflows/release.yml");

// The app downloads its engine once (src-tauri/src/agents/engine_fetch.rs): the installer does not carry it.
describe("the engine the app fetches", () => {
  it("is one pinned version, with a checksum for each platform a release builds", () => {
    const platforms = [...release.matchAll(/^ {10}- name: (\w+)\r?$/gm)].map((match) => match[1]);
    expect(platforms).toEqual(["windows", "macos"]);
    expect(Object.keys(engine.builds)).toEqual(platforms);
    expect(engine.from).toMatch(new RegExp(`^https://github\\.com/[\\w.-]+/[\\w.-]+/releases/download/[\\w.-]*v${engine.version}/$`));
    for (const build of Object.values(engine.builds)) {
      expect(build.archive).toContain(`-${engine.version}-`);
      expect(build.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(build.size).toBeGreaterThan(1_000_000);
    }
  });

  // Nobody hosts or uploads a copy: it comes from its makers' own release, never with the installer.
  it("comes from its makers alone, never in the installer", () => {
    expect(engine.from).toMatch(/^https:\/\/github\.com\/pingdotgg\/t3code\//);
    for (const path of ["src-tauri/tauri.conf.json", "src-tauri/tauri.macos.conf.json"]) {
      const { bundle } = JSON.parse(read(path));
      expect(bundle.resources, path).toBeUndefined();
      expect(bundle.externalBin, path).toBeUndefined();
    }
  });

  // Tauri bundles every program of the crate beside the app: seen in the NSIS script of a build, and read in the Mac
  // bundler's source (`copy_binaries_to_bundle`, tauri-cli 2.12.4), where each is signed too. Not tried on a Mac.
  it("has its tool bridge beside the app: a program of the app's own crate", () => {
    expect(read("src-tauri/src/bin/dummyplane-mcp-bridge.rs")).toContain("fn main()");
    expect(read("src-tauri/Cargo.toml")).not.toMatch(/^autobins\s*=\s*false/m);
  });
});

// The app's updater reads the "latest" release. Should the engine ever be put on a release of this repository, that one
// must never be it: an update would then offer a release with no installer in it.
describe("a release that would hold the engine", () => {
  it("can never be the latest one: the app's own is named latest as it goes out, and is the only one that is", () => {
    const { endpoints } = JSON.parse(read("src-tauri/tauri.conf.json")).plugins.updater;
    expect(endpoints).toEqual(["https://github.com/MullaAhmed/dummyPlane/releases/latest/download/latest.json"]);
    const published = [...release.matchAll(/gh release edit .*/g)].map((match) => match[0].trim());
    expect(published).toEqual(['gh release edit "$TAG" --draft=false --latest', 'gh release edit "$TAG" --draft=false']);
  });

  it("does not move the app's own version: only v* tags are read for it", () => {
    const decide = read("scripts/release-decide.mjs");
    expect(decide).toContain('"--match", "v*"');
    expect(decide).toContain('git("tag", "--list", "v*")');
  });
});
