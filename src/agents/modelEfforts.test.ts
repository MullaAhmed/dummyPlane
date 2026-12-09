import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subagentSettingsStore } from "@/app/subagentSettings";
import type { ModelChoice } from "@/ipc/agentModels";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";

const listed = vi.hoisted(() => ({ answer: (): Promise<ModelChoice[]> => Promise.resolve([]), calls: [] as string[] }));
vi.mock("@/ipc/agentModels", () => ({
  agentModels: (agent: string, cwd: string) => {
    listed.calls.push(`${agent} ${cwd}`);
    return listed.answer();
  },
}));

import { effortLevelsShown, effortTaken, levelsOf, noteModels, ownAgentsOff, readModelsForLaunch, type ModelsRead } from "./modelEfforts";

const sol: ModelChoice = { id: "sol", label: "Sol", efforts: ["low", "high", "max", "ultra"], defaultEffort: "low" };
const luna: ModelChoice = { id: "luna", label: "Luna", efforts: ["low", "medium", "high"], defaultEffort: null };
const mini: ModelChoice = { id: "mini", label: "Mini", efforts: [], defaultEffort: null };

let n = 0;
const codex = (extra: Partial<TerminalPayload> = {}): TerminalPayload => ({
  ...newTerminalPayload({ title: "Codex", cwd: `D:/repo${++n}`, agent: "codex", command: "", shell: "default" }),
  effort: "high",
  ...extra,
});

beforeEach(() => {
  // Sub-agents open as terminals by default, which keeps Codex's own off (and Ultra with them): these tests start with them on.
  subagentSettingsStore.setState({ terminals: false });
  listed.calls = [];
  listed.answer = () => Promise.resolve([sol, luna, mini]);
});

afterEach(() => subagentSettingsStore.setState({ terminals: true }));

describe("the levels of a model list", () => {
  it("are the chosen model's, in order, Codex's ultra after max; else the ones every model takes", () => {
    expect(levelsOf([sol, luna], "sol")).toEqual(["low", "high", "max", "ultra"]);
    expect(levelsOf([sol, luna], undefined)).toEqual(["low", "high"]);
    expect(levelsOf([sol, mini], undefined)).toEqual([]);
    expect(levelsOf([], undefined)).toEqual([]);
  });

  it("are Claude's five where the CLI lists no models, and none while its list is not here", () => {
    expect(effortLevelsShown(null, undefined)).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(effortLevelsShown({ state: "loading" }, "sol")).toEqual([]);
    expect(effortLevelsShown({ state: "error", message: "x" }, "sol")).toEqual([]);
    expect(effortLevelsShown({ state: "ready", models: [sol] }, "sol")).toContain("ultra");
  });
});

describe("Codex's ultra for a Fleet and a Manager", () => {
  it("is never offered to them, and every other level stays", () => {
    const read: ModelsRead = { state: "ready", models: [sol] };
    expect(effortLevelsShown(read, "sol")).toEqual(["low", "high", "max", "ultra"]);
    expect(effortLevelsShown(read, "sol", false)).toEqual(["low", "high", "max"]);
    expect(effortLevelsShown(null, undefined, false)).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });

  it("is told by the role and the setting: a Fleet's and a Manager's Codex has its own sub-agents off, an agent's while they open as terminals, Claude's never", () => {
    expect(ownAgentsOff(codex({ role: "orchestrator" }))).toBe(true);
    expect(ownAgentsOff(codex({ role: "manager" }))).toBe(true);
    expect(ownAgentsOff(codex())).toBe(false);
    expect(ownAgentsOff(codex(), true)).toBe(true);
    subagentSettingsStore.setState({ terminals: true });
    expect(ownAgentsOff(codex())).toBe(true);
    expect(ownAgentsOff({ ...codex({ role: "manager" }), agent: "claude" })).toBe(false);
  });

  it("is dropped from an agent's launch too while sub-agents open as terminals", () => {
    const agent = codex({ model: "sol", effort: "ultra" });
    noteModels("codex", agent.cwd, { state: "ready", models: [sol] });
    expect(effortTaken(agent)).toBe("ultra");
    subagentSettingsStore.setState({ terminals: true });
    expect(effortTaken(agent)).toBeUndefined();
    expect(effortTaken({ ...agent, effort: "max" })).toBe("max");
  });

  it("is never sent: the level stored stays, unsent, and the next level down still goes", () => {
    for (const role of ["orchestrator", "manager"] as const) {
      expect(effortTaken(codex({ role, effort: "ultra" })), role).toBeUndefined();
      expect(effortTaken(codex({ role, effort: "max" })), role).toBe("max");
    }
    const read = codex({ role: "manager", model: "sol", effort: "ultra" });
    noteModels("codex", read.cwd, { state: "ready", models: [sol] });
    expect(effortTaken(read)).toBeUndefined();
    expect(effortTaken({ ...read, effort: "max" })).toBe("max");
    // An agent's own session keeps it where its model takes it.
    expect(effortTaken({ ...read, role: undefined })).toBe("ultra");
  });
});

describe("the effort a launch takes", () => {
  it("is the stored one while nothing says the row is hidden", () => {
    expect(effortTaken(codex())).toBe("high");
    expect(effortTaken(codex({ effort: undefined }))).toBeUndefined();
  });

  it("is none where the CLI's effort cell is not built, and Claude's own where its levels are fixed", () => {
    expect(effortTaken({ ...codex(), agent: "gemini", effort: "high" })).toBeUndefined();
    expect(effortTaken({ ...codex(), agent: "claude", effort: "max" })).toBe("max");
  });

  it("follows the row: gone with the list refused or empty, and with a model that takes no such level", () => {
    const refused = codex();
    noteModels("codex", refused.cwd, { state: "error", message: "no codex" });
    expect(effortTaken(refused)).toBeUndefined();
    const empty = codex();
    noteModels("codex", empty.cwd, { state: "none" });
    expect(effortTaken(empty)).toBeUndefined();
    const read = codex({ model: "luna", effort: "max" });
    noteModels("codex", read.cwd, { state: "ready", models: [sol, luna, mini] });
    expect(effortTaken(read)).toBeUndefined();
    expect(effortTaken({ ...read, effort: "medium" })).toBe("medium");
    expect(effortTaken({ ...read, model: "mini", effort: "low" })).toBeUndefined();
    // No model chosen: the levels every model takes, the one with none among them.
    expect(effortTaken({ ...read, model: undefined, effort: "low" })).toBeUndefined();
    expect(effortTaken({ ...read, model: "sol", effort: "ultra" })).toBe("ultra");
  });

  it("is read before a launch, once per folder, from the CLI's own list", async () => {
    const payload = codex({ model: "luna", effort: "max" });
    await readModelsForLaunch(payload);
    await readModelsForLaunch(payload);
    expect(listed.calls).toEqual([`codex ${payload.cwd}`]);
    expect(effortTaken(payload)).toBeUndefined();
    // A list that cannot be read hides the row as well.
    listed.answer = () => Promise.reject({ kind: "agent", message: "Codex's models could not be listed" });
    const lost = codex();
    await readModelsForLaunch(lost);
    expect(effortTaken(lost)).toBeUndefined();
  });

  it("asks for no list when no effort is stored or the CLI lists none", async () => {
    await readModelsForLaunch(codex({ effort: undefined }));
    await readModelsForLaunch({ ...codex(), agent: "claude" });
    await readModelsForLaunch({ ...codex(), agent: "gemini" });
    expect(listed.calls).toEqual([]);
  });
});
