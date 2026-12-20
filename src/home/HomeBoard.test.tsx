// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { openUrl } from "@tauri-apps/plugin-opener";
import { presetsKey } from "@/agentPresets/types";
import { agentsStore } from "@/agents/agentsStore";
import { openMemory } from "@/memory/memoryStore";
import { goToPlane } from "@/notifications/go";
import { AGENT_IDS } from "@/ipc/pty";
import type { Project } from "@/ipc/db";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { HomeScreen } from "./HomeScreen";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@/memory/memoryStore", () => ({ openMemory: vi.fn() }));
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn(() => Promise.resolve()), openNotification: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: Project = { id: "p1", name: "api", path: "C:/code/api", position: 0, lastOpenedAt: 1, workspaceCount: 1, missing: false, liveAgents: 1, liveAgentIds: ["t-thor"] };

let projects: Project[];
let settings: Record<string, unknown>;
let git: string | null;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  projects = [project];
  settings = {};
  git = "git version 2.47.0";
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  mockWindows("main");
  mockIPC(
    (cmd, args) => {
      if (cmd === "list_projects") return projects;
      if (cmd === "list_agents") return AGENT_IDS.map((id) => ({ id, available: id === "claude" }));
      if (cmd === "list_shells") return [];
      if (cmd === "diagnostics") return { git };
      if (cmd === "get_setting") return settings[(args as { key: string }).key] ?? null;
      if (cmd === "projects_of_nodes") return {};
      if (cmd === "plugin:window|is_maximized") return false;
    },
    { shouldMockEvents: true },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  workspaceProjectsStore.setState({ projectOf: {} });
  projectsStore.setState({ projects: [] });
});

const render = () => act(async () => root.render(<HomeScreen />));
const card = (name: string) => host.querySelector<HTMLElement>(`[data-home-card="${name}"]`);
const steps = () => [...card("set-up")!.querySelectorAll<HTMLElement>("li[data-step]")].map((li) => [li.dataset.step, li.dataset.done]);

function waitingThor() {
  nodesStore.setState({ nodes: { "t-thor": { workspaceId: "w1", kind: "terminal", payload: { title: "Thor", name: "Thor", agent: "claude", cwd: "C:/code/api", shell: "default", command: "" } } } });
  terminalStatusStore.setState({ statuses: { "t-thor": { state: "running" } } });
  agentActivityStore.setState({ activities: { "t-thor": { activity: "waiting", since: Date.now() - 120_000 } } });
  workspaceProjectsStore.setState({ projectOf: { w1: "p1" } });
}

it("shows nothing but the projects on a quiet machine with every step done", async () => {
  projects = [{ ...project, liveAgents: 0, liveAgentIds: [] }];
  settings = { "memory.instructions": "Be brief", [presetsKey("p1")]: { presets: [{ id: "a", name: "Reviewer", agent: "claude" }] } };
  await render();
  expect(host.querySelector("[data-project-card]")).not.toBeNull();
  expect(host.querySelector("[data-home-card]")).toBeNull();
  expect(host.querySelector("[data-home-status]")).toBeNull();
});

it("lists the steps left, counts them, and takes each to where the app already does it", async () => {
  git = null;
  await render();
  expect(steps()).toEqual([
    ["agent", "true"],
    ["git", "false"],
    ["project", "true"],
    ["instructions", "false"],
    ["preset", "false"],
  ]);
  expect(card("set-up")!.textContent).toContain("2 of 5");
  await act(async () => card("set-up")!.querySelector<HTMLElement>("[data-act='git']")!.click());
  expect(openUrl).toHaveBeenCalledWith("https://git-scm.com/download/win");
  // Instructions are a project's page: the last project opens first.
  const open = vi.spyOn(projectsStore.getState(), "open").mockResolvedValue();
  await act(async () => card("set-up")!.querySelector<HTMLElement>("[data-act='instructions']")!.click());
  expect(open).toHaveBeenCalledWith("p1");
  expect(openMemory).toHaveBeenCalledWith("instructions");
  open.mockRestore();
});

it("says who waits, where and since when, and goes there", async () => {
  waitingThor();
  await render();
  const needs = card("needs-you")!;
  expect(needs.textContent).toMatch(/Thor.*api.*Waiting since \d\d:\d\d/);
  expect(host.querySelector("[data-home-status]")!.textContent).toBe("1 needs you · 1 live agent");
  expect(card("live-agents")!.textContent).toContain("2 min");
  await act(async () => needs.querySelector<HTMLElement>("[data-agent='t-thor']")!.click());
  expect(goToPlane).toHaveBeenCalledWith({ projectId: "p1", workspaceId: "w1", nodeId: "t-thor" }, "Thor");
});

it("draws a dash and why for what it does not know yet", async () => {
  waitingThor();
  await render();
  expect(card("week")!.textContent).toContain("—");
  expect(card("week")!.textContent).toContain("Shows after Claude's first answer");
  expect(card("memory")!.textContent).toContain("Not measured yet");
});

it("counts an agent of a canvas not read, in a row that opens its project", async () => {
  await render();
  const row = card("live-agents")!.querySelector<HTMLElement>("[data-unread='p1']")!;
  expect(row.textContent).toBe("1 more in api");
  const open = vi.spyOn(projectsStore.getState(), "open").mockResolvedValue();
  await act(async () => row.click());
  expect(open).toHaveBeenCalledWith("p1");
  open.mockRestore();
});
