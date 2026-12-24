// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { TooltipProvider } from "@/components/ui/tooltip";
import { goToPlane } from "@/notifications/go";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { workspacesStore } from "@/store/workspaces";
import { WaitingElsewhere } from "./WaitingElsewhere";

vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn(async () => undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const terminal = (workspaceId: string, name: string): NodeRecord => ({
  workspaceId,
  kind: "terminal",
  payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "" },
});

let host: HTMLDivElement;
let root: Root;
/** Rust's answer to `projects_of_nodes`. */
let rustProjects: Record<string, string>;

const wait = (nodeId: string, since = 0, message?: string) =>
  act(async () => agentActivityStore.getState().apply({ nodeId, activity: "waiting", since, ...(message ? { message } : {}) }));
const chip = () => host.querySelector<HTMLButtonElement>("[data-waiting-elsewhere]");
const openMenu = () => act(async () => chip()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
const menuRows = () => [...document.querySelectorAll<HTMLElement>("[data-waiting-elsewhere-row]")];

beforeEach(async () => {
  rustProjects = {};
  mockIPC((cmd) => (cmd === "projects_of_nodes" ? rustProjects : undefined));
  projectsStore.setState({
    view: "project",
    activeId: "p1",
    projects: [
      { id: "p1", name: "dummyPlane", path: "C:/dummyPlane", position: 0, lastOpenedAt: 2, workspaceCount: 1, missing: false, liveAgents: 0 },
      { id: "p2", name: "mk-webapp", path: "C:/mk-webapp", position: 1, lastOpenedAt: 1, workspaceCount: 1, missing: false, liveAgents: 0 },
    ],
  } as never);
  // p2 was open before p1: its tab w2 is remembered, its agents still run.
  workspaceProjectsStore.setState({ projectOf: { w2: "p2" } });
  workspacesStore.setState({
    projectId: "p1",
    activeId: "w1",
    workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }],
  });
  nodesStore.setState({ nodes: { batman: terminal("w1", "Batman"), robin: terminal("w2", "Robin"), cyborg: terminal("w2", "Cyborg"), raven: terminal("w9", "Raven") } });
  terminalStatusStore.setState({ statuses: Object.fromEntries(["batman", "robin", "cyborg", "raven"].map((id) => [id, { state: "running" }])) });
  agentActivityStore.setState({ activities: {} });
  vi.mocked(goToPlane).mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TooltipProvider>
        <WaitingElsewhere />
      </TooltipProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

describe("WaitingElsewhere", () => {
  it("shows nothing while no agent of another project waits, its live region already mounted", async () => {
    await wait("batman");
    expect(chip()).toBeNull();
    expect(host.querySelector("[aria-live]")).not.toBeNull();
  });

  it("counts the agents waiting in other projects, its name starting with the number it shows", async () => {
    await wait("robin", 1);
    await wait("cyborg", 2);
    expect(chip()!.getAttribute("aria-label")).toBe("2 waiting elsewhere");
    expect(chip()!.textContent).toBe("2waiting elsewhere");
    // It stays for as long as they wait.
    await act(async () => agentActivityStore.getState().apply({ nodeId: "robin", activity: "working", since: 3 }));
    expect(chip()!.getAttribute("aria-label")).toBe("1 waiting elsewhere");
    await act(async () => agentActivityStore.getState().apply({ nodeId: "cyborg", activity: "working", since: 4 }));
    expect(chip()).toBeNull();
  });

  it("lists each agent, its question and its project; a row opens that project on the agent", async () => {
    await wait("robin", 1, "Merge to main?");
    await openMenu();
    const [row] = menuRows();
    expect(row.textContent).toBe("Robin is waiting for youMerge to main?mk-webapp");
    await act(async () => row.click());
    expect(goToPlane).toHaveBeenCalledWith({ projectId: "p2", workspaceId: "w2", nodeId: "robin" }, "Robin");
  });

  it("asks Rust the project of a workspace read before it was known, and names it", async () => {
    rustProjects = { raven: "p2" };
    await wait("raven");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(workspaceProjectsStore.getState().projectOf.w9).toBe("p2");
    await openMenu();
    expect(menuRows()[0].querySelector("[data-project]")!.textContent).toBe("mk-webapp");
  });

  it("lists the project left behind as another one opens, through the real switch", async () => {
    // The presets of the project opened are not read here: their warning is noise.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mockIPC((cmd, args) => {
      if (cmd === "list_workspaces") {
        const { projectId } = args as { projectId: string };
        return projectId === "p2" ? [{ id: "w2", projectId: "p2", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }] : [];
      }
      if (cmd === "projects_of_nodes") return {};
      return null;
    });
    await wait("batman", 1, "Run the migration?");
    expect(chip()).toBeNull();
    await act(async () => projectsStore.getState().open("p2"));
    expect(workspacesStore.getState().projectId).toBe("p2");
    expect(chip()!.getAttribute("aria-label")).toBe("1 waiting elsewhere");
    await openMenu();
    const [row] = menuRows();
    expect(row.textContent).toBe("Batman is waiting for youRun the migration?dummyPlane");
    await act(async () => row.click());
    expect(goToPlane).toHaveBeenCalledWith({ projectId: "p1", workspaceId: "w1", nodeId: "batman" }, "Batman");
    warn.mockRestore();
  });

  it("lists the open project's agents too on the home screen", async () => {
    await wait("batman");
    expect(chip()).toBeNull();
    await act(async () => projectsStore.setState({ view: "home" }));
    expect(chip()!.getAttribute("aria-label")).toBe("1 waiting elsewhere");
  });
});
