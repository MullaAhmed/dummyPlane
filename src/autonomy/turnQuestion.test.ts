import { describe, expect, it } from "vitest";
import { CLAUDE, CODEX, WORKING } from "@/agents/dialogFixtures";
import { askedAtTurnEnd, MAX_ASKED } from "./turnQuestion";

/** Claude's screen at rest after a turn whose last message is `message`, with its prompt box and hints under it. */
const claude = (...message: string[]) =>
  ["● Read(src/app.ts)", "  ⎿  Read 120 lines", "", ...message, "", "✻ Worked for 1m 3s", "", "──────────────────────── Claude · demo ─", "❯ ", "────────────────────────────────────────", "  ⏵⏵ accept edits on (shift+tab to cycle)"].join("\n");

describe("the question an agent ended its turn on", () => {
  it("is its last paragraph when it ends on a question mark", () => {
    const asked = askedAtTurnEnd(claude("● The migration is written and its tests pass.", "", "  Should I run it against the dev database now?"), "claude");
    expect(asked).toBe("The migration is written and its tests pass.\nShould I run it against the dev database now?");
  });

  it("reads a question wrapped over two lines, and one in bold", () => {
    expect(askedAtTurnEnd(claude("● Both fixes are ready. Do you want me to commit them on this branch", "  before I start on the next card?"), "claude")).toContain("before I start on the next card?");
    expect(askedAtTurnEnd(claude("● **Shall I commit?**"), "claude")).toBe("**Shall I commit?**");
  });

  it("reads choices offered under a question, and choices whose question is the paragraph above", () => {
    const offered = askedAtTurnEnd(claude("● Which way should I fix the redirect?", "  1. Patch the guard", "  2. Rewrite the redirect so that it reads", "     the session first"), "claude");
    expect(offered).toContain("Which way should I fix the redirect?");
    expect(offered).toContain("2. Rewrite the redirect");
    const above = askedAtTurnEnd(claude("● Two ways to go. Which do you prefer?", "", "  - Keep the old API", "  - Move to the new one"), "claude");
    expect(above).toContain("Which do you prefer?");
  });

  it("is none when the turn ends on a statement", () => {
    expect(askedAtTurnEnd(claude("● Done. All 42 tests pass and the build is clean."), "claude")).toBeNull();
    // A question earlier in the message, answered by what follows, is no question to the user.
    expect(askedAtTurnEnd(claude("● Why did it fail? The cache was stale.", "", "  I cleared it and the tests pass now."), "claude")).toBeNull();
  });

  it("is none for a courtesy question, which asks nothing to decide", () => {
    for (const courtesy of ["Anything else?", "Let me know if you need anything else?", "Is there anything else you'd like me to do?", "What would you like me to do next?"]) {
      expect(askedAtTurnEnd(claude("● The fix is committed.", "", `  ${courtesy}`), "claude"), courtesy).toBeNull();
    }
    // A real question beside a courtesy one still asks.
    expect(askedAtTurnEnd(claude("● The fix is committed. Should I also open the pull request? Anything else?"), "claude")).not.toBeNull();
  });

  it("is none on a screen with no message: Claude's welcome, or a turn still at work", () => {
    expect(askedAtTurnEnd(CLAUDE, "claude")).toBeNull();
    expect(askedAtTurnEnd(WORKING, "claude")).toBeNull();
    expect(askedAtTurnEnd("", "claude")).toBeNull();
  });

  it("reads Codex's last message above its prompt", () => {
    const screen = ["• I updated the parser and its tests.", "", "  Want me to also update the CLI's help text?", "", ...CODEX.split("\n").slice(2)].join("\n");
    expect(askedAtTurnEnd(screen, "codex")).toContain("Want me to also update the CLI's help text?");
  });

  it("keeps the end of a long message, where the question is", () => {
    const long = askedAtTurnEnd(claude(`● ${"The audit found many things. ".repeat(40)}`, "", "  Should I fix them all now?"), "claude")!;
    expect(long.length).toBe(MAX_ASKED);
    expect(long.startsWith("…")).toBe(true);
    expect(long.endsWith("Should I fix them all now?")).toBe(true);
  });
});
