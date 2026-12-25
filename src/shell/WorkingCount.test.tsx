// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { subagentNodesStore } from "@/nodes/subagent/store";
import { WorkingCount } from "./WorkingCount";

// Excalidraw does not load under Vitest (roughjs); the count only reaches it through the panel's state.
vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  agentsPanelStore.setState({ open: false, filter: "all" });
  canvasStore.getState().setNodeIds([]);
});
afterEach(() => clearMocks());

async function agent(id: string, activity: "working" | "waiting" | "idle", kind: "claude" | "shell" = "claude") {
  await nodesStore.getState().create(id, {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: id, name: id, agent: kind, cwd: "C:/code", shell: "default", command: "" },
  });
  terminalStatusStore.getState().set(id, { state: "running" });
  agentActivityStore.getState().apply({ nodeId: id, activity, since: 1 });
}

async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<WorkingCount />));
  return {
    host,
    count: () => host.querySelector<HTMLButtonElement>("[data-working-count]"),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

it("stays at 0 while no agent works, with the resting ring: waiting, resting and plain consoles do not count", async () => {
  await agent("ada", "waiting");
  await agent("bob", "idle");
  await agent("console", "working", "shell");
  canvasStore.getState().setNodeIds(["ada", "bob", "console"]);
  const bar = await mount();
  const dot = () => bar.count()!.querySelector("[data-status]")!.getAttribute("data-status");
  // The first figure is the work; the one waiting stands in the second.
  expect(bar.count()!.textContent).toBe("01");
  expect(bar.count()!.getAttribute("aria-label")).toBe("0 agents working, 1 needs you");
  expect(dot()).toBe("idle");
  await act(async () => agentActivityStore.getState().apply({ nodeId: "bob", activity: "working", since: 2 }));
  expect(bar.count()!.textContent).toBe("11");
  expect(dot()).toBe("working");
  await bar.unmount();
});

it("shows the number of agents working on the canvas, named with that number first", async () => {
  await agent("ada", "working");
  canvasStore.getState().setNodeIds(["ada"]);
  const bar = await mount();
  expect(bar.count()!.textContent).toBe("1");
  expect(bar.count()!.getAttribute("aria-label")).toBe("1 agent working");
  await agent("bob", "working");
  await act(async () => canvasStore.getState().setNodeIds(["ada", "bob"]));
  expect(bar.count()!.textContent).toBe("2");
  expect(bar.count()!.getAttribute("aria-label")).toBe("2 agents working");
  // The word on screen is the number alone: the accessible name starts with it (WCAG 2.5.3).
  expect(bar.count()!.getAttribute("aria-label")!.startsWith(bar.count()!.textContent!)).toBe(true);
  await bar.unmount();
});

it("counts the agents of the canvas on screen only", async () => {
  await agent("ada", "working");
  await agent("bob", "working");
  canvasStore.getState().setNodeIds(["ada"]);
  const bar = await mount();
  expect(bar.count()!.textContent).toBe("1");
  await bar.unmount();
});

it("opens the Agents panel on everyone, and shuts it, counting a running sub-agent with its agent", async () => {
  await agent("ada", "working");
  await agent("bob", "idle");
  canvasStore.getState().setNodeIds(["ada", "bob"]);
  subagentNodesStore.getState().upsert({ nodeId: "ada", agentId: "s1", agentType: "Explore", description: "Find it", state: "running" });
  subagentNodesStore.getState().upsert({ nodeId: "ada", agentId: "s2", agentType: "Plan", state: "done" });
  agentsPanelStore.setState({ open: false, view: "projects", filter: "waiting" });
  const bar = await mount();
  expect(bar.count()!.textContent).toBe("2");
  expect(bar.count()!.getAttribute("aria-expanded")).toBe("false");
  await act(async () => bar.count()!.click());
  expect(agentsPanelStore.getState()).toMatchObject({ open: true, view: "agents", filter: "all" });
  expect(bar.count()!.getAttribute("aria-expanded")).toBe("true");
  await act(async () => bar.count()!.click());
  expect(agentsPanelStore.getState().open).toBe(false);
  await bar.unmount();
  subagentNodesStore.getState().forgetNode("ada");
});

it("off the canvas, counts the last canvas shown", async () => {
  await agent("ada", "working");
  workspacesStore.setState({ activeId: null, lastCanvasId: "w1" });
  const bar = await mount();
  expect(bar.count()!.textContent).toBe("1");
  await bar.unmount();
  workspacesStore.setState({ lastCanvasId: null });
});

it("says in a second figure how many need the person, as the panel's Needs you does, and nothing when none does", async () => {
  await agent("ada", "working");
  await agent("bob", "waiting");
  canvasStore.getState().setNodeIds(["ada", "bob"]);
  const bar = await mount();
  expect(bar.host.querySelector("[data-need-count]")!.textContent).toBe("1");
  expect(bar.count()!.getAttribute("aria-label")).toBe("1 agent working, 1 needs you");
  await act(async () => bar.count()!.click());
  expect(agentsPanelStore.getState().open).toBe(true);
  await act(async () => agentActivityStore.getState().apply({ nodeId: "bob", activity: "idle", since: 2 }));
  expect(bar.host.querySelector("[data-need-count]")).toBeNull();
  expect(bar.count()!.getAttribute("aria-label")).toBe("1 agent working");
  await bar.unmount();
});
