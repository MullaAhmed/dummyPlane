// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { getByRole } from "@/lib/a11y";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { openCodeWorkspace } from "@/studio/navigate";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { ActivityRail } from "./ActivityRail";

// Excalidraw does not load under Vitest (roughjs); the rail only reaches it through the settings menu's actions.
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/studio/navigate", () => ({ openCodeWorkspace: vi.fn(async () => undefined) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => mockIPC(() => undefined));
afterEach(() => clearMocks());

it("toggles the agents panel and shows how many agents wait", async () => {
  await nodesStore.getState().create("alan", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Alan", name: "Alan", agent: "codex", cwd: "C:/code", shell: "default", command: "" },
  });
  terminalStatusStore.getState().set("alan", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "alan", activity: "waiting", since: 0 });
  canvasStore.getState().setNodeIds(["alan"]);
  agentsPanelStore.setState({ open: false, filter: "all" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ActivityRail />));
  // The name carries the pip's number (WCAG 2.5.3 label in name).
  const agents = getByRole(host, "button", "Agents, 1 waiting");
  expect(agents.querySelector("[data-pip]")?.textContent).toBe("1");
  await act(async () => agents.click());
  expect(agentsPanelStore.getState().open).toBe(true);
  expect(host.querySelector('[aria-label="Settings"]')).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("opens the memory, which holds the notes, in its workspace tab, and shows when it is on screen", async () => {
  projectsStore.setState({ activeId: "p1" });
  const openNotes = vi.fn(async () => "n1");
  workspacesStore.setState({ openNotes, activeId: "w1", workspaces: [{ id: "n1", projectId: "p1", name: "Notes", position: 1, pantheon: null, kind: "notes", folder: null }] } as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ActivityRail />));
  const notes = host.querySelector<HTMLButtonElement>('[aria-label="Memory"]')!;
  // A workspace it goes to, not a toggle: it says where the user is (aria-current), never "not pressed" (P2-7).
  expect(notes.hasAttribute("aria-pressed")).toBe(false);
  expect(notes.hasAttribute("aria-current")).toBe(false);
  await act(async () => notes.click());
  expect(openNotes).toHaveBeenCalled();
  await act(async () => workspacesStore.setState({ activeId: "n1" }));
  expect(notes.getAttribute("aria-current")).toBe("page");
  expect(notes.hasAttribute("aria-pressed")).toBe(false);
  await act(async () => root.unmount());
  host.remove();
});

it("shows when the Settings tab is on screen: the gear says where the user is, as the Memory button does", async () => {
  projectsStore.setState({ activeId: "p1" });
  workspacesStore.setState({
    activeId: "w1",
    workspaces: [
      { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null },
      { id: "s1", projectId: "p1", name: "Settings", position: 1, pantheon: null, kind: "settings", folder: null },
      { id: "n1", projectId: "p1", name: "Notes", position: 2, pantheon: null, kind: "notes", folder: null },
    ],
  } as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ActivityRail />));
  const gear = host.querySelector<HTMLButtonElement>("[data-settings-toggle]")!;
  expect(gear.hasAttribute("aria-current")).toBe(false);
  expect(gear.hasAttribute("aria-pressed")).toBe(false);
  await act(async () => workspacesStore.setState({ activeId: "s1" }));
  expect(gear.getAttribute("aria-current")).toBe("page");
  expect(gear.hasAttribute("aria-pressed")).toBe(false);
  // Only the Settings tab lights it, and the Memory button stays unlit then.
  expect(host.querySelector('[aria-label="Memory"]')!.hasAttribute("aria-current")).toBe(false);
  await act(async () => workspacesStore.setState({ activeId: "n1" }));
  expect(gear.hasAttribute("aria-current")).toBe(false);
  expect(host.querySelector('[aria-label="Memory"]')!.getAttribute("aria-current")).toBe("page");
  await act(async () => workspacesStore.setState({ activeId: "w1" }));
  expect(gear.hasAttribute("aria-current")).toBe(false);
  projectsStore.setState({ activeId: null });
  await act(async () => root.unmount());
  host.remove();
});

it("opens the code studio", async () => {
  projectsStore.setState({ activeId: "p1" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ActivityRail />));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Code Studio"]')!.click());
  expect(openCodeWorkspace).toHaveBeenCalled();
  projectsStore.setState({ activeId: null });
  await act(async () => root.unmount());
  host.remove();
});
