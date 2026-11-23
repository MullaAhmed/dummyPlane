// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore } from "@/agentPresets/store";
import { presetsKey, type AgentPreset, type PresetMissing } from "@/agentPresets/types";
import { modelLabel } from "@/mission/router";
import type { TerminalPayload } from "@/nodes/types";
import { settingsPageStore, stopWaitingForSettings } from "@/settings/settingsStore";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { TerminalEdit } from "./TerminalEdit";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" }, mutateElement: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const FOLDER = "D:/repo";

let host: HTMLDivElement;
let root: Root;
/** The project's presets as saved, what `get_setting` answers for its key. */
let savedPresets: unknown;

const preset = (id: string, name: string): AgentPreset => ({
  id,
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
});

const storedWith = (...presets: AgentPreset[]) => ({ presets, defaultId: null, subagentDefaultId: null });

const terminal = (patch: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Batman · api",
  name: "Batman",
  agent: "claude",
  cwd: FOLDER,
  shell: "default",
  command: "",
  ...patch,
});

beforeEach(() => {
  savedPresets = storedWith(preset("p1", "Frontend"), preset("p2", "Backend"));
  mockIPC((cmd, args) => {
    if (cmd === "get_setting") return (args as { key: string }).key === presetsKey(PROJECT) ? savedPresets : null;
    // In a project Settings opens as a workspace tab of its own: the backend creates it, as it does for Notes.
    if (cmd === "create_workspace") {
      const { name, kind } = args as { name: string; kind: Workspace["kind"] };
      return { id: "s1", projectId: PROJECT, name, position: 1, pantheon: null, kind, folder: null };
    }
    return undefined;
  });
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({
    projectId: PROJECT,
    workspaces: [{ id: "w1", projectId: PROJECT, name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "w1",
  });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  settingsPageStore.setState({ open: false, section: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  // A Settings tab asked for waits for its page to be drawn: no page is here, and the wait must not reach the next test.
  stopWaitingForSettings();
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  clearMocks();
});

async function show(payload: TerminalPayload) {
  nodesStore.setState({ nodes: { t1: { workspaceId: "w1", kind: "terminal", payload } } });
  await act(async () => root.render(<TerminalEdit nodeId="t1" onFold={() => undefined} />));
}

const presetLine = () => host.querySelector<HTMLElement>("[data-preset]");
const missingBlock = () => host.querySelector<HTMLElement>("[data-preset-missing]");
const missingItem = (name: string) => host.querySelector<HTMLElement>(`[data-missing-item="${name}"]`);

describe("a terminal's preset in its edit panel", () => {
  it("shows the name of the stored preset it started from, in a row of its own", async () => {
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    expect(presetLine()?.dataset.preset).toBe("p1");
    expect(host.textContent).toContain("Preset");
    expect(host.textContent).toContain("Its own settings here act on top of the preset");
    expect(missingBlock()).toBeNull();
  });

  it("follows the preset's rename", async () => {
    await show(terminal({ presetId: "p2" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Backend"));
    await act(async () => void (await agentPresetsStore.getState().update(PROJECT, "p2", { name: "Services" })));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Services"));
  });

  it("has no preset row for a terminal that started from none", async () => {
    await show(terminal());
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(presetLine()).toBeNull();
    expect(host.textContent).not.toContain("Its own settings here act on top of the preset");
  });

  it('says "Preset deleted" when its launch reported its preset gone', async () => {
    const gone: PresetMissing[] = [{ kind: "preset", name: "X", reason: "presetDeleted" }];
    await show(terminal({ presetId: "p1", presetMissing: gone }));
    await vi.waitFor(() => expect(presetLine()).not.toBeNull());
    expect(presetLine()?.dataset.preset).toBe("deleted");
    expect(presetLine()?.textContent).toBe("Preset deleted");
    // The preset itself is not what a deleted one's row says, and it has nothing to say it acts on top of.
    expect(host.textContent).not.toContain("Frontend");
    expect(host.textContent).not.toContain("Its own settings here act on top of the preset");
    // The preset's own entry is no missing item of the list below it.
    expect(missingBlock()).toBeNull();
  });

  it('says "Preset deleted" when the project\'s presets are read and lack it', async () => {
    await show(terminal({ presetId: "gone" }));
    await vi.waitFor(() => expect(presetLine()?.dataset.preset).toBe("deleted"));
    expect(presetLine()?.textContent).toBe("Preset deleted");
  });

  it('says "Preset deleted" as soon as the preset is deleted, the terminal still running', async () => {
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    await act(async () => void (await agentPresetsStore.getState().delete(PROJECT, "p1")));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Preset deleted"));
  });

  it('counts what its last launch went without, "2 missing", each by name and why', async () => {
    const missing: PresetMissing[] = [
      { kind: "mcpServer", name: "playwright", reason: "commandNotFound", detail: "npx" },
      { kind: "skill", name: "review", reason: "notInstalled" },
    ];
    await show(terminal({ presetId: "p1", presetMissing: missing }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    expect(missingBlock()?.textContent).toContain("2 missing");
    expect(missingBlock()?.querySelectorAll("[data-missing-item]")).toHaveLength(2);
    expect(missingItem("playwright")?.textContent).toContain("Node.js");
    expect(missingItem("playwright")?.textContent).toContain("playwright");
    expect(missingItem("review")?.textContent).toContain("Not installed in this folder");
    // The preset still stands as itself; the note about acting on top of it stays.
    expect(host.textContent).toContain("Its own settings here act on top of the preset");
  });

  it("counts only the items apart from the preset's own when it was deleted too", async () => {
    const missing: PresetMissing[] = [
      { kind: "preset", name: "X", reason: "presetDeleted" },
      { kind: "plugin", name: "pl@market", reason: "notInstalled" },
    ];
    await show(terminal({ presetId: "p1", presetMissing: missing }));
    await vi.waitFor(() => expect(presetLine()?.dataset.preset).toBe("deleted"));
    expect(missingBlock()?.textContent).toContain("1 missing");
    expect(missingItem("pl@market")).not.toBeNull();
    expect(missingItem("X")).toBeNull();
  });

  it("opens Settings on Agent presets from its Edit", async () => {
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    const edit = presetLine()!.parentElement!.querySelector<HTMLButtonElement>("button")!;
    expect(edit.textContent).toBe("Edit");
    await act(async () => edit.click());
    const { workspaces, activeId } = workspacesStore.getState();
    expect(workspaces.find((w) => w.id === activeId)?.kind).toBe("settings");
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
  });

  it("names the preset's model, effort and permission where the terminal sets none of its own", async () => {
    savedPresets = storedWith({ ...preset("p1", "Frontend"), model: "claude-opus-5-5", effort: "high", permission: "edits" });
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    await vi.waitFor(() => expect(host.textContent).toContain(`${modelLabel("claude-opus-5-5")} · preset`));
    expect(host.textContent).toContain("High, from its preset");
    expect(host.textContent).toContain("Files unasked · preset");
    expect(host.textContent).not.toContain("Claude's settings");
  });

  it("starts its lists from the preset: what it names is on, the rest off and said so, the switches on top", async () => {
    savedPresets = storedWith({ ...preset("p1", "Frontend"), skills: ["impeccable"] });
    const skill = (id: string) => ({ id, name: id, source: "user", enabled: true });
    mockIPC((cmd, args) => {
      if (cmd === "get_setting") return (args as { key: string }).key === presetsKey(PROJECT) ? savedPresets : null;
      if (cmd === "claude_extensions") return { skills: [skill("impeccable"), skill("frontend-design")], plugins: [], mcp: [], agents: [] };
      return undefined;
    });
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Skills")!;
    await act(async () => tab.click());
    const box = (id: string) => host.querySelector<HTMLElement>(`[data-extension="${id}"] [role="checkbox"]`);
    await vi.waitFor(() => expect(box("impeccable")).not.toBeNull());
    expect(host.textContent).toContain("Set by its preset: what the preset leaves out is off");
    expect(box("impeccable")?.getAttribute("aria-checked")).toBe("true");
    expect(box("frontend-design")?.getAttribute("aria-checked")).toBe("false");
    expect(box("frontend-design")?.hasAttribute("disabled")).toBe(true);
    expect(host.querySelector('[data-extension="frontend-design"]')?.textContent).toContain("Not in its preset");
    // The terminal's own switch turns off what its preset gives, for it alone: the preset is untouched.
    await act(async () => box("impeccable")!.click());
    expect(nodesStore.getState().nodes.t1?.payload).toMatchObject({ extensions: { skillsOff: ["impeccable"] } });
    expect(agentPresetsStore.getState().get(PROJECT, "p1")?.skills).toEqual(["impeccable"]);
  });
});
