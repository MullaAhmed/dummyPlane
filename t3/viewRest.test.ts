/** What our patches leave of the page's smaller parts, run on the vendored files where the source is synced (`pageControls.test.ts`). */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { applyEdits } from "./edits.mjs";

const VENDOR = resolve(__dirname, "../vendor/t3code");
const { patches } = JSON.parse(readFileSync(resolve(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const COMPONENTS = "apps/web/src/components/";

/** The edits' own words for `file`: what the build puts in. */
const put = (file: string) => patches[COMPONENTS + file]?.edits.map(([, to]) => to).join("\n") ?? "";

describe("the empty views", () => {
  it("say how to start, with a button", () => {
    expect(put("Sidebar.tsx")).toContain("No chats yet. Start one to give an agent a task.");
    expect(put("Sidebar.tsx")).toContain("onClick={handleNewThreadClick}");
    expect(put("NoActiveThreadState.tsx")).toContain('openCommandPalette({ open: "new-thread-in" })');
  });
});

describe("the way to the card", () => {
  it("has its word, which gives way with the others (headerRoom.ts)", () => {
    expect(put("chat/PanelLayoutControls.tsx")).toContain('<span className="dp-around-word dp-around-canvas-word">{around.canvas}</span>');
  });
});

describe("the details card's grips", () => {
  it("are one Tab stop", () => {
    expect(put("chat/ThreadDetailsBlocks.tsx")).toContain("tabIndex={index === 0 ? 0 : -1}");
  });
});

describe("the palette", () => {
  it("offers no triage of another product", () => {
    expect(put("CommandPalette.tsx")).toContain("if (false && triageEnvironmentId !== null && canTriage)");
  });
});

describe.skipIf(!existsSync(VENDOR))("those patches", () => {
  it("fit the pinned source", () => {
    for (const file of ["Sidebar.tsx","NoActiveThreadState.tsx","chat/PanelLayoutControls.tsx","chat/ThreadDetailsBlocks.tsx","CommandPalette.tsx"]) {
      expect(applyEdits(readFileSync(resolve(VENDOR, COMPONENTS + file), "utf8"), patches[COMPONENTS + file]!.edits).ok, file).toBe(true);
    }
  });
});
