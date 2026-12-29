/*
 * Cases ported from upstream v0.1.16, packages/shared/src/composerTrigger.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { triggerAt } from "../composerTrigger";

/** The menu open with the cursor at the end of `text`. */
const atEnd = (text: string) => triggerAt(text, text.length);

describe("the menu the word at the cursor opens", () => {
  it("is the files after @, on what is typed up to the cursor, in the middle of a text too", () => {
    expect(atEnd("look at @src")).toEqual({ kind: "file", query: "src", from: 8, to: 12 });
    expect(triggerAt("see @readme please", 8)).toEqual({ kind: "file", query: "rea", from: 4, to: 8 });
    expect(atEnd("first line\n@")).toEqual({ kind: "file", query: "", from: 11, to: 12 });
  });

  it("is the commands after / at the start of a word", () => {
    expect(atEnd("/comp")).toEqual({ kind: "command", query: "comp", from: 0, to: 5 });
    expect(atEnd("Use /review")).toEqual({ kind: "command", query: "review", from: 4, to: 11 });
  });

  it("is the skills after $", () => {
    expect(atEnd("Use $review")).toEqual({ kind: "skill", query: "review", from: 4, to: 11 });
    expect(atEnd("$")).toEqual({ kind: "skill", query: "", from: 0, to: 1 });
  });

  it("stays shut on a path, so Enter does not pick a command in its place", () => {
    for (const text of ["/etc/hosts", "Run /tmp/build.sh", "https://example.com/review", "and/or"]) {
      expect(atEnd(text), text).toBeNull();
    }
    // The cursor may stand before the second slash: the word is a path all the same.
    expect(triggerAt("/etc/hosts", 4)).toBeNull();
  });

  it("stays shut on an amount of money", () => {
    for (const text of ["only $5", "budget $9.99", "about $20/month", "a $10k", "worth $3tn.", "($5)", "$1,000+"]) {
      expect(atEnd(text), text).toBeNull();
    }
  });

  it("stays shut on a sign inside a word, a file already named with its lines, and a word left behind", () => {
    for (const text of ["someone@example.com", "@app.ts:42", "@app/table.tsx:266-271", "Check @terminal-1:12", "@src ", "plain words"]) {
      expect(atEnd(text), text).toBeNull();
    }
  });
});
