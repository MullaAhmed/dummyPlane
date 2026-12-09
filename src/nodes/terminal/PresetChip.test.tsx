// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore } from "@/agentPresets/store";
import { presetsKey, type AgentPreset } from "@/agentPresets/types";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { PresetChip } from "./PresetChip";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" }, mutateElement: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
let host: HTMLDivElement;
let root: Root;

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

const terminal = (patch: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "Batman", name: "Batman", agent: "claude", cwd: "D:/repo", shell: "default", command: "", ...patch });

beforeEach(() => {
  mockIPC((cmd, args) => (cmd === "get_setting" && (args as { key: string }).key === presetsKey(PROJECT) ? { presets: [preset("p1", "Frontend reviewer")], defaultId: null, subagentDefaultId: null } : null));
  projectsStore.setState({ projects: [{ id: PROJECT, name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: PROJECT, view: "project" });
  workspacesStore.setState({ projectId: PROJECT, workspaces: [{ id: "w1", projectId: PROJECT, name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }], activeId: "w1" });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  clearMocks();
});

async function show(payload: TerminalPayload) {
  nodesStore.setState({ nodes: { t1: { workspaceId: "w1", kind: "terminal", payload } } });
  await act(async () => root.render(<PresetChip nodeId="t1" payload={payload} />));
}

const chip = () => host.querySelector<HTMLElement>("[data-preset-chip]");

it("names the preset a terminal started from, quietly, once the repo's presets are read", async () => {
  await show(terminal({ presetId: "p1" }));
  await vi.waitFor(() => expect(chip()?.textContent).toBe("Frontend reviewer"));
  expect(chip()?.dataset.presetChip).toBe("p1");
  expect(host.querySelector("[data-preset-chip-missing]")).toBeNull();
});

it("carries the warning when its launch went without something the preset names", async () => {
  await show(terminal({ presetId: "p1", presetMissing: [{ kind: "plugin", name: "figma@claude", reason: "notInstalled" }] }));
  await vi.waitFor(() => expect(chip()).not.toBeNull());
  expect(host.querySelector("[data-preset-chip-missing]")).not.toBeNull();
});

it("says nothing for a preset the repo no longer has, which the Edit panel's row says", async () => {
  await show(terminal({ presetId: "gone" }));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
  expect(chip()).toBeNull();
});
