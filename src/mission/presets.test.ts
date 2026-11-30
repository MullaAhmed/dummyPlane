// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { fleetSession } from "@/nodes/terminal/launch";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { copyArgs, planPresets, presetGone, presetLabel, presetModelOf, presetState, teamPreset } from "./presets";

/**
 * What a Fleet's plan reads of the repo's agent presets (docs/design/fleets.md, "How it applies"): the lookup its
 * names are read against, the preset a new agent starts from, and how the plan's readers name one.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

const preset = (name: string, extra: Partial<AgentPreset> = {}): AgentPreset => ({
  id: `id-${name.toLowerCase().replace(/\W+/g, "-")}`,
  name,
  agent: "claude",
  model: null,
  effort: null,
  permission: null,
  skills: [],
  plugins: [],
  mcpServers: [],
  subagents: [],
  carriedMcpServers: [],
  instructions: "",
  ...extra,
});

const FRONTEND = preset("Frontend", { model: "opus" });
const REVIEWER = preset("Reviewer");

/** The repo's presets as the store reads them: project p1, which workspace w1 belongs to. */
function repoHas(presets: AgentPreset[]) {
  agentPresetsStore.setState({ byProject: { p1: { presets, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
}

const addFleet = (agent: "claude" | "codex" = "claude") =>
  nodesStore.getState().create("fleet", { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", session: fleetSession("Fleet", { cwd: "C:/code/proj", shell: "pwsh" }, agent) } });

/** The IPC fails whatever it is asked: the presets cannot be read. */
const noDatabase = () => {
  mockIPC(() => {
    throw new Error("no database");
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
};

beforeEach(async () => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  await addFleet();
});

describe("the presets a plan's names are read against", () => {
  it("are not read when no item names one: nothing is loaded", async () => {
    noDatabase();
    expect(await planPresets("fleet", [{ titre: "A" }, { titre: "B", preset: "" }, { titre: "C", preset: null }])).toBeUndefined();
    expect(await planPresets("fleet", undefined)).toBeUndefined();
    expect(await planPresets("fleet", "not a list")).toBeUndefined();
    expect(agentPresetsStore.getState().status).toEqual({});
  });

  it("find a preset by name, case and spaces at its ends aside, and list the repo's names", async () => {
    repoHas([FRONTEND, REVIEWER]);
    const lookup = await planPresets("fleet", [{ titre: "A", preset: "frontend" }]);
    expect(lookup?.names).toEqual(["Frontend", "Reviewer"]);
    expect(lookup?.find("  REVIEWER ")).toEqual({ id: REVIEWER.id, name: "Reviewer" });
    expect(lookup?.find("Backend")).toBeUndefined();
    expect(lookup?.cli).toBeUndefined();
    expect(lookup?.unread).toBeUndefined();
  });

  it("say, for a team on Codex, which CLI takes none, whatever the repo has", async () => {
    repoHas([FRONTEND]);
    nodesStore.setState({ nodes: {} });
    await addFleet("codex");
    const lookup = await planPresets("fleet", [{ titre: "A", preset: "Frontend" }]);
    expect(lookup?.cli).toBe("Codex");
    expect(lookup?.find("Frontend")).toBeUndefined();
  });

  it("say the repo's presets could not be read, rather than that it has none", async () => {
    noDatabase();
    const lookup = await planPresets("fleet", [{ preset: "Frontend" }]);
    expect(lookup?.unread).toBe(true);
    expect(lookup?.names).toEqual([]);
  });
});

describe("the preset a new agent starts from", () => {
  it("is none for a task without one, and the presets are not read", async () => {
    noDatabase();
    expect(await teamPreset("fleet", {})).toEqual({});
    expect(agentPresetsStore.getState().status).toEqual({});
  });

  it("is its id and the model the preset sets", async () => {
    repoHas([FRONTEND]);
    expect(await teamPreset("fleet", { preset: { id: FRONTEND.id, name: "Frontend" } })).toEqual({ presetId: FRONTEND.id, model: "opus", copy: { skills: [], agents: [] } });
  });

  it("is its id alone when the preset sets no model: the level's stands", async () => {
    repoHas([REVIEWER]);
    expect(await teamPreset("fleet", { preset: { id: REVIEWER.id, name: "Reviewer" } })).toEqual({ presetId: REVIEWER.id, copy: { skills: [], agents: [] } });
  });

  it("names the skills and subagents the preset turns on: the only ones its agent's worktree takes", async () => {
    const audit = preset("Audit", { skills: ["unslop", "ux-audit"], subagents: ["reviewer"], plugins: ["caveman@caveman"], mcpServers: ["github"] });
    repoHas([audit]);
    const read = await teamPreset("fleet", { preset: { id: audit.id, name: "Audit" } });
    expect(read.copy).toEqual({ skills: ["unslop", "ux-audit"], agents: ["reviewer"] });
    // A copy of the lists: the store's own are not the worktree's to change.
    expect(read.copy?.skills).not.toBe(audit.skills);
    expect(read.copy?.agents).not.toBe(audit.subagents);
  });

  it("is gone when the repo's presets are read and lack it: the agent starts without it", async () => {
    repoHas([REVIEWER]);
    const planned = { id: FRONTEND.id, name: "Frontend" };
    expect(await teamPreset("fleet", { preset: planned })).toEqual({ gone: planned });
  });

  it("is kept by its id when the presets cannot be read: unknown is not gone", async () => {
    noDatabase();
    agentPresetsStore.setState({ status: { p1: "error" } });
    expect(await teamPreset("fleet", { preset: { id: FRONTEND.id, name: "Frontend" } })).toEqual({ presetId: FRONTEND.id });
  });

  it("is none on a Codex team, which takes no preset", async () => {
    repoHas([FRONTEND]);
    nodesStore.setState({ nodes: {} });
    await addFleet("codex");
    expect(await teamPreset("fleet", { preset: { id: FRONTEND.id, name: "Frontend" } })).toEqual({});
  });
});

describe("what a new agent's worktree takes of the project's .claude", () => {
  const copy = { skills: ["unslop"], agents: ["reviewer"] };

  it("is the preset's skills and subagents as the last argument of missionAddAgent", () => {
    expect(copyArgs({ presetId: "p", copy })).toEqual([copy]);
    expect(copyArgs({ copy: { skills: [], agents: [] } })).toEqual([{ skills: [], agents: [] }]);
  });

  it("is all of them, no argument at all, for an agent without a preset, one whose preset is gone or unread", () => {
    expect(copyArgs({})).toEqual([]);
    expect(copyArgs({ gone: { id: "p", name: "Frontend" } })).toEqual([]);
    expect(copyArgs({ presetId: "p", model: "opus" })).toEqual([]);
  });
});

describe("a task's preset as the plan's readers name it", () => {
  const planned = { id: FRONTEND.id, name: "Frontend" };

  it("is its name now, after a rename", () => {
    repoHas([{ ...FRONTEND, name: "Frontend v2" }]);
    expect(presetLabel("fleet", planned)).toBe("Frontend v2");
  });

  it("is marked deleted once the repo's presets are read and lack it", () => {
    repoHas([REVIEWER]);
    expect(presetLabel("fleet", planned)).toBe("Frontend (deleted: its agent starts without it)");
  });

  it("is the name it was planned with while the repo's presets are not read", () => {
    expect(presetLabel("fleet", planned)).toBe("Frontend");
    agentPresetsStore.setState({ status: { p1: "loading" } });
    expect(presetLabel("fleet", planned)).toBe("Frontend");
  });

  it("is marked deleted when the app saw it deleted, whatever the repo's read", () => {
    agentPresetsStore.setState({ deleted: { [FRONTEND.id]: true } });
    expect(presetLabel("fleet", planned)).toBe("Frontend (deleted: its agent starts without it)");
  });
});

describe("a task's preset as the app knows it now", () => {
  const planned = { id: FRONTEND.id, name: "Frontend" };
  const deletedWords = (name: string) => messages(agentMessages).answers.presetDeleted(name);

  it("is its name now, never deleted, after a rename", () => {
    repoHas([{ ...FRONTEND, name: "Frontend v2" }]);
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend v2", deleted: false });
  });

  it("is the name it was planned with, not deleted, while the repo's presets are not read", () => {
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: false });
    agentPresetsStore.setState({ status: { p1: "loading" } });
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: false });
    agentPresetsStore.setState({ status: { p1: "error" } });
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: false });
  });

  it("is deleted once the repo's presets are read and lack it, under the name it was planned with", () => {
    repoHas([REVIEWER]);
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: true });
    repoHas([]);
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: true });
  });

  it("is deleted when the app saw it deleted, whatever the repo's read", () => {
    agentPresetsStore.setState({ deleted: { [FRONTEND.id]: true } });
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: true });
    agentPresetsStore.setState({ status: { p1: "loading" } });
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: true });
  });

  it("is never deleted while the preset stands, though the app saw one of that id deleted", () => {
    repoHas([FRONTEND]);
    agentPresetsStore.setState({ deleted: { [FRONTEND.id]: true } });
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend", deleted: false });
  });

  it("is read from another loaded project's presets while its own repo's are not read", () => {
    agentPresetsStore.setState({ byProject: { p2: { presets: [{ ...FRONTEND, name: "Frontend v3" }], defaultId: null, subagentDefaultId: null } }, status: { p2: "ready" } });
    expect(presetState("fleet", planned)).toEqual({ name: "Frontend v3", deleted: false });
  });

  it("is never deleted by a read for a Fleet of a workspace that belongs to no project: its presets are never read", async () => {
    await nodesStore.getState().create("lost", { workspaceId: "w9", kind: "fleet", payload: { name: "Lost", session: fleetSession("Lost", { cwd: "C:/code/other", shell: "pwsh" }, "claude") } });
    repoHas([REVIEWER]);
    expect(presetState("lost", planned)).toEqual({ name: "Frontend", deleted: false });
    // Only the app having seen it deleted says so.
    agentPresetsStore.setState({ deleted: { [FRONTEND.id]: true } });
    expect(presetState("lost", planned)).toEqual({ name: "Frontend", deleted: true });
  });

  it("reads the open project's presets for a Fleet that is not on the canvas", () => {
    repoHas([REVIEWER]);
    expect(presetState("ghost", planned)).toEqual({ name: "Frontend", deleted: true });
  });

  it("is what presetLabel says, in its words: the name, or the name marked deleted", () => {
    const scenarios: [string, () => void][] = [
      ["renamed", () => repoHas([{ ...FRONTEND, name: "Frontend v2" }])],
      ["unread", () => agentPresetsStore.setState({ status: { p1: "loading" } })],
      ["deleted in a repo read", () => repoHas([REVIEWER])],
      ["seen deleted", () => agentPresetsStore.setState({ deleted: { [FRONTEND.id]: true } })],
      ["standing", () => repoHas([FRONTEND])],
    ];
    for (const [, setUp] of scenarios) {
      repoHas([]);
      agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {} });
      setUp();
      const { name, deleted } = presetState("fleet", planned);
      expect(presetLabel("fleet", planned)).toBe(deleted ? deletedWords(name) : name);
    }
  });
});

describe("what a task's preset sets", () => {
  it("is its model as far as the app knows it, none without a preset or a model", () => {
    repoHas([FRONTEND, REVIEWER]);
    expect(presetModelOf({ id: FRONTEND.id, name: "Frontend" })).toBe("opus");
    expect(presetModelOf({ id: REVIEWER.id, name: "Reviewer" })).toBeUndefined();
    expect(presetModelOf({ id: "gone", name: "Gone" })).toBeUndefined();
    expect(presetModelOf(undefined)).toBeUndefined();
  });

  it("is told to the runner of an agent that started without its deleted preset", () => {
    expect(presetGone("Robin", "Login", { id: FRONTEND.id, name: "Frontend" })).toBe(
      "Robin (Login) started without its preset \"Frontend\": it was deleted since the plan, so it has everything installed less what the Fleet's Edit panel turned off.",
    );
  });
});
