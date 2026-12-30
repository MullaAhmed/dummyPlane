import { describe, expect, it, vi } from "vitest";
import { cliRouted, effectiveRung, hasOwnLadder, ladderDefault, LEVELS, MODEL_CHOICES, modelLabel, readCliModel, readLadders, readLevel, readModelFor, routeLevel, withRung, writtenLadders, type Ladders } from "./router";

describe("the model router", () => {
  it("gives each level of difficulty its model", () => {
    expect(Object.fromEntries(Object.entries(LEVELS).map(([level, { model }]) => [level, model]))).toEqual({
      faible: "claude-haiku-5-5",
      moyen: "claude-sonnet-5-6",
      eleve: "claude-opus-5-6",
      extreme: "claude-fable-5-2",
    });
  });

  it("routes to the models the edit panel offers, one table for both", () => {
    expect(Object.values(LEVELS).map(({ model, modelLabel }) => ({ model, modelLabel }))).toEqual([...MODEL_CHOICES]);
  });

  it("names a Claude model of another version by its family and version, any other model as it is", () => {
    expect(modelLabel("claude-sonnet-5-6")).toBe("Sonnet 5.6");
    expect(modelLabel("claude-fable-5-1")).toBe("Fable 5.1");
    expect(modelLabel("claude-opus-5")).toBe("Opus 5");
    expect(modelLabel("sonnet")).toBe("sonnet");
    expect(modelLabel("claude-sonnet-4-20250514")).toBe("claude-sonnet-4-20250514");
    expect(modelLabel("gpt-5.6-luna")).toBe("gpt-5.6-luna");
  });

  it("reads a level as the fleet writes it, accents and case aside", () => {
    expect(readLevel("Élevé")).toBe("eleve");
    expect(readLevel("extrême")).toBe("extreme");
    expect(readLevel(" faible ")).toBe("faible");
    expect(readLevel("énorme")).toBeUndefined();
    expect(readLevel(3)).toBeUndefined();
  });

  it("keeps only the models a command line takes, never a Claude one for another CLI", () => {
    expect(readCliModel(" gpt-5.6-luna ")).toBe("gpt-5.6-luna");
    expect(readCliModel("o4[mini]")).toBe("o4[mini]");
    expect(readCliModel("team/moonshotai/kimi-k3:free")).toBe("team/moonshotai/kimi-k3:free");
    for (const bad of ["", "  ", "-m", "gpt 5", "gpt;rm", "/gpt", "a".repeat(129), "opus", "claude-haiku-5-5", 5]) expect(readCliModel(bad)).toBeUndefined();
  });

  it("takes any maker's model for Claude, which a model proxy may have, and never Claude's for another CLI", () => {
    expect(readModelFor("claude", " claude-sonnet-5-6 ")).toBe("claude-sonnet-5-6");
    expect(readModelFor("claude", "opus")).toBe("opus");
    expect(readModelFor("claude", "gpt-mini")).toBe("gpt-mini");
    expect(readModelFor("codex", "gpt-mini")).toBe("gpt-mini");
    expect(readModelFor("gemini", "claude-opus-5-6")).toBeUndefined();
    for (const bad of ["", "gpt 5", "-m", 5, null]) {
      expect(readModelFor("claude", bad)).toBeUndefined();
      expect(readModelFor("codex", bad)).toBeUndefined();
    }
  });

  it("names the default of a level: Claude's model from LEVELS, none for another CLI", () => {
    expect(ladderDefault("claude", "faible")).toBe("claude-haiku-5-5");
    expect(ladderDefault("claude", "extreme")).toBe("claude-fable-5-2");
    expect(ladderDefault("codex", "faible")).toBeUndefined();
    expect(ladderDefault("aider", "extreme")).toBeUndefined();
  });
});

describe("the ladders the user sets", () => {
  it("keeps another maker's model on Claude's ladder, as it was saved: the user's model proxy may have it", () => {
    const stored = { claude: { faible: "team/moonshotai/kimi-k3:free" } };
    expect(readLadders(stored)).toEqual({ claude: { faible: { agent: "claude", model: "team/moonshotai/kimi-k3:free" } } });
    expect(writtenLadders(readLadders(stored))).toEqual(stored);
  });

  const V070 = { codex: { faible: "gpt-mini", eleve: "gpt-big" }, gemini: { moyen: "gemini-x" } };
  const MIXED = {
    claude: { extreme: { agent: "codex", model: "gpt-x" }, faible: "claude-sonnet-5-6" },
    codex: { eleve: { agent: "claude", model: "claude-fable-5-2" }, moyen: { agent: "gemini" } },
  };

  it("reads the v0.7.0 shape unchanged, a text as a model of the ladder's own CLI, and writes it back as it was", () => {
    expect(readLadders(V070)).toEqual({
      codex: { faible: { agent: "codex", model: "gpt-mini" }, eleve: { agent: "codex", model: "gpt-big" } },
      gemini: { moyen: { agent: "gemini", model: "gemini-x" } },
    });
    expect(writtenLadders(readLadders(V070))).toEqual(V070);
  });

  it("reads a rung on another agent whole, and writes a rung on its own CLI as a text, the others as objects", () => {
    expect(readLadders(MIXED)).toEqual({
      claude: { extreme: { agent: "codex", model: "gpt-x" }, faible: { agent: "claude", model: "claude-sonnet-5-6" } },
      codex: { eleve: { agent: "claude", model: "claude-fable-5-2" }, moyen: { agent: "gemini" } },
    });
    const written = writtenLadders(readLadders(MIXED));
    expect(written).toEqual(MIXED);
    expect(written.claude.faible).toBe("claude-sonnet-5-6");
    expect(written.claude.extreme).toEqual({ agent: "codex", model: "gpt-x" });
  });

  it("reads an empty model as none: the agent's default", () => {
    expect(readLadders({ claude: { extreme: { agent: "codex", model: null }, faible: { agent: "gemini", model: "" } } })).toEqual({
      claude: { extreme: { agent: "codex" }, faible: { agent: "gemini" } },
    });
  });

  it.each([
    ["a Claude name on Codex's own ladder", { codex: { faible: "claude-haiku-5-5" } }],
    ["a Claude alias on Codex's own ladder", { codex: { faible: "opus" } }],
    ["a name no command line takes on Claude's ladder", { claude: { faible: "gpt mini" } }],
    ["an unknown agent", { claude: { extreme: { agent: "aider", model: "x" } } }],
    ["a CLI with no ladder", { aider: { faible: "g" } }],
    ["a bad model id", { codex: { faible: "gpt 5", moyen: { agent: "codex", model: "gpt;rm" } } }],
    ["a Claude name sent to another agent", { claude: { extreme: { agent: "codex", model: "claude-opus-5-6" } } }],
    ["an unknown level", { codex: { huge: "gpt-x" }, claude: { autre: { agent: "codex", model: "gpt-x" } } }],
    ["Claude's own default model for its level", { claude: { eleve: "claude-opus-5-6" } }],
    ["Claude's own default model, as an object", { claude: { extreme: { agent: "claude", model: "claude-fable-5-2" }, faible: { agent: "claude" } } }],
    ["a ladder that is no map", { codex: "gpt", claude: ["claude-sonnet-5-6"] }],
    ["no map at all", null],
    ["a list", [V070]],
    ["a text", "gpt-mini"],
  ])("drops %s", (_name, raw) => {
    expect(readLadders(raw)).toEqual({});
  });

  it("keeps the bare agent on another tool's own ladder, and writes it back", () => {
    const ladders = readLadders({ codex: { faible: { agent: "codex" } } });
    expect(ladders).toEqual({ codex: { faible: { agent: "codex" } } });
    expect(writtenLadders(ladders)).toEqual({ codex: { faible: { agent: "codex" } } });
  });

  it("keeps what is readable beside what is dropped", () => {
    expect(readLadders({ codex: { faible: "gpt-mini", moyen: "bad model", eleve: "claude-opus-5-6" }, claude: { eleve: "claude-opus-5-6", extreme: { agent: "codex" } } })).toEqual({
      codex: { faible: { agent: "codex", model: "gpt-mini" } },
      claude: { extreme: { agent: "codex" } },
    });
  });

  it("sets and clears a rung without touching the ladders it was given", () => {
    const base: Ladders = { codex: { faible: { agent: "codex", model: "gpt-mini" } } };
    const sent = withRung(base, "claude", "extreme", { agent: "codex", model: "gpt-x" });
    expect(sent).toEqual({ ...base, claude: { extreme: { agent: "codex", model: "gpt-x" } } });
    expect(base).toEqual({ codex: { faible: { agent: "codex", model: "gpt-mini" } } });
    // A rung that says only the default, or none, clears it; the last rung of a ladder takes the ladder with it.
    expect(withRung(sent, "claude", "extreme", { agent: "claude", model: "claude-fable-5-2" })).toEqual(base);
    expect(withRung(sent, "claude", "extreme", undefined)).toEqual(base);
    // On another ladder the bare agent says "its own default, not the shared model": kept.
    expect(withRung(base, "codex", "faible", { agent: "codex" })).toEqual({ codex: { faible: { agent: "codex" } } });
  });
});

describe("routing a level", () => {
  const SEND_EXTREME: Ladders = { claude: { extreme: { agent: "codex", model: "gpt-x" } } };

  it("gives Claude's work Claude's model for the level, and has a tool with no rung stored follow it", () => {
    expect(routeLevel("claude", "faible", {})).toEqual({ agent: "claude", model: "claude-haiku-5-5" });
    expect(routeLevel("claude", "extreme", {})).toEqual({ agent: "claude", model: "claude-fable-5-2" });
    expect(routeLevel("codex", "extreme", {})).toEqual({ agent: "claude", model: "claude-fable-5-2" });
    // The shared rung names a tool's model: that tool's work takes it.
    expect(routeLevel("codex", "extreme", SEND_EXTREME, { fixed: true })).toEqual({ agent: "codex", model: "gpt-x" });
    expect(routeLevel("gemini", "extreme", SEND_EXTREME)).toEqual({ agent: "codex", model: "gpt-x" });
    expect(hasOwnLadder("codex", SEND_EXTREME)).toBe(false);
    expect(effectiveRung("codex", "extreme", SEND_EXTREME)).toEqual({ agent: "codex", model: "gpt-x" });
  });

  it("keeps work that cannot change tool, or whose tool is missing, on its own default, saying so only for a level the person set", () => {
    // A mere default set aside: nothing to tell.
    expect(routeLevel("codex", "eleve", {}, { fixed: true })).toEqual({ agent: "codex", model: undefined });
    expect(routeLevel("codex", "eleve", {}, { canRun: () => false })).toEqual({ agent: "codex", model: undefined });
    const set: Ladders = { claude: { eleve: { agent: "claude", model: "claude-sonnet-5-6" } } };
    expect(routeLevel("codex", "eleve", set, { fixed: true }).fell).toEqual({ rung: { agent: "claude", model: "claude-sonnet-5-6" }, why: "fixed" });
    expect(routeLevel("codex", "eleve", set, { canRun: () => false }).fell?.why).toBe("missing");
  });

  it("leaves a tool with any rung stored its own ladder, as a saved setup had it", () => {
    const old = readLadders({ codex: { faible: "gpt-mini" } });
    expect(hasOwnLadder("codex", old)).toBe(true);
    expect(routeLevel("codex", "faible", old)).toEqual({ agent: "codex", model: "gpt-mini" });
    expect(routeLevel("codex", "extreme", old)).toEqual({ agent: "codex", model: undefined });
    expect(routeLevel("gemini", "extreme", old)).toEqual({ agent: "claude", model: "claude-fable-5-2" });
  });

  it("takes a model of the work's own CLI the ladder names, and the default on the other levels", () => {
    const ladders: Ladders = { codex: { faible: { agent: "codex", model: "gpt-mini" } }, claude: { moyen: { agent: "claude", model: "claude-haiku-5-5" } } };
    expect(routeLevel("codex", "faible", ladders)).toEqual({ agent: "codex", model: "gpt-mini" });
    expect(routeLevel("codex", "eleve", ladders).model).toBeUndefined();
    expect(routeLevel("claude", "moyen", ladders)).toEqual({ agent: "claude", model: "claude-haiku-5-5" });
    expect(routeLevel("claude", "faible", ladders)).toEqual({ agent: "claude", model: "claude-haiku-5-5" });
    // Even where the work keeps its CLI: it does not cross.
    expect(routeLevel("codex", "faible", ladders, { fixed: true, canRun: () => false })).toEqual({ agent: "codex", model: "gpt-mini" });
  });

  it("sends the work to another agent a rung names, on the model the rung names", () => {
    expect(routeLevel("claude", "extreme", SEND_EXTREME)).toEqual({ agent: "codex", model: "gpt-x" });
    expect(routeLevel("claude", "eleve", SEND_EXTREME)).toEqual({ agent: "claude", model: "claude-opus-5-6" });
    expect(routeLevel("claude", "extreme", SEND_EXTREME, { canRun: (agent) => agent === "codex" })).toEqual({ agent: "codex", model: "gpt-x" });
    // The rung names no model: the agent's default; a rung to Claude with none: Claude's model for that level.
    expect(routeLevel("claude", "extreme", { claude: { extreme: { agent: "codex" } } })).toEqual({ agent: "codex", model: undefined });
    expect(routeLevel("codex", "eleve", { codex: { eleve: { agent: "claude" } } })).toEqual({ agent: "claude", model: "claude-opus-5-6" });
    expect(routeLevel("codex", "faible", { codex: { faible: { agent: "claude" } } })).toEqual({ agent: "claude", model: "claude-haiku-5-5" });
    expect(routeLevel("codex", "extreme", { codex: { extreme: { agent: "claude", model: "claude-opus-5-6" } } })).toEqual({ agent: "claude", model: "claude-opus-5-6" });
  });

  it("keeps work that cannot change CLI on its own default for the level, and says the rung it set aside", () => {
    const routed = routeLevel("claude", "extreme", SEND_EXTREME, { fixed: true });
    expect(routed.agent).toBe("claude");
    expect(routed.model).toBe("claude-fable-5-2");
    expect(routed.fell).toEqual({ rung: { agent: "codex", model: "gpt-x" }, why: "fixed" });
  });

  it("falls back, as missing, when the agent cannot take the work here", () => {
    const canRun = vi.fn(() => false);
    const routed = routeLevel("claude", "extreme", SEND_EXTREME, { canRun });
    expect(canRun).toHaveBeenCalledWith("codex");
    expect(routed).toEqual({ agent: "claude", model: "claude-fable-5-2", fell: { rung: { agent: "codex", model: "gpt-x" }, why: "missing" } });
    // A fixed work is told so first, not that the agent is missing.
    expect(routeLevel("claude", "extreme", SEND_EXTREME, { fixed: true, canRun }).fell?.why).toBe("fixed");
    // Another CLI's work falls back to that CLI's own default.
    const codex = routeLevel("codex", "eleve", { codex: { eleve: { agent: "claude", model: "claude-opus-5-6" } } }, { canRun });
    expect(codex.agent).toBe("codex");
    expect(codex.model).toBeUndefined();
    expect(codex.fell).toEqual({ rung: { agent: "claude", model: "claude-opus-5-6" }, why: "missing" });
  });

  it("falls back, as unlisted, when the CLI no longer lists the model: on its own ladder and across", () => {
    const listed = vi.fn(() => false);
    // On its own ladder.
    const own = routeLevel("codex", "faible", { codex: { faible: { agent: "codex", model: "gpt-mini" } } }, { listed });
    expect(listed).toHaveBeenCalledWith("codex", "gpt-mini");
    expect(own.agent).toBe("codex");
    expect(own.model).toBeUndefined();
    expect(own.fell).toEqual({ rung: { agent: "codex", model: "gpt-mini" }, why: "unlisted" });
    // Across: back to the work's own CLI, on its default for the level.
    expect(routeLevel("claude", "extreme", SEND_EXTREME, { listed })).toEqual({
      agent: "claude",
      model: "claude-fable-5-2",
      fell: { rung: { agent: "codex", model: "gpt-x" }, why: "unlisted" },
    });
    expect(listed).toHaveBeenLastCalledWith("codex", "gpt-x");
  });

  it("takes the model when the list is not known, or lists it, or the rung names none to check", () => {
    expect(routeLevel("claude", "extreme", SEND_EXTREME, { listed: () => undefined })).toEqual({ agent: "codex", model: "gpt-x" });
    expect(routeLevel("claude", "extreme", SEND_EXTREME, { listed: () => true })).toEqual({ agent: "codex", model: "gpt-x" });
    expect(routeLevel("codex", "faible", { codex: { faible: { agent: "codex", model: "gpt-mini" } } }, { listed: () => undefined })).toEqual({ agent: "codex", model: "gpt-mini" });
    const listed = vi.fn(() => false);
    expect(routeLevel("claude", "extreme", { claude: { extreme: { agent: "codex" } } }, { listed }).agent).toBe("codex");
    expect(listed).not.toHaveBeenCalled();
  });

  it("gives a CLI with no ladder no model, whatever the ladders say", () => {
    const routed = routeLevel("aider", "faible", { codex: { faible: { agent: "codex", model: "gpt-mini" } }, claude: SEND_EXTREME.claude });
    expect(routed).toEqual({ agent: "aider" });
    expect("model" in routed).toBe(false);
    expect(routeLevel("ollama", "extreme", SEND_EXTREME, { fixed: true, canRun: () => false, listed: () => false })).toEqual({ agent: "ollama" });
  });
});

describe("whether a CLI is routed", () => {
  it("is always, for Claude", () => {
    expect(cliRouted("claude", {})).toBe(true);
    expect(cliRouted("claude", { claude: { extreme: { agent: "codex", model: "gpt-x" } } })).toBe(true);
  });

  it("is, for another CLI, once its ladder names a model of its own, and not for a rung that only crosses", () => {
    expect(cliRouted("codex", {})).toBe(false);
    expect(cliRouted("codex", { codex: { faible: { agent: "claude" }, eleve: { agent: "gemini", model: "gemini-x" } } })).toBe(false);
    expect(cliRouted("codex", { codex: { faible: { agent: "codex", model: "gpt-mini" } } })).toBe(true);
    expect(cliRouted("codex", readLadders({ codex: { faible: "gpt-mini", eleve: "gpt-big" } }))).toBe(true);
    // Another CLI's ladder says nothing of this one's.
    expect(cliRouted("codex", { gemini: { faible: { agent: "gemini", model: "gemini-x" } } })).toBe(false);
    expect(cliRouted("aider", { codex: { faible: { agent: "codex", model: "gpt-mini" } } })).toBe(false);
  });
});
