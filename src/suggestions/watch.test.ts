// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { BLANK_PRESET, agentPresetsStore } from "@/agentPresets/store";
import type { AgentPreset } from "@/agentPresets/types";
import type { Fact } from "@/memory/ipc";
import { BATCH_GAP_MS, type SpawnNote } from "./detector";
import { resetSuggestions, suggestionsStore } from "./store";
import { noteSpawned, resetSuggestionWatch, scanMemory } from "./watch";

vi.mock("@excalidraw/excalidraw", () => ({}));

let settings: Record<string, unknown>;
let facts: Fact[];

const note = (over: Partial<SpawnNote> = {}): SpawnNote => ({
  at: 0,
  parentId: "lead",
  parentName: "Thor",
  agent: "claude",
  kit: { skills: ["impeccable"], plugins: [], mcpServers: [] },
  kind: null,
  level: null,
  title: "Review the page",
  fromPreset: false,
  ...over,
});

const presets = (list: AgentPreset[]) => agentPresetsStore.setState({ byProject: { p1: { presets: list, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
const waiting = () => (suggestionsStore.getState().byProject.p1?.items ?? []).filter((s) => s.status === "new");

beforeEach(() => {
  settings = {};
  facts = [];
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return settings[args.key as string] ?? null;
    if (cmd === "set_setting") {
      settings[args.key as string] = args.value;
      return null;
    }
    if (cmd === "memory_learned") return { facts, skipped: 0 };
    return null;
  });
  resetSuggestions();
  resetSuggestionWatch();
  presets([]);
});
afterEach(() => clearMocks());

describe("each spawn", () => {
  it("files one preset suggestion at the third spawn of a kit, and still one at the fourth", async () => {
    // Apart in time: each is its own batch, so no team is counted.
    for (let i = 0; i < 2; i++) await noteSpawned("p1", note({ at: i * 2 * BATCH_GAP_MS }));
    expect(waiting()).toEqual([]);
    await noteSpawned("p1", note({ at: 4 * BATCH_GAP_MS }));
    expect(waiting().map((s) => s.kind)).toEqual(["preset"]);
    await noteSpawned("p1", note({ at: 6 * BATCH_GAP_MS }));
    expect(waiting()).toHaveLength(1);
  });

  it("files none for a kit a preset of the repo already has", async () => {
    presets([{ ...BLANK_PRESET, id: "r", name: "Reviewer", skills: ["impeccable"] }]);
    for (let i = 0; i < 3; i++) await noteSpawned("p1", note({ at: i * 2 * BATCH_GAP_MS }));
    expect(waiting()).toEqual([]);
  });

  it("files a fleet type once the same three roles were opened together twice", async () => {
    const team = (at: number) => [
      note({ at, kit: { skills: ["a"], plugins: [], mcpServers: [] }, kind: "plan", title: "Plan it" }),
      note({ at: at + 1, kit: { skills: ["b"], plugins: [], mcpServers: [] }, kind: "write", title: "Write it" }),
      note({ at: at + 2, kit: { skills: ["c"], plugins: [], mcpServers: [] }, kind: "verify", title: "Check it" }),
    ];
    for (const n of team(0)) await noteSpawned("p1", n);
    expect(waiting().filter((s) => s.kind === "fleetType")).toEqual([]);
    for (const n of team(10 * BATCH_GAP_MS)) await noteSpawned("p1", n);
    const [fleet] = waiting().filter((s) => s.kind === "fleetType");
    expect(fleet.draft.kind === "fleetType" && fleet.draft.roles.map((r) => r.name)).toEqual(["Planner", "Writer", "Verifier"]);
  });

  it("counts nothing outside a project", async () => {
    await noteSpawned(null, note());
    expect(settings).toEqual({});
  });
});

describe("the memory", () => {
  const fact = (n: number, version = "v1"): Fact => ({ name: `f${n}`, by: "Hulk", at: "", about: "tests", text: `Tests rule number ${n} says something of its own ${n}`, version });

  it("files a skill for a subject of five facts, and brings its draft up to date while it waits", async () => {
    facts = [1, 2, 3, 4].map((n) => fact(n));
    await scanMemory("p1");
    expect(waiting()).toEqual([]);
    facts = [1, 2, 3, 4, 5].map((n) => fact(n));
    await scanMemory("p1");
    expect(waiting().map((s) => s.kind)).toEqual(["skill"]);
    facts = [1, 2, 3, 4, 5, 6].map((n) => fact(n, n === 1 ? "v2" : "v1"));
    await scanMemory("p1");
    const [skill] = waiting();
    expect(skill.evidence).toHaveLength(6);
    expect(skill.draft.kind === "skill" && skill.draft.facts?.find((f) => f.name === "f1")?.version).toBe("v2");
  });
});
