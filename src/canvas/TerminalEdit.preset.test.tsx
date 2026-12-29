// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { presetsIntentStore } from "@/agentPresets/presetsIntentStore";
import { agentPresetsStore } from "@/agentPresets/store";
import { presetsKey, type AgentPreset, type PresetMissing } from "@/agentPresets/types";
import { modelLabel } from "@/mission/router";
import { launchSettingsOf } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { libraryPageStore } from "@/libraryPage/libraryPageStore";
import { stopWaitingForSettings } from "@/settings/settingsStore";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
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
    // What the backend answers for a tab it keeps, as Notes.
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
  libraryPageStore.setState({ open: false, section: "skills" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  // A tab asked for waits for its page to be drawn: no page is here, and the wait must not reach the next test.
  stopWaitingForSettings();
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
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

  it("offers a terminal that started from none the repo's presets, to start from one", async () => {
    await show(terminal());
    await vi.waitFor(() => expect(presetLine()).not.toBeNull());
    expect(presetLine()?.dataset.preset).toBe("none");
    expect(presetLine()?.textContent).toBe("No preset");
    // Nothing to edit while it names none.
    expect(presetLine()!.parentElement!.textContent).not.toContain("Edit");
  });

  it("keeps the preset row in a repo with none, where New makes one in the Library and leaves the terminal without", async () => {
    savedPresets = storedWith();
    await show(terminal());
    await vi.waitFor(() => expect(presetLine()).not.toBeNull());
    expect(presetLine()?.textContent).toBe("No preset");
    await vi.waitFor(() => expect(host.textContent).toContain("No Claude presets in this project yet"));
    expect(host.textContent).not.toContain("Its own settings here act on top of the preset");
    const create = [...presetLine()!.parentElement!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "New")!;
    expect(create.getAttribute("aria-label")).toBe("New preset");
    await act(async () => create.click());
    // A blank preset of the repo, opened in the Library with its name ready to type.
    await vi.waitFor(() => expect(presetsIntentStore.getState().intent).toMatchObject({ kind: "fresh", projectId: PROJECT }));
    const made = agentPresetsStore.getState().list(PROJECT);
    expect(made).toHaveLength(1);
    // For the CLI this terminal runs: the one whose presets its row offers.
    expect(made[0].agent).toBe("claude");
    expect(presetsIntentStore.getState().intent).toMatchObject({ presetId: made[0].id });
    expect(libraryPageStore.getState()).toMatchObject({ section: "presets" });
    // The terminal is not given the empty preset: it would switch everything off at its next start.
    expect(nodesStore.getState().nodes.t1?.payload).not.toHaveProperty("presetId");
  });

  it("offers New beside the choice only while the terminal names no preset", async () => {
    await show(terminal());
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("No preset"));
    const buttons = () => [...presetLine()!.parentElement!.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent);
    await vi.waitFor(() => expect(buttons()).toContain("New"));
    // Its repo has presets: nothing to say under the choice.
    expect(host.textContent).not.toContain("presets in this project yet");
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    expect(buttons()).toContain("Edit");
    expect(buttons()).not.toContain("New");
  });

  it("has no preset row for a Manager or a sub-agent whose spawner picked its own", async () => {
    await show(terminal({ role: "manager" }));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(presetLine()).toBeNull();
  });

  it("changes the terminal's preset from the row, drops what its last launch went without, and offers the restart", async () => {
    await agentPresetsStore.getState().load(PROJECT);
    const started = terminal({ presetId: "p1", presetMissing: [{ kind: "skill", name: "review", reason: "notInstalled" }] });
    terminalStatusStore.getState().set("t1", { state: "running" });
    await show({ ...started, launched: launchSettingsOf(started) });
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Restart now")).toBe(false);
    expect(missingBlock()).not.toBeNull();
    await act(async () => presetLine()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" })));
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.textContent);
    expect(options).toEqual(["No preset", "Frontend", "Backend"]);
    await act(async () => void [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === "Backend")!.click());
    expect(nodesStore.getState().nodes.t1?.payload).toMatchObject({ presetId: "p2", presetMissing: undefined });
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Backend"));
    expect(missingBlock()).toBeNull();
    // A launch setting like the others: the running terminal keeps the old one and offers to restart.
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Restart now")).toBe(true);
  });

  it("starts the next launch without a preset when None is chosen", async () => {
    await agentPresetsStore.getState().load(PROJECT);
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    await act(async () => presetLine()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" })));
    await act(async () => void [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === "No preset")!.click());
    expect((nodesStore.getState().nodes.t1?.payload as TerminalPayload).presetId).toBeUndefined();
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("No preset"));
  });

  it('offers another preset when its launch reported its preset gone', async () => {
    const gone: PresetMissing[] = [{ kind: "preset", name: "X", reason: "presetDeleted" }];
    await show(terminal({ presetId: "p1", presetMissing: gone }));
    await vi.waitFor(() => expect(presetLine()).not.toBeNull());
    expect(presetLine()?.dataset.preset).toBe("deleted");
    // The choice stands open for another, and the row says what it does meanwhile: nothing acts on top of a gone preset.
    expect(presetLine()?.textContent).toBe("Choose a preset");
    expect(host.textContent).toContain("Preset deleted: it starts without one");
    expect(host.textContent).not.toContain("Frontend");
    expect(host.textContent).not.toContain("Its own settings here act on top of the preset");
    // The preset's own entry is no missing item of the list below it.
    expect(missingBlock()).toBeNull();
  });

  it('offers another preset when the project\'s presets are read and lack it', async () => {
    await show(terminal({ presetId: "gone" }));
    await vi.waitFor(() => expect(presetLine()?.dataset.preset).toBe("deleted"));
    expect(presetLine()?.textContent).toBe("Choose a preset");
  });

  it('offers another preset as soon as the preset is deleted, the terminal still running', async () => {
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    await act(async () => void (await agentPresetsStore.getState().delete(PROJECT, "p1")));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Choose a preset"));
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

  it("opens the Library on its presets from its Edit", async () => {
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    const edit = [...presetLine()!.parentElement!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Edit")!;
    await act(async () => edit.click());
    const { workspaces, activeId } = workspacesStore.getState();
    expect(workspaces.find((w) => w.id === activeId)?.kind).toBe("library");
    expect(libraryPageStore.getState()).toMatchObject({ open: false, section: "presets" });
    // The preset it names, not the first of the list.
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "edit", projectId: PROJECT, presetId: "p1" });
  });

  it("names the preset's model, effort and permission where the terminal sets none of its own", async () => {
    savedPresets = storedWith({ ...preset("p1", "Frontend"), model: "claude-opus-5-6", effort: "high", permission: "edits" });
    await show(terminal({ presetId: "p1" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
    await vi.waitFor(() => expect(host.textContent).toContain(`${modelLabel("claude-opus-5-6")} · preset`));
    // Its effort is the preset's: the thumb rests on it, and the line under it says where it comes from.
    expect(host.querySelector("[role='slider'][aria-label='Effort']")?.getAttribute("aria-valuetext")).toBe("High");
    expect(host.querySelector("[data-effort-own]")?.textContent).toBe("From its preset");
    expect(host.textContent).toContain("Edit files · preset");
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
    const box = (id: string) => host.querySelector<HTMLElement>(`[data-extension="${id}"] [role="switch"]`);
    await vi.waitFor(() => expect(box("impeccable")).not.toBeNull());
    expect(host.textContent).toContain("Set by its preset: what the preset leaves out is off");
    expect(box("impeccable")?.getAttribute("aria-checked")).toBe("true");
    expect(box("frontend-design")?.getAttribute("aria-checked")).toBe("false");
    expect(box("frontend-design")?.hasAttribute("disabled")).toBe(true);
    expect(host.querySelector('[data-extension="frontend-design"]')?.textContent).toContain("Not in its preset");
    // Said once to the eye, by the note over the list: the row's own reason is its switch's description, for a screen reader.
    const reason = document.getElementById(box("frontend-design")!.getAttribute("aria-describedby")!);
    expect(reason?.textContent).toBe("Not in its preset");
    expect(reason?.className).toBe("sr-only");
    // The terminal's own switch turns off what its preset gives, for it alone: the preset is untouched.
    await act(async () => box("impeccable")!.click());
    expect(nodesStore.getState().nodes.t1?.payload).toMatchObject({ extensions: { skillsOff: ["impeccable"] } });
    expect(agentPresetsStore.getState().get(PROJECT, "p1")?.skills).toEqual(["impeccable"]);
  });

  it("starts a Codex terminal's lists from its preset: what the preset names is on, the rest off, and a switch is the terminal's own pick on top", async () => {
    savedPresets = storedWith({ ...preset("p9", "Reviewer"), agent: "codex", skills: ["review"] });
    mockIPC((cmd, args) => {
      if (cmd === "get_setting") return (args as { key: string }).key === presetsKey(PROJECT) ? savedPresets : null;
      if (cmd === "subagent_extras") return { skills: [{ name: "deploy", on: true }, { name: "review", on: false }], mcpServers: [], plugins: [] };
      if (cmd === "agent_models") return [];
      return undefined;
    });
    await show(terminal({ agent: "codex", presetId: "p9" }));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Reviewer"));
    const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Skills")!;
    await act(async () => tab.click());
    const box = (id: string) => host.querySelector<HTMLElement>(`[data-extension="${id}"] [role="switch"]`);
    await vi.waitFor(() => expect(box("review")).not.toBeNull());
    // Codex has deploy on and review off; the preset names review alone.
    expect(box("review")?.getAttribute("aria-checked")).toBe("true");
    expect(box("deploy")?.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("Set by its preset");
    // One switch stores the preset's set with that change: the preset's list is never lost to Codex's own defaults.
    await act(async () => box("deploy")!.click());
    expect(nodesStore.getState().nodes.t1?.payload).toMatchObject({ extras: { skills: ["deploy", "review"] } });
    expect(host.textContent).toContain("Chosen for this agent");
    expect(agentPresetsStore.getState().get(PROJECT, "p9")?.skills).toEqual(["review"]);
  });
});

describe("in the Chat view, over a canvas that may not be the agent's", () => {
  const buttons = () => [...presetLine()!.parentElement!.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent);
  const inChat = async (payload: TerminalPayload) => {
    await show(payload);
    await act(async () => root.render(<TerminalEdit nodeId="t1" />));
    await vi.waitFor(() => expect(presetLine()?.textContent).toBe("Frontend"));
  };

  it("goes to the preset in the Library for an agent of the open project, not for another project's", async () => {
    await inChat(terminal({ presetId: "p1" }));
    expect(buttons()).toContain("Edit");
    // Another project comes in the window: the Library would show that one's presets.
    await act(async () => workspacesStore.setState({ projectId: "proj2" }));
    expect(buttons()).not.toContain("Edit");
    expect(presetLine()?.textContent).toBe("Frontend");
  });

  it("says which plugin is missing without the install, whose terminal opens on the canvas under the view", async () => {
    const missing: PresetMissing[] = [{ kind: "plugin", name: "pl@market", reason: "notInstalled" }];
    await show(terminal({ presetId: "p1", presetMissing: missing }));
    await vi.waitFor(() => expect(missingItem("pl@market")?.querySelector("button")).toBeTruthy());
    await inChat(terminal({ presetId: "p1", presetMissing: missing }));
    expect(missingItem("pl@market")).not.toBeNull();
    expect(missingItem("pl@market")!.querySelector("button")).toBeNull();
  });
});
