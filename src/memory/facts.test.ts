import { describe, expect, it } from "vitest";
import { aboutOf, dayOf, daysOld, factHead, factLine, factNamed, factSpans, flat, launchNames, nameFrom, NO_SUBJECT, orderFacts, sameText, searchFacts, subjectsOf } from "./facts";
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

  it("are filed under subjects, the fullest first, then by name", () => {
    expect(subjectsOf(facts)).toEqual([
      { about: "tests", count: 2 },
      { about: NO_SUBJECT, count: 1 },
      { about: "tooling", count: 1 },
    ]);
    expect(subjectsOf([])).toEqual([]);
  });

  it("come the newest first, or the oldest first with the undated still last", () => {
    const dated = [fact("new", "", "x", "2026-12-12T10:00:00.000Z"), fact("mid", "", "x", "2026-12-10T10:00:00.000Z"), fact("old", "", "x", "2026-11-01T10:00:00.000Z"), fact("hand", "", "x", "")];
    expect(orderFacts(dated, "newest").map((f) => f.name)).toEqual(["new", "mid", "old", "hand"]);
    expect(orderFacts(dated, "oldest").map((f) => f.name)).toEqual(["old", "mid", "new", "hand"]);
    expect(dated.map((f) => f.name)).toEqual(["new", "mid", "old", "hand"]);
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

describe("what a new session reads at launch", () => {
  const plain = (name: string, text: string) => ({ name, about: "", text, at: "", by: "", version: name });

  it("lists a fact as the launch block does, each part on one line", () => {
    expect(factLine(fact("a", "tooling", "pnpm is\nbroken", "2026-12-11T14:03:22.000Z"))).toBe("- tooling: pnpm is broken (Flash, 2026-12-11)");
    expect(factLine(plain("b", "no header at all"))).toBe("- no header at all");
  });

  it("takes twenty facts at most", () => {
    const facts = Array.from({ length: 25 }, (_, index) => plain(`t${index}`, `t${index}`));
    expect([...launchNames(facts)]).toEqual(facts.slice(0, 20).map((f) => f.name));
  });

  it("takes the newest within 6,000 characters, and stops at the first that would pass them", () => {
    // Lines of 482 characters: twelve make 5,784, a thirteenth would pass 6,000.
    expect(launchNames(Array.from({ length: 14 }, (_, index) => plain(`x${index}`, "x".repeat(480)))).size).toBe(12);
    // Exactly 6,000 fits, in characters (not bytes, nor UTF-16 units): lines of 500, twelve of them; one character more does not.
    for (const letter of ["y", "é", "🦇"]) {
      const exact = Array.from({ length: 12 }, (_, index) => plain(`${letter}${index}`, letter.repeat(498)));
      expect(launchNames(exact).size).toBe(12);
      expect(launchNames([...exact.slice(0, 11), plain("over", letter.repeat(499))]).size).toBe(11);
    }
    // A smaller one after the first that does not fit is not taken.
    expect([...launchNames([plain("big", "z".repeat(5990)), plain("next", "z".repeat(100)), plain("small", "s")])]).toEqual(["big"]);
  });
});

describe("what a fact's row leads with", () => {
  it("is a short lead-in up to its colon", () => {
    expect(factHead("Example-Frontend canvas: a real double-click is click, click, dblclick. Test all three.")).toEqual({ head: "Example-Frontend canvas:", rest: " a real double-click is click, click, dblclick. Test all three." });
  });

  it("is else the first sentence, or a first line", () => {
    expect(factHead("Remi Retry reuses the tail reply row. A turn whose workflow ended is forked.")).toEqual({ head: "Remi Retry reuses the tail reply row.", rest: " A turn whose workflow ended is forked." });
    expect(factHead("Release notes\nThey come from the commit subjects")).toEqual({ head: "Release notes", rest: "\nThey come from the commit subjects" });
  });

  it("skips colons and stops inside brackets and code, and abbreviations", () => {
    expect(factHead('Template (verified: hosts refused) works with {"allow": []} too. Isolate it.')?.head).toBe('Template (verified: hosts refused) works with {"allow": []} too.');
    expect(factHead("Run `a: b` first, e.g. twice. Then go.")?.head).toBe("Run `a: b` first, e.g. twice.");
  });

  it("is nothing when the text gives none, or it would be the whole fact", () => {
    expect(factHead("Run vitest with three workers.")).toBeNull();
    expect(factHead(`${"word ".repeat(40)}and on.`)).toBeNull();
    expect(factHead(`A lead-in far too long to be one ${"word ".repeat(20)}: then the fact.`)).toBeNull();
  });
});

describe("a fact's code", () => {
  const code = (text: string) => factSpans(text).filter((span) => span.kind === "code").map((span) => span.text);

  it("is what stands between backticks, which go", () => {
    expect(factSpans("Run `cli.py migrate` now")).toEqual([
      { kind: "text", text: "Run " },
      { kind: "code", text: "cli.py migrate" },
      { kind: "text", text: " now" },
    ]);
  });

  it("is a path, a file, a constant or an identifier, without its punctuation", () => {
    expect(code("See D:/temp/figma-direct/dispatch_live.py. Start it via %LOCALAPPDATA%\\Programs, then shared/lib/api/openapi.json (by hand).")).toEqual([
      "D:/temp/figma-direct/dispatch_live.py",
      "%LOCALAPPDATA%\\Programs",
      "shared/lib/api/openapi.json",
    ]);
    expect(code("Set PYTHONUTF8=1 and KNOWN_NOTICE_CODES; fetch_history_rows reads useRemiPanelStore.currentChatId in parts.ts")).toEqual([
      "PYTHONUTF8=1",
      "KNOWN_NOTICE_CODES",
      "fetch_history_rows",
      "useRemiPanelStore.currentChatId",
      "parts.ts",
    ]);
  });

  it("is not a word with one slash, a domain or a version", () => {
    expect(code("Headless/CDP input on models.dev with Python 0.2.195, and the example project too")).toEqual([]);
  });

  it("keeps every character of the text but the backticks", () => {
    const text = "A `b` c D:/x/y.ts, (e/f/g) done.";
    expect(factSpans(text).map((span) => span.text).join("")).toBe(text.replace(/`/g, ""));
  });
});
