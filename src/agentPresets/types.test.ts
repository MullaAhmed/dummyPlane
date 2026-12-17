import { describe, expect, it } from "vitest";
import { MAX_DESCRIPTION, presetPurpose, readAgentPreset, readProjectPresets, type AgentPreset } from "./types";

/** What a preset is for (`presetPurpose`) and how a stored description is read back (`readAgentPreset`). */

const stored = (patch: Record<string, unknown> = {}) => ({ id: "p1", name: "Frontend", agent: "claude", instructions: "", ...patch });

describe("presetPurpose", () => {
  const purpose = (patch: Partial<Pick<AgentPreset, "description" | "instructions">> = {}) => presetPurpose({ instructions: "", ...patch });

  it("is the description when there is one, over the instructions", () => {
    expect(purpose({ description: "Reviews the page at three sizes", instructions: "# Something else\nBe brief" })).toBe("Reviews the page at three sizes");
  });

  it("trims the description", () => {
    expect(purpose({ description: "  Reviews pages \n" })).toBe("Reviews pages");
  });

  it("falls back to the instructions when the description is empty, blank or absent", () => {
    const instructions = "Shoot each page.";
    expect(purpose({ description: "", instructions })).toBe("Shoot each page.");
    expect(purpose({ description: "  \n\t ", instructions })).toBe("Shoot each page.");
    expect(purpose({ description: undefined, instructions })).toBe("Shoot each page.");
    expect(purpose({ instructions })).toBe("Shoot each page.");
  });

  it("is the first line of the instructions that says something, blank lines skipped, either line ending", () => {
    expect(purpose({ instructions: "\n  \n\nShoot each page.\nThen report." })).toBe("Shoot each page.");
    expect(purpose({ instructions: "\r\n\r\nShoot each page.\r\nThen report." })).toBe("Shoot each page.");
  });

  it.each([
    ["# Frontend reviewer", "Frontend reviewer"],
    ["### Deep heading", "Deep heading"],
    ["- A bullet", "A bullet"],
    ["* Another bullet", "Another bullet"],
    ["1. A numbered line", "A numbered line"],
    ["12) A numbered line", "A numbered line"],
    ["   ## Indented heading", "Indented heading"],
  ])("takes the leading marker off %j", (line, expected) => {
    expect(purpose({ instructions: `${line}\nsecond line` })).toBe(expected);
  });

  it("keeps what only looks like a marker, with no space after it", () => {
    expect(purpose({ instructions: "#hashtag first" })).toBe("#hashtag first");
    expect(purpose({ instructions: "-5 degrees is cold" })).toBe("-5 degrees is cold");
    expect(purpose({ instructions: "1.5 times faster" })).toBe("1.5 times faster");
  });

  it("takes one marker off, not a second behind it", () => {
    expect(purpose({ instructions: "- # Heading in a bullet" })).toBe("# Heading in a bullet");
  });

  it("collapses the whitespace inside the line to single spaces", () => {
    expect(purpose({ instructions: "#   Reviews\tthe   page \u00a0 at  sizes   " })).toBe("Reviews the page at sizes");
  });

  it("is empty with no description and no instructions that say anything", () => {
    expect(purpose()).toBe("");
    expect(purpose({ instructions: "" })).toBe("");
    expect(purpose({ instructions: " \n\t\n  " })).toBe("");
  });
});

describe("readAgentPreset's description", () => {
  it("keeps a description, trimmed", () => {
    expect(readAgentPreset(stored({ description: "  Reviews the page  " }))?.description).toBe("Reviews the page");
  });

  it("collapses inner whitespace and newlines to one space: it is one line", () => {
    expect(readAgentPreset(stored({ description: "Reviews\nthe page\r\n\r\nat\t\tthree   sizes" }))?.description).toBe("Reviews the page at three sizes");
  });

  it(`cuts it at ${MAX_DESCRIPTION} characters, and keeps one of exactly that length whole`, () => {
    expect(MAX_DESCRIPTION).toBe(200);
    const exact = "a".repeat(MAX_DESCRIPTION);
    expect(readAgentPreset(stored({ description: exact }))?.description).toBe(exact);
    expect(readAgentPreset(stored({ description: `${exact}bcd` }))?.description).toBe(exact);
    expect(readAgentPreset(stored({ description: "x".repeat(5000) }))?.description).toHaveLength(MAX_DESCRIPTION);
  });

  it("measures the cut after the collapse, so a spread-out text keeps its words", () => {
    const spread = `${"word\n\n\n\n".repeat(60)}`;
    const read = readAgentPreset(stored({ description: spread }))!.description!;
    expect(read.startsWith("word word word")).toBe(true);
    expect(read.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
    expect(read).not.toMatch(/\s{2,}/);
  });

  it.each<[string, unknown]>([
    ["an empty string", ""],
    ["a blank one", "  \n\t "],
    ["a number", 5],
    ["null", null],
    ["a list", ["Reviews"]],
    ["an object", { text: "Reviews" }],
    ["a boolean", true],
  ])("leaves no key at all for %s", (_what, description) => {
    const read = readAgentPreset(stored({ description }))!;
    expect("description" in read).toBe(false);
    expect(Object.keys(read)).not.toContain("description");
  });

  it("leaves no key for a preset saved before the field existed, and reads it back unchanged", () => {
    const old = readAgentPreset(stored({ model: "opus", skills: ["a"], instructions: "Go." }))!;
    expect("description" in old).toBe(false);
    // Read again, as a save then a read does: the same preset, still with no key.
    const again = readAgentPreset(JSON.parse(JSON.stringify(old)))!;
    expect(again).toEqual(old);
    expect(JSON.stringify(again)).toBe(JSON.stringify(old));
    expect(JSON.stringify(old)).not.toContain("description");
  });

  it("round trips a description through a save and a read", () => {
    const first = readAgentPreset(stored({ description: "Reviews the page" }))!;
    expect(readAgentPreset(JSON.parse(JSON.stringify(first)))).toEqual(first);
  });

  it("is kept by the project's read, and a preset without one stays without", () => {
    const { value, leftOut } = readProjectPresets({
      presets: [stored({ id: "a", name: "Alpha", description: "Says hello" }), stored({ id: "b", name: "Beta" })],
      defaultId: null,
      subagentDefaultId: null,
    });
    expect(leftOut).toBe("none");
    expect(value.presets[0].description).toBe("Says hello");
    expect("description" in value.presets[1]).toBe(false);
  });
});
