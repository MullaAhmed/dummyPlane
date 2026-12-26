import { describe, expect, it } from "vitest";
import { familyUnder, inFamilyOrder } from "./families";

const g = (id: string) => ({ id });
const row = (id: string, group: string | null, activeOrderKey: string | null = null) => ({ id, group: group ? g(group) : null, activeOrderKey });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("a family of agents in the client's list", () => {
  it("lists the parent first, then each sub-agent followed by its own, in the places the page gave the group", () => {
    // The page's order: oldest first. Boss spawned Quill, then Wren; Quill spawned Moss after Wren was made.
    const rows = [row("other", null), row("boss", "m"), row("quill", "m"), row("wren", "m"), row("moss", "m"), row("last", null)];
    const parents = new Map([["quill", "boss"], ["wren", "boss"], ["moss", "quill"]]);
    expect(ids(inFamilyOrder(rows, parents))).toEqual(["other", "boss", "quill", "moss", "wren", "last"]);
  });

  it("keeps each family together where one group holds several", () => {
    const rows = [row("a", "m"), row("b", "m"), row("a1", "m"), row("b1", "m"), row("a2", "m")];
    const parents = new Map([["a1", "a"], ["a2", "a"], ["b1", "b"]]);
    expect(ids(inFamilyOrder(rows, parents))).toEqual(["a", "a1", "a2", "b", "b1"]);
  });

  it("keeps an order the person made by dragging", () => {
    const rows = [row("wren", "m", "a1"), row("boss", "m"), row("quill", "m")];
    const parents = new Map([["quill", "boss"], ["wren", "boss"]]);
    expect(ids(inFamilyOrder(rows, parents))).toEqual(["wren", "boss", "quill"]);
  });

  it("keeps the open sub-agents of a closed parent, in their own order", () => {
    // The parent's card was closed: it is not listed, so its sub-agents stand as roots.
    const rows = [row("quill", "m"), row("moss", "m"), row("wren", "m")];
    const parents = new Map([["quill", "boss"], ["wren", "boss"], ["moss", "quill"]]);
    expect(ids(inFamilyOrder(rows, parents))).toEqual(["quill", "moss", "wren"]);
  });
});

describe("the sub-agents under a thread, for the page's Subagents panel", () => {
  const parents = new Map([["moss", "quill"], ["quill", "boss"], ["wren", "boss"], ["other", "else"]]);

  it("are those it spawned and theirs, each with the one that spawned it", () => {
    expect(familyUnder("boss", parents)).toEqual([["quill", "boss"], ["wren", "boss"], ["moss", "quill"]]);
    expect(familyUnder("quill", parents)).toEqual([["moss", "quill"]]);
    expect(familyUnder("wren", parents)).toEqual([]);
  });

  it("end where a loop of parents would go round", () => {
    expect(familyUnder("a", new Map([["a", "b"], ["b", "a"]]))).toEqual([["b", "a"]]);
  });
});
