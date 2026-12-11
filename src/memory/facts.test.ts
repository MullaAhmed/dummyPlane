import { describe, expect, it } from "vitest";
import { aboutOf, dayOf, daysOld, factNamed, flat, groupFacts, nameFrom, NO_SUBJECT, sameText, searchFacts } from "./facts";
import type { Fact } from "./ipc";

const fact = (name: string, about: string, text: string, at = "2026-12-11T10:00:00.000Z", by = "Flash"): Fact => ({ name, about, text, at, by, version: `v:${name}` });

describe("a fact's text", () => {
  it("goes on one line: line breaks and control characters become one space", () => {
    expect(flat("  the pnpm\r\n\r\nshim\tis\u0007 broken  ")).toBe("the pnpm shim is broken");
  });

  it("is the same fact whatever its case and spacing", () => {
    expect(sameText("The shim is  broken", "the shim\nis broken")).toBe(true);
    expect(sameText("The shim is broken", "The shim was broken")).toBe(false);
  });
});

describe("a fact's subject", () => {
  it("is filed lowercase, on one line, and under general when none is given", () => {
    expect(aboutOf("  Tooling\n")).toBe("tooling");
    expect(aboutOf("")).toBe(NO_SUBJECT);
    expect(aboutOf("   ")).toBe(NO_SUBJECT);
  });

  it("is cut to forty characters, counted as characters", () => {
    expect([...aboutOf("é".repeat(60))]).toHaveLength(40);
  });
});

describe("a new fact's name", () => {
  it("is made of its first words, in letters, digits and hyphens", () => {
    expect(nameFrom("The pnpm shim on this PC is broken: run tsc through node.", [])).toBe("the-pnpm-shim-on-this-pc");
    expect(nameFrom("Codex était plus rapide (×2) sur les tests PTY", [])).toBe("codex-etait-plus-rapide-2-sur");
  });

  it("never takes a name in use, whatever its case", () => {
    expect(nameFrom("Vitest needs three workers", ["Vitest-Needs-Three-Workers"])).toBe("vitest-needs-three-workers-2");
    expect(nameFrom("Vitest needs three workers", ["vitest-needs-three-workers", "vitest-needs-three-workers-2"])).toBe("vitest-needs-three-workers-3");
  });

  it("is still a file name when the text gives none, or a device's", () => {
    expect(nameFrom("…!?", [])).toBe("fact");
    expect(nameFrom("NUL", [])).toBe("fact-nul");
  });

  it("stays short for a long first word", () => {
    expect(nameFrom("x".repeat(200), []).length).toBeLessThanOrEqual(48);
  });
});

describe("the facts, as the tab shows them", () => {
  const facts = [fact("b", "tests", "Vitest needs three workers"), fact("a", "Tooling", "The pnpm shim is broken"), fact("c", "tests", "Snapshots are rewritten by a full run"), fact("d", "", "Nothing to file under")];

  it("are grouped by subject, each where its newest fact stands", () => {
    expect(groupFacts(facts).map((group) => [group.about, group.facts.map((f) => f.name)])).toEqual([
      ["tests", ["b", "c"]],
      ["tooling", ["a"]],
      [NO_SUBJECT, ["d"]],
    ]);
  });

  it("are searched by every word, in the text, the subject, the author and the name", () => {
    expect(searchFacts(facts, "").map((f) => f.name)).toEqual(["b", "a", "c", "d"]);
    expect(searchFacts(facts, "tests vitest").map((f) => f.name)).toEqual(["b"]);
    expect(searchFacts(facts, "FLASH shim").map((f) => f.name)).toEqual(["a"]);
    expect(searchFacts(facts, "nowhere")).toEqual([]);
  });

  it("are found by name whatever its case", () => {
    expect(factNamed(facts, " A ")?.text).toBe("The pnpm shim is broken");
    expect(factNamed(facts, "z")).toBeUndefined();
  });
});

describe("a fact's day and age", () => {
  it("shows the day of a timestamp, and what is no date as it is", () => {
    expect(dayOf("2026-12-11T10:00:00.000Z")).toBe("2026-12-11");
    expect(dayOf("last week")).toBe("last week");
    expect(dayOf("")).toBe("");
  });

  it("counts whole days, and none for what is no date", () => {
    const now = Date.parse("2026-12-11T10:00:00.000Z");
    expect(daysOld("2026-09-01T10:00:00.000Z", now)).toBe(101);
    expect(daysOld("2026-12-11T09:00:00.000Z", now)).toBe(0);
    expect(daysOld("2027-01-01T00:00:00.000Z", now)).toBe(0);
    expect(daysOld("", now)).toBeNull();
  });
});
