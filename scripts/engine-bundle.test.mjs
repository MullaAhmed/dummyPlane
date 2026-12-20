import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkArchive } from "./engine-lib.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const engine = JSON.parse(read("src-tauri/engine.json"));
const release = read(".github/workflows/release.yml");

describe("the engine in the installer", () => {
  it("is one pinned version, with a checksum for each platform a release builds", () => {
    const platforms = [...release.matchAll(/^ {10}- name: (\w+)\r?$/gm)].map((match) => match[1]);
    expect(platforms).toEqual(["windows", "macos"]);
    expect(Object.keys(engine.builds)).toEqual(platforms);
    for (const build of Object.values(engine.builds)) {
      expect(build.archive).toContain(`-${engine.version}-`);
      expect(build.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  // Tauri bundles every program of the crate beside the app (seen in the NSIS script of a build, 2026-12-20).
  it("has its tool bridge beside the app: a program of the app's own crate", () => {
    expect(read("src-tauri/src/bin/dummyplane-mcp-bridge.rs")).toContain("fn main()");
    expect(read("src-tauri/Cargo.toml")).not.toMatch(/^autobins\s*=\s*false/m);
  });

  // Parked until it is settled how the engine reaches a PC: carried by the installer, or fetched once by the app.
  it.skip("is fetched before each build of a release", () => {
    const fetched = release.indexOf("node scripts/fetch-engine.mjs");
    expect(fetched).toBeGreaterThan(-1);
    expect(fetched).toBeLessThan(release.indexOf("uses: tauri-apps/tauri-action"));
  });

  it.skip("is carried with its licence, where the app looks for it", () => {
    const { resources } = JSON.parse(read("src-tauri/tauri.conf.json")).bundle;
    expect(Object.values(resources ?? {})).toEqual(expect.arrayContaining(["engine/", "engine/LICENSE"]));
  });

  it.skip("is refused when the download is not the pinned one", () => {
    const bytes = Buffer.from("an engine");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect(() => checkArchive(bytes, { archive: "t3.zip", sha256 })).not.toThrow();
    expect(() => checkArchive(Buffer.from("another"), { archive: "t3.zip", sha256 })).toThrow(/t3\.zip/);
  });
});
