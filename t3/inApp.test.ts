import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyEdits } from "./edits.mjs";
import { appPageOf } from "./inApp";
import { settingHidden } from "./shown";

const manifest = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8"));
const WEB = "apps/web/src/";
const FILES = [`${WEB}components/sidebar/mainAppLocation.ts`, `${WEB}components/chat/ThreadDetailsUsage.tsx`, `${WEB}components/usage/UsageAccessDialog.tsx`, `${WEB}clientPersistenceStorage.ts`, "packages/contracts/src/settings.ts"];

describe("the pages that are the app's in its window", () => {
  it("knows Usage by every way the page leads to it", () => {
    for (const options of [{ to: "/usage" }, { to: "/usage/" }, { href: "/usage?range=7d" }, { href: "/usage#limits" }, { to: "/", href: "/usage" }]) expect(appPageOf(options), JSON.stringify(options)).toBe("usage");
  });

  it("leaves the page all the rest", () => {
    for (const options of [{ to: "/pull-requests" }, { to: "/env/usage" }, { to: "/usages" }, { to: ".", search: {} }, { href: "https://example.com/usage" }, { to: "/constructor" }, {}, undefined, null, "/usage"]) expect(appPageOf(options), JSON.stringify(options)).toBeNull();
  });
});

describe("the patch of the page's router", () => {
  const [, patched] = manifest.patches[FILES[0]].edits[0];
  /** The patched lines themselves, run on a router: what is left of upstream's function is not needed. */
  const start = (router: { navigate: unknown }, bridge: unknown) => {
    const lines = patched.slice(patched.indexOf("{\n") + 2).replace(/ as typeof navigate/g, "").replace(/: Parameters<typeof navigate>\[0\]/, "").replace(/\(globalThis as \{.*?\} \}\)\.__dpBridge/, "bridge");
    new Function("router", "bridge", lines)(router, bridge);
  };

  it("asks the bridge before every navigation, and goes there itself only when the app does not", async () => {
    const theirs = vi.fn(async () => undefined);
    const router = { navigate: theirs as (options: unknown) => Promise<void> };
    const opensInApp = vi.fn((options: unknown) => appPageOf(options) !== null);
    start(router, { opensInApp });
    await router.navigate({ to: "/usage" });
    expect(theirs).not.toHaveBeenCalled();
    await router.navigate({ to: "/pull-requests" });
    expect(theirs).toHaveBeenCalledExactlyOnceWith({ to: "/pull-requests" });
  });

  it("changes nothing where there is no bridge", async () => {
    const theirs = vi.fn(async () => undefined);
    const router = { navigate: theirs as (options: unknown) => Promise<void> };
    start(router, undefined);
    await router.navigate({ to: "/usage" });
    expect(theirs).toHaveBeenCalledOnce();
  });
});

describe("the usage patches", () => {
  it.each(FILES)("%s still fits upstream's file, where its source is here", (file) => {
    const patch = manifest.patches[file];
    expect(patch.upstreamBlob).toBe(manifest.upstream[file]);
    const source = join(__dirname, "..", "vendor", "t3code", ...file.split("/"));
    if (!existsSync(source)) return;
    expect(applyEdits(readFileSync(source, "utf8"), patch.edits).ok).toBe(true);
  });

  it("count what is used, for a page that never chose and one that had chosen the other way", () => {
    expect(manifest.patches[FILES[4]].edits[0][1]).toContain("Effect.succeed(true)");
    expect(manifest.patches[FILES[3]].edits[0][1]).toContain("usageLimitsShowUsed: true");
    expect([true, false].map((inWindow) => settingHidden("usage-limits-show-used", inWindow))).toEqual([true, true]);
  });
});
