import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const check = (folder: string) => {
  try {
    execFileSync(process.execPath, ["t3/brand-check.mjs", folder], { stdio: "pipe" });
    return "clean";
  } catch (error) {
    return String((error as { stderr?: Buffer }).stderr ?? error);
  }
};

describe("the Chat view's client shows no T3 brand", () => {
  const folder = mkdtempSync(join(tmpdir(), "dp-brand-"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("finds T3's names in a bundle, never in the licence notices", () => {
    writeFileSync(join(folder, "app.js"), 'const a = "dummyPlane";');
    writeFileSync(join(folder, "third-party-licenses.json"), '{"notice":"Copyright (c) 2026 T3 Tools Inc."}');
    expect(check(folder)).toBe("clean");
    writeFileSync(join(folder, "app.js"), 'const a = "Open in T3 Code";');
    expect(check(folder)).toContain("T3 Code");
    writeFileSync(join(folder, "app.js"), 'const a = "Sign in to T3 Connect";');
    expect(check(folder)).toContain("T3 Connect");
  });

  it.skipIf(!existsSync("src-tauri/chat-client/index.html"))("passes on the built client", () => {
    expect(check("src-tauri/chat-client")).toBe("clean");
  });
});
