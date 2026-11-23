// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { choosePreset } from "@/agents/spawnPreset";
import type { Workspace } from "@/ipc/db";
import { buildSpawnSpec, newTerminalPayload } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { launchPresetOf } from "../launch";
import { agentPresetsMessages } from "../messages";
import { agentPresetsStore } from "../store";
import { AGENT_PRESET_TEMPLATES } from "../templates";
import { presetLaunchOf } from "../ipc";
import { FRONTEND_REVIEWER_ID, FRONTEND_REVIEWER_INSTRUCTIONS, FRONTEND_REVIEWER_NAME } from "./frontendReviewer";

/**
 * The Frontend reviewer end to end, as the registry offers it: added to a repo, a terminal started from it, and a
 * builder's `spawn_agent(preset: "Frontend reviewer")`. What the launch then writes (the `--mcp-config` entry, its
 * `cmd /c`, the missing report without npx) is checked in Rust: `agents/presets.rs`.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

/** The settings the database holds, by key. */
let db: Map<string, unknown>;

const workspace = (id: string, projectId: string): Workspace => ({ id, projectId, name: id, position: 0, pantheon: null, kind: "canvas", folder: null });

const entry = () => AGENT_PRESET_TEMPLATES.find((template) => template.id === FRONTEND_REVIEWER_ID)!;

/** The template added to the project p1, as "Add to this repo" does. */
const addToRepo = () => agentPresetsStore.getState().create("p1", entry().preset);

beforeEach(() => {
  db = new Map();
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return db.get(a.key as string) ?? null;
    if (cmd === "set_setting") db.set(a.key as string, a.value);
    if (cmd === "projects_of_nodes") return {};
    return null;
  });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  workspacesStore.setState({ projectId: "p1", workspaces: [workspace("w1", "p1")], activeId: "w1", status: "ready" });
  nodesStore.setState({ nodes: {} });
});
afterEach(() => clearMocks());

async function addTerminalNode(id: string, extra: Partial<TerminalPayload> = {}) {
  const payload: TerminalPayload = { ...newTerminalPayload({ title: "", cwd: "C:/code/app", agent: "claude", command: "", shell: "default" }, id), claudeSessionId: "s1", ...extra };
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload });
  return payload;
}

describe("the Frontend reviewer in the templates' registry", () => {
  it("is offered once, with a line saying what it is for", () => {
    const entries = AGENT_PRESET_TEMPLATES.filter((template) => template.id === FRONTEND_REVIEWER_ID);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.preset.name).toBe(FRONTEND_REVIEWER_NAME);
    // Its line is read from the messages, one line of text.
    const line = entries[0]!.description(agentPresetsMessages);
    expect(line).toMatch(/\S/);
    expect(line).not.toContain("\n");
    expect(line).toBe(agentPresetsMessages.templateLines.frontendReviewer);
  });

  it("shares no id and no name with another template", () => {
    const ids = AGENT_PRESET_TEMPLATES.map((template) => template.id);
    const names = AGENT_PRESET_TEMPLATES.map((template) => template.preset.name.trim().toLowerCase());
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(names).size).toBe(names.length);
  });

  it("is never added by itself: a repo starts with none", async () => {
    await agentPresetsStore.getState().load("p1");
    expect(agentPresetsStore.getState().list("p1")).toEqual([]);
  });
});

describe("a terminal started from the Frontend reviewer", () => {
  it("launches Claude with the preset's harness: permission, effort, skills, Playwright and instructions", async () => {
    const added = await addToRepo();
    expect(agentPresetsStore.getState().byName("p1", FRONTEND_REVIEWER_NAME)?.id).toBe(added.id);
    const payload = await addTerminalNode("t1", { presetId: added.id });

    const { preset, deleted } = await launchPresetOf("t1", payload);
    expect(deleted).toBeUndefined();
    expect(preset).toEqual(added);

    const spec = buildSpawnSpec(payload, "new", preset);
    expect(spec.claude).toMatchObject({ permission: "work", effort: "medium" });
    // The router decides the model: the preset names none.
    expect(spec.claude).not.toHaveProperty("model");
    expect(spec.claude?.preset).toEqual(presetLaunchOf(added));
    expect(spec.claude?.preset).toMatchObject({
      skills: ["impeccable", "design-taste-frontend"],
      plugins: [],
      mcpServers: [],
      subagents: [],
      instructions: FRONTEND_REVIEWER_INSTRUCTIONS,
    });
    expect(spec.claude?.preset?.carriedMcpServers).toEqual([
      { name: "playwright", command: "npx", args: ["@playwright/mcp@latest", "--headless", "--isolated", "--output-dir", "{tmp}"], env: {} },
    ]);
  });

  it("is a terminal of the same repo whichever folder it runs in: a mission's worktree sees the preset", async () => {
    const added = await addToRepo();
    const payload = await addTerminalNode("t2", { presetId: added.id, cwd: "C:/code/app/.claude/worktrees/feature" });
    expect((await launchPresetOf("t2", payload)).preset?.name).toBe(FRONTEND_REVIEWER_NAME);
  });
});

describe('a builder\'s spawn_agent(preset: "Frontend reviewer")', () => {
  const spawn = (extra: Record<string, unknown> = {}) => choosePreset("builder", { task: "Review the settings page", preset: FRONTEND_REVIEWER_NAME, ...extra });

  beforeEach(async () => {
    await addTerminalNode("builder");
  });

  it("opens the repo's Frontend reviewer, found by its name whatever the case", async () => {
    const added = await addToRepo();
    expect((await spawn()).preset?.id).toBe(added.id);
    expect((await spawn({ preset: "  frontend REVIEWER " })).preset?.id).toBe(added.id);
  });

  it("is refused with the lists as well: the preset is the whole kit", async () => {
    await addToRepo();
    const choice = await spawn({ skills: ["impeccable"], mcp_servers: [], plugins: [] });
    expect(choice.preset).toBeUndefined();
    expect(choice.refusal).toMatch(/\S/);
  });

  it("is refused in a repo that has not added it, saying so", async () => {
    await agentPresetsStore.getState().create("p1", { name: "Backend" });
    const choice = await spawn();
    expect(choice.preset).toBeUndefined();
    expect(choice.refusal).toContain("Backend");
  });
});
