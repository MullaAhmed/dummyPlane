import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ownLinks } from "./links.mjs";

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

  it("finds a link to T3's sites or its repository, not the schema's name nor a pattern that only reads one", () => {
    for (const link of ["https://app.t3.codes/new?prompt=hi", "https://nightly.app.t3.codes", "https://t3.codes/docs", "https://t3.chat/x", "https://github.com/pingdotgg/t3code/blob/main/README.md"]) {
      writeFileSync(join(folder, "app.js"), `const a = "${link}";`);
      expect(check(folder), link).toContain("a T3 link");
    }
    writeFileSync(join(folder, "app.js"), String.raw`const a = "https://t3.codes/schema/t3.json", b = /^https:\/\/app\.t3\.codes\//;`);
    expect(check(folder)).toBe("clean");
  });

  it("the build writes T3's hosted app as dummyPlane's own address", () => {
    expect(ownLinks("const a=`https://app.t3.codes`;")).toBe("const a=`dummyplane://open`;");
    expect(new URL("/threads/env/thread", "dummyplane://open").toString()).toBe("dummyplane://open/threads/env/thread");
    // An address nobody looked at stays, for the scan to fail on.
    expect(ownLinks("https://t3.codes/new-page")).toBe("https://t3.codes/new-page");
  });

  it.skipIf(!existsSync("src-tauri/chat-client/index.html"))("passes on the built client", () => {
    expect(check("src-tauri/chat-client")).toBe("clean");
  }, 30_000);
});
