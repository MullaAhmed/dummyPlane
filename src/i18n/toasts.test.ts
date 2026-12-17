import { describe, expect, it } from "vitest";
import type { ChangeLine } from "@/agents/changeLine";
import { editMessages } from "@/mcp/editMessages";
import { memoryToolMessages } from "@/mcp/memoryMessages";
import { sourceFiles } from "@/theme/cssBlocks";
import { messages } from "./index";

// The toasts are read in a glance (docs/design-system.md, Alerts): these rules keep them that way.

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const isLine = (value: unknown): value is ChangeLine => typeof value === "object" && value !== null && "what" in value && "did" in value;

/** Each change message with plain names in every place: the words left are the app's own. */
function changeLines(): [string, ChangeLine][] {
  // `groupUpdated` takes its words ready made (`groupEdits`): they are read on their own below.
  const { groupUpdated: _edits, ...change } = messages(editMessages).change;
  const tables = { ...change, ...messages(memoryToolMessages).write.change } as unknown as Record<string, (...args: unknown[]) => unknown>;
  return Object.entries(tables).flatMap(([name, make]) => {
    const line = make("Batman", "Login", "Done", "Docs", "Sprint");
    return isLine(line) ? [[name, line] as [string, ChangeLine]] : [];
  });
}

describe("an agent's change in a toast", () => {
  it("names the thing alone and says what was done in a few words: no quotes, no advice, no sentence", () => {
    const lines = changeLines();
    expect(lines.length).toBeGreaterThan(30);
    for (const [name, { who, what, did }] of lines) {
      expect(who, name).toBe("Batman");
      expect(what, name).not.toMatch(/["“”]/);
      expect(did, name).not.toMatch(/["“”]|\.$|!|Undo|session/);
      // It follows the agent's name ("Thor · moved to Done"): no capital, and short enough to stand beside Show and Undo.
      expect(did, name).toMatch(/^[a-z]/);
      expect(words(did), `${name}: ${did}`).toBeLessThanOrEqual(9);
    }
  });

  it("says what became of a group in the same few words", () => {
    const { groupEdits } = messages(editMessages);
    expect(groupEdits("Team", [], [], false)).toBe("renamed it, was Team");
    expect(groupEdits(null, ["Robin"], [], false)).toBe("added Robin");
    expect(groupEdits(null, ["Robin", "Alfred"], ["Joker"], true)).toBe("added 2 members, took out Joker, the group is gone");
  });
});

describe("a toast's mark", () => {
  it("is on every toast: a plain toast( gives its own icon, the others wear their tone's", () => {
    for (const [file, text] of Object.entries(sourceFiles())) {
      if (!/\.tsx?$/.test(file)) continue;
      for (const match of text.matchAll(/(?<![.\w])toast\(/g)) {
        const call = text.slice(match.index, match.index + 900);
        if (/^toast\((?:text\(\)|undefined)?\)/.test(call)) continue;
        expect(call, `${file}: a toast with no mark`).toMatch(/\bicon\b/);
      }
    }
  });
});
