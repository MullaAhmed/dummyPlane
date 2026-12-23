import { describe, expect, it } from "vitest";
import { askedWords, endsOnQuestion } from "./asksPerson";

describe("endsOnQuestion: the last paragraph of a top agent's last message asks the person", () => {
  const asks: [string, string][] = [
    ["a plain question at the end", "Done. Want me to push it?"],
    ["a question then its options", "Should I use A or B?\n\n- A: fast\n- B: safe"],
    ["a numbered list of options", "Two ways out. Which do you prefer?\n\n1. Keep it\n2. Drop it"],
    ["a bold lead-in", "Built and tested.\n\n**Your call:** keep or drop the old flag?"],
    ["a question with a note after it", "Proceed with option 2? (yes/no)"],
    ["a question in bold", "**Which one?**"],
    ["a question before a last status line in the same paragraph", "Shall I merge? I will wait here."],
    ["let me know whether", "Ready to land. Let me know whether to merge."],
    ["tell me which", "Both pass. Tell me which you want."],
    ["please confirm", "The branch is ready.\n\nPlease confirm before I delete the old one."],
    ["waiting for your go-ahead", "Plan written. Waiting for your go-ahead."],
    ["I need you to", "I need you to sign in to GitHub first."],
    ["a short one", "Push?"],
    ["CRLF lines", "Done.\r\n\r\nWant me to push it?\r\n"],
  ];
  for (const [name, text] of asks) it(`asks: ${name}`, () => expect(endsOnQuestion(text)).not.toBeNull());

  const quiet: [string, string][] = [
    ["a status report", "## Status\nDone.\n\nNext: I'll run the suite."],
    ["a question mark in code", "```ts\nconst y = a?.b ?? c;\nif (x?) y\n```"],
    ["a question mark in inline code", "I fixed `x?.y` in the parser."],
    ["a quoted question", 'The test asks "is it ready?" and passes.'],
    ["a curly-quoted question", "The prompt reads \u201cAre you sure?\u201d now."],
    ["a rhetorical question answered", "Why did it fail? Because the path was wrong. Fixed now."],
    ["a stock closer", "All tests pass. Anything else?"],
    ["a closer that offers help", "Committed as 1a2b3c.\n\nLet me know if you have any questions."],
    ["need anything else", "Done. Need anything else?"],
    ["a question in an earlier paragraph", "Should I do X?\n\nI went with X. Running the tests now."],
    ["a quoted block", "> Is it done?\n\nYes, it is done."],
    ["a URL with a query", "See https://example.com/search?q=1 for the log."],
    ["a heading that asks", "## What changed?\n\nThe parser and its tests."],
    ["a table cell", "| case | ok? |\n| --- | --- |\n| a | yes |"],
    ["nothing", ""],
    ["only code", "```\nwhy?\n```"],
  ];
  for (const [name, text] of quiet) it(`quiet: ${name}`, () => expect(endsOnQuestion(text)).toBeNull());

  it("reads a question wrapped over lines, as a terminal's screen shows it", () => {
    expect(endsOnQuestion("Both branches pass. Should I merge the\n  first one into main and delete the\n  second?")).toBe("Should I merge the first one into main and delete the second?");
  });

  it("gives the asking sentence itself, markdown gone", () => {
    expect(endsOnQuestion("Built.\n\n**Your call:** keep or drop the old flag?")).toBe("Your call: keep or drop the old flag?");
    expect(endsOnQuestion("Should I use A or B?\n\n- A\n- B")).toBe("Should I use A or B?");
  });
});

describe("askedWords: the first words of a question for a notification", () => {
  it("keeps a short question whole", () => expect(askedWords("Want me to push it?")).toBe("Want me to push it?"));
  it("cuts a long one on a word", () => {
    const words = askedWords("Should I rename every module under src/agents to the new naming scheme and update the imports too?");
    expect(words.length).toBeLessThanOrEqual(61);
    expect(words.endsWith("…")).toBe(true);
    expect(words).not.toMatch(/\s…$/);
  });
  it("never shows a secret-looking token", () => {
    expect(askedWords("Is the key sk-ant-REDACTEDREDACTEDREDACTED1234 right?")).not.toContain("REDACTED");
    expect(askedWords("Use token ghp_abcdefghijklmnopqrstuvwxyz0123?")).not.toContain("ghp_");
  });
  it("never shows a command", () => expect(askedWords("Shall I run `rm -rf build` now?")).not.toContain("rm -rf"));
  it("is one line", () => expect(askedWords("Merge\nnow?")).toBe("Merge now?"));
});
