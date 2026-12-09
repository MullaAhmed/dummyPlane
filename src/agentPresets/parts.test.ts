import { describe, expect, it } from "vitest";
import { AGENT_IDS } from "@/ipc/pty";
import { can } from "@/agents/capabilities";
import { PRESET_PARTS, presetLacks, presetTakes } from "./parts";
import { PRESET_AGENTS } from "./types";

describe("the parts of a preset a CLI takes", () => {
  it("are the ones whose cells are built: Claude takes them all, Codex all but Claude's own files", () => {
    expect(presetLacks("claude")).toEqual([]);
    expect(presetLacks("codex").map((l) => l.part)).toEqual(["agents", "carried"]);
    for (const part of PRESET_PARTS.filter((p) => p !== "agents" && p !== "carried")) expect(presetTakes("codex", part), part).toBe(true);
  });

  it("are a model and a permission on Gemini (its effort is its settings' only), and a model, an effort and a permission on Grok Build", () => {
    expect(PRESET_PARTS.filter((p) => presetTakes("gemini", p))).toEqual(["model", "permission", "instructions"]);
    expect(PRESET_PARTS.filter((p) => presetTakes("grok", p))).toEqual(["model", "effort", "permission"]);
    expect(presetLacks("gemini").find((l) => l.part === "effort")?.why).toBe("set in Gemini's settings only");
    // Not built yet: no reason, "not yet" is said for it; a limit gives its own.
    expect(presetLacks("grok").find((l) => l.part === "instructions")?.why).toBeNull();
    expect(presetLacks("grok").find((l) => l.part === "skills")?.why).toMatch(/no per-launch switch/);
  });

  it("follow the capability table: a part is taken exactly where its cell is built", () => {
    for (const agent of AGENT_IDS) {
      expect(presetTakes(agent, "model"), agent).toBe(can(agent, "model"));
      expect(presetTakes(agent, "instructions"), agent).toBe(can(agent, "instructions"));
      for (const part of ["skills", "plugins", "mcp"] as const) expect(presetTakes(agent, part), `${agent} ${part}`).toBe(can(agent, "extras"));
    }
  });

  it("are all lacking on a CLI with no presets, and every CLI with presets takes at least one", () => {
    expect(PRESET_AGENTS).toEqual(["claude", "codex", "gemini", "grok"]);
    for (const agent of PRESET_AGENTS) expect(presetLacks(agent).length, agent).toBeLessThan(PRESET_PARTS.length);
    expect(presetLacks("aider")).toHaveLength(PRESET_PARTS.length - PRESET_PARTS.filter((p) => presetTakes("aider", p)).length);
  });
});
