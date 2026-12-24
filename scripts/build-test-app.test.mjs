import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (file) => fs.readFileSync(path.join(fileURLToPath(new URL("..", import.meta.url)), file), "utf8");
const settings = (file) =>
  read(file)
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith("#"));

describe("the test app's build", () => {
  it("is optimized, by the file the script gives cargo", () => {
    expect(read("scripts/build-test-app.mjs")).toMatch(/"--debug".*"--", "--config", profile\]/);
    const profile = settings("src-tauri/test-app.toml");
    expect(profile).toContain("opt-level = 2");
    expect(profile).toContain("opt-level = 3");
  });

  it("stays a debug build in target/debug, on which its client, its links and the worktree cleanup depend", () => {
    const profile = settings("src-tauri/test-app.toml");
    expect(profile.filter((line) => line.startsWith("["))).toEqual(["[profile.dev]", '[profile.dev.package."*"]']);
    expect(profile.join("\n")).not.toMatch(/debug-assertions|overflow-checks|lto|strip/);
    expect(read("scripts/build-test-app.mjs")).toMatch(/path\.join\(target, "debug", /);
  });
});
