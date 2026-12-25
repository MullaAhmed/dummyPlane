// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { agentActivityStore } from "@/store/agentActivity";
import { projectsStore } from "@/store/projects";
import { ProjectPicker } from "./ProjectPicker";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Opening the menu reads the projects again: Rust answers what the store holds.
beforeEach(() => mockIPC((cmd) => (cmd === "list_projects" ? projectsStore.getState().projects : undefined)));
afterEach(() => {
  agentActivityStore.setState({ activities: {} });
  clearMocks();
  vi.restoreAllMocks();
});

it("names the open project in the title bar, lists the projects with their path and how many of their agents work, with no Close", async () => {
  const project = (id: string, name: string, position: number, liveAgentIds: string[]) => ({ id, name, path: `C:/code/${name}`, position, lastOpenedAt: 1, workspaceCount: 1, missing: false, liveAgents: liveAgentIds.length, liveAgentIds });
  projectsStore.setState({ projects: [project("p1", "mk-webapp", 0, ["a", "b", "c"]), project("p2", "api", 1, ["d"]), project("p3", "docs", 2, ["e"])], activeId: "p1" } as never);
  for (const [nodeId, activity] of [["a", "working"], ["b", "working"], ["c", "idle"], ["d", "working"], ["e", "waiting"]] as const) {
    agentActivityStore.getState().apply({ nodeId, activity, since: 1 });
  }
  const refresh = vi.spyOn(projectsStore.getState(), "refresh");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectPicker />));
  const trigger = host.querySelector("button")!;
  expect(trigger.textContent).toBe("mk-webapp");
  await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  // Which agents run is asked again at each opening.
  expect(refresh).toHaveBeenCalled();
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  // Each row ends on its working count, said in words to a screen reader; none when nothing works, and no Close.
  expect(items.map((i) => i.textContent)).toEqual([
    "mk-webappC:/code/mk-webapp22 agents working",
    "apiC:/code/api11 agent working",
    "docsC:/code/docs",
    "All projects…",
    "Add a project…",
  ]);
  expect(items[0].getAttribute("aria-current")).toBe("true");
  expect(document.querySelector("[data-close-project]")).toBeNull();
  // A count follows the agents while the menu is open.
  await act(async () => agentActivityStore.getState().apply({ nodeId: "a", activity: "idle", since: 2 }));
  expect(document.querySelector("[data-current-project] [data-working]")!.textContent).toBe("11 agent working");
  await act(async () => root.unmount());
  host.remove();
});

it("greys a project whose folder is gone and says so in its hint", async () => {
  projectsStore.setState({
    projects: [
      { id: "p1", name: "a", path: "C:/a", position: 0, lastOpenedAt: 2, workspaceCount: 1, missing: false, liveAgents: 0 },
      { id: "p2", name: "acme-docs", path: "C:/docs", position: 1, lastOpenedAt: 1, workspaceCount: 1, missing: true, liveAgents: 0 },
    ],
    activeId: "p1",
  } as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectPicker />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const gone = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith("acme-docs"))!;
  expect(gone.hasAttribute("data-disabled")).toBe(true);
  await act(async () => gone.parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Folder not found");
  await act(async () => root.unmount());
  host.remove();
});

it("does not reopen the project already open when its row is picked, and tells when opening another fails", async () => {
  projectsStore.setState({
    projects: [
      { id: "p1", name: "a", path: "C:/a", position: 0, lastOpenedAt: 2, workspaceCount: 1, missing: false, liveAgents: 0 },
      { id: "p2", name: "b", path: "C:/b", position: 1, lastOpenedAt: 1, workspaceCount: 1, missing: false, liveAgents: 0 },
    ],
    activeId: "p1",
  } as never);
  const open = vi.spyOn(projectsStore.getState(), "open").mockRejectedValue(new Error("nope"));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectPicker />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  let items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((i) => i.textContent)).toEqual(["aC:/a", "bC:/b", "All projects…", "Add a project…"]);
  await act(async () => items[0].click());
  expect(open).not.toHaveBeenCalled();
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  await act(async () => items[1].click());
  expect(open).toHaveBeenCalledWith("p2");
  expect(toast.error).toHaveBeenCalled();
  await act(async () => root.unmount());
  host.remove();
});

/** The folders the open menu lists, top to bottom: the last menu in the document is the one just opened. */
const listedPaths = () => {
  const menus = [...document.querySelectorAll('[role="menu"]')];
  return [...(menus[menus.length - 1]?.querySelectorAll<HTMLElement>("[data-path]") ?? [])].map((path) => path.textContent);
};

it("keeps the projects where they are, in the home screen's order, whichever was opened last", async () => {
  const project = (id: string, name: string, position: number, lastOpenedAt: number) => ({ id, name, path: `C:/${name}`, position, lastOpenedAt, workspaceCount: 1, missing: false, liveAgents: 0 });
  // The store's order is the home screen's (by position); the one opened last is in the middle, the oldest first.
  const projects = [project("p1", "atlas", 0, 1), project("p2", "birch", 1, 30), project("p3", "cedar", 2, 20), project("p4", "delta", 3, 10)];
  const order = ["C:/atlas", "C:/birch", "C:/cedar", "C:/delta"];
  // Another project open, opened last or not: every row is where it was.
  for (const activeId of ["p2", "p4"]) {
    projectsStore.setState({ projects, activeId } as never);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ProjectPicker />));
    await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(listedPaths(), activeId).toEqual(order);
    await act(async () => root.unmount());
    host.remove();
  }
});

it("lists every project, past eight", async () => {
  const projects = Array.from({ length: 11 }, (_, i) => ({ id: `p${i}`, name: `n${i}`, path: `C:/n${i}`, position: i, lastOpenedAt: i, workspaceCount: 1, missing: false, liveAgents: 0 }));
  projectsStore.setState({ projects, activeId: "p0" } as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectPicker />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(listedPaths().length).toBe(11);
  await act(async () => root.unmount());
  host.remove();
});
