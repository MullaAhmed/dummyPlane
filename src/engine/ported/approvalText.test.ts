/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadRequests.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { approvalText } from "../approvalText";

describe("the words of an approval, as its card shows them", () => {
  it("cuts a very long command, says so, and keeps how it starts and how it ends", () => {
    const command = `echo start ${"a".repeat(200_000)} && rm -rf build`;
    const shown = approvalText(command);
    expect(shown.cut).toBe(true);
    expect(shown.text.length).toBeLessThan(command.length);
    expect(shown.text.startsWith("echo start ")).toBe(true);
    // What a command ends with may be what matters most: it is never the part left out.
    expect(shown.text.endsWith("&& rm -rf build")).toBe(true);
    expect(approvalText("git status").cut).toBe(false);
  });

  it("names zero-width and direction-changing characters where they stand", () => {
    const shown = approvalText("cat notes\u202Etxt.exe\u200B then\u2067 f\u200Dg\u200B");
    expect(shown.text).not.toMatch(/[\u200B\u200D\u202E\u2067]/);
    expect(shown.text).toMatch(/^cat notes\W*U\+202E\W*txt\.exe\W*U\+200B\W*then\W*U\+2067\W*f\W*U\+200D\W*g\W*U\+200B\W*$/);
    expect(shown.hidden).toEqual(["U+202E", "U+200B", "U+2067", "U+200D"]);
  });

  it("names control characters, and leaves line breaks and tabs as they are", () => {
    const shown = approvalText("echo one\rtwo\u001B[2K\u0000\n\tgit push");
    expect(shown.text).not.toContain("\r");
    expect(shown.text).not.toContain("\u001B");
    expect(shown.text).not.toContain("\u0000");
    expect(shown.text).toMatch(/one\W*U\+000D\W*two\W*U\+001B\W*\[2K\W*U\+0000/);
    expect(shown.text.endsWith("\n\tgit push")).toBe(true);
    expect(shown.hidden).toEqual(["U+000D", "U+001B", "U+0000"]);
  });

  it("shows ordinary text and emoji untouched", () => {
    // Emoji are built with joiners and selectors that draw nothing by themselves.
    const emoji = ["\u{1F469}\u200D\u{1F4BB}", "\u2764\uFE0F", "1\uFE0F\u20E3", "\u{1F44D}\u{1F3FD}", "\u{1F3F3}\uFE0F\u200D\u{1F308}"].join(" ");
    const command = `git commit -m 'café é 漢字 ${emoji}'\n\tgit push`;
    expect(approvalText(command)).toEqual({ text: command, cut: false, hidden: [] });
  });
});
