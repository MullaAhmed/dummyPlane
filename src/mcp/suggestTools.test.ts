// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { BLANK_PRESET, agentPresetsStore } from "@/agentPresets/store";
import type { AgentPreset } from "@/agentPresets/types";
import { fleetTypesStore } from "@/fleetTypes/store";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { decideSuggestion, resetSuggestions, suggestionsStore } from "@/suggestions/store";
import { MAX_WAITING } from "@/suggestions/types";
import type { ToolResult } from "./agentTools";
import { suggestTool, suggestTools } from "./suggestTools";

vi.mock("@excalidraw/excalidraw", () => ({}));

const preset = (name: string, extra: Partial<AgentPreset> = {}): AgentPreset => ({ ...BLANK_PRESET, id: `id-${name.toLowerCase()}`, name, ...extra });

let settings: Record<string, unknown>;

const call = async (args: Record<string, unknown>, nodeId = "a1") => (await suggestTool(nodeId, "suggest", args)) as ToolResult;
const textOf = (result: ToolResult) => result.content[0].text;
const waiting = () => suggestionsStore.getState().byProject.p1?.items ?? [];
const base = { title: "A title", why: "Seen three times" };

beforeEach(async () => {
  settings = {};
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    if (cmd === "projects_of_nodes") return {};
    if (cmd === "get_setting") return settings[args.key as string] ?? null;
    if (cmd === "set_setting") {
      settings[args.key as string] = args.value;
      return null;
    }
    if (cmd === "memory_agent")
      return {
        projectId: "p1",
        instructions: "",
        facts: [
          { name: "pnpm-9", by: "Hulk", at: "", about: "tooling", text: "Use pnpm 9", version: "v1" },
          { name: "pnpm-10", by: "Hulk", at: "", about: "tooling", text: "Use pnpm 10", version: "v2" },
        ],
        skipped: 0,
      };
    return null;
  });
  resetSuggestions();
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  agentPresetsStore.setState({ byProject: { p1: { presets: [preset("Reviewer", { skills: ["impeccable"] })], defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
  fleetTypesStore.setState({ byProject: { p1: { types: [] } }, status: { p1: "ready" } });
  await nodesStore.getState().create("a1", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Rowan", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
});
afterEach(() => clearMocks());

describe("suggest", () => {
  it("is one plain tool needing kind, title and why", () => {
    const [spec] = suggestTools();
    expect(spec.name).toBe("suggest");
    expect(spec.inputSchema.required).toEqual(["kind", "title", "why"]);
    expect(JSON.stringify(spec)).not.toMatch(/"type":\[|null|additionalProperties/);
  });

  it("files a preset suggestion by the agent, and refuses one whose kit a preset of the repo has", async () => {
    const filed = await call({ kind: "preset", ...base, name: "Backend", skills: ["rust"], plugins: ["clippy@x"] });
    expect(filed.isError).toBeFalsy();
    expect(waiting()[0]).toMatchObject({ kind: "preset", source: "agent", by: "Rowan", agentId: "a1", draft: { kind: "preset", name: "Backend", agent: "claude", skills: ["rust"], plugins: ["clippy@x"] } });
    const twin = await call({ kind: "preset", ...base, name: "Other", skills: ["IMPECCABLE"] });
    expect(twin.isError).toBe(true);
    expect(textOf(twin)).toContain("Reviewer");
  });

  it("files a fleet type with its roles' levels in dummyPlane's words, and refuses a name taken", async () => {
    await call({
      kind: "fleet_type",
      ...base,
      name: "Audit",
      roles: [
        { name: "Capture", level: "low", max_at_once: 3 },
        { name: "Review", level: "high", skills: ["impeccable"] },
      ],
      phases: [{ title: "Capture", goal: "Shots", roles: ["Capture"] }],
    });
    expect(waiting()[0].draft).toMatchObject({ kind: "fleetType", name: "Audit", roles: [{ name: "Capture", level: "faible", maxAtOnce: 3 }, { name: "Review", level: "eleve" }] });
    await fleetTypesStore.getState().create("p1", { name: "Taken" });
    expect((await call({ kind: "fleet_type", ...base, name: "taken", roles: [{ name: "A" }] })).isError).toBe(true);
    expect((await call({ kind: "fleet_type", ...base, name: "No roles" })).isError).toBe(true);
  });

  it("refuses a skill name that is no folder name, and a plugin id the install path does not take", async () => {
    expect((await call({ kind: "skill", ...base, name: "Release Steps", body: "x" })).isError).toBe(true);
    expect((await call({ kind: "skill", ...base, name: "release-steps", body: "1. Tag" })).isError).toBeFalsy();
    expect((await call({ kind: "plugin", ...base, plugin: "x; rm -rf ~" })).isError).toBe(true);
    expect((await call({ kind: "plugin", ...base, plugin: "lint@tools" })).isError).toBeFalsy();
  });

  it("names facts by their current version, and refuses a name the memory does not have", async () => {
    await call({ kind: "memory", ...base, memory: [{ op: "merge", names: ["pnpm-9", "pnpm-10"], text: "Use pnpm 10, never 9", about: "tooling" }, { op: "forget", name: "pnpm-9", why: "stale" }] });
    const draft = waiting()[0].draft;
    expect(draft.kind === "memory" && draft.items.map((i) => i.item)).toEqual([
      { op: "merge", facts: [{ name: "pnpm-9", version: "v1" }, { name: "pnpm-10", version: "v2" }], text: "Use pnpm 10, never 9", about: "tooling" },
      { op: "forget", fact: { name: "pnpm-9", version: "v1" }, why: "stale" },
    ]);
    const unknown = await call({ kind: "memory", ...base, memory: [{ op: "forget", name: "nope" }] });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain("nope");
  });

  it("refuses a suggestion waiting already, one the user dismissed, and past the cap", async () => {
    await call({ kind: "plugin", ...base, plugin: "lint@tools" });
    const again = await call({ kind: "plugin", ...base, plugin: "lint@tools" });
    expect(again.isError).toBe(true);
    await decideSuggestion("p1", waiting()[0].id, "dismissed");
    const dismissed = await call({ kind: "plugin", ...base, plugin: "lint@tools" });
    expect(textOf(dismissed)).toMatch(/dismissed/);
    for (let i = 0; waiting().length < MAX_WAITING; i++) await call({ kind: "plugin", ...base, plugin: `p${i}@x` });
    expect(textOf(await call({ kind: "plugin", ...base, plugin: "last@x" }))).toContain(String(MAX_WAITING));
  });

  it("refuses an unknown kind and a missing why", async () => {
    expect((await call({ kind: "team", ...base })).isError).toBe(true);
    expect((await call({ kind: "plugin", title: "x", plugin: "a@b" })).isError).toBe(true);
    expect(waiting()).toEqual([]);
  });
});
