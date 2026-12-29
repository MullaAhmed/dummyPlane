/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/subagentDisplay.test.ts and subagentRuntime.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { cardPreview, detailPreview, displayTitle } from "../together/preview";

describe("a sub-agent's words in one line", () => {
  it("are its progress while it works and its result once done", () => {
    const details = { progress: "Reading files", result: "Found two\n  problems" };
    expect(detailPreview({ ...details, status: "running" })).toBe("Reading files");
    expect(detailPreview({ ...details, status: "completed" })).toBe("Found two problems");
    expect(detailPreview({ status: "failed", progress: "Last progress", result: " " })).toBe("Last progress");
    expect(detailPreview({ status: "pending" })).toBeNull();
  });

  it("are cut long without splitting a flag, a joined emoji or an accent", () => {
    const cut = (prefix: string, grapheme: string) => detailPreview({ status: "running", progress: `${prefix}${grapheme}${"x".repeat(9)}` });
    expect(cut("a".repeat(278), "\u{1F1FA}\u{1F1F8}")).toBe(`${"a".repeat(278)}…`);
    expect(cut("a".repeat(276), "\u{1F469}‍\u{1F4BB}")).toBe(`${"a".repeat(276)}…`);
    expect(cut("a".repeat(279), "e\u0301")).toBe(`${"a".repeat(279)}…`);
  });

  it("lose Markdown's marks and keep their words", () => {
    const result = "Summary.\n\n## Follow-up\n**Result:** fixed *all* of `snake_case`\n- see [docs](https://a.dev)";
    expect(cardPreview({ status: "completed", result })).toBe("Summary. Follow-up Result: fixed all of snake_case see docs");
  });

  it("keep characters that are no Markdown", () => {
    for (const literal of ["Issue #12: 2 * 3 * 4 = 24 and a*b*c", "Matched src/**/*.ts and test/**/*.ts, then *.ts,*.js", "Renamed my_var_name in __init__.py and _private_ones"]) {
      expect(cardPreview({ status: "completed", result: literal })).toBe(literal);
    }
  });

  it("are nothing for the engine's own placeholder", () => {
    expect(cardPreview({ status: "completed", result: "Child task ended with status completed" })).toBeNull();
  });

  it("name it by its title, else by the start of what it was asked", () => {
    expect(displayTitle("Subagent: /root/code_review", "x")).toBe("Code Review");
    expect(displayTitle(null, "Review the diff\nand report")).toBe("Review the diff");
    expect(displayTitle(null, `${"x".repeat(75)}\u{1F1FA}\u{1F1F8} and more`)).toBe(`${"x".repeat(75)}...`);
  });
});
