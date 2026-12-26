// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentsStore } from "@/agents/agentsStore";
import { placeFleet } from "@/agents/quickActions";
import { canvasOnScreen } from "@/canvas/canvasOnScreen";
import { StartFleetButton } from "@/fleetTypes/StartFleetButton";
import { settingsPageStore } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { LibraryHost, LibraryWorkspace } from "./LibraryPage";
import { closeLibrary, libraryPageStore, openLibrary } from "./libraryPageStore";
import { LIBRARY_SECTIONS } from "./sections";

vi.mock("@excalidraw/excalidraw", () => ({}));
// Bringing a canvas back is `canvasOnScreen`'s: here it only comes.
vi.mock("@/canvas/canvasOnScreen", () => ({ canvasOnScreen: vi.fn(async () => ({})) }));
vi.mock("@/agents/quickActions", async (real) => ({ ...(await real<typeof import("@/agents/quickActions")>()), placeFleet: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CANVAS: Workspace = { id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null };
const library = () => workspacesStore.getState().workspaces.filter((w) => w.kind === "library");

let host: HTMLDivElement;
let root: Root;
let calls: string[];

beforeEach(() => {
  calls = [];
  mockIPC((cmd) => {
    calls.push(cmd);
    return cmd === "list_agents" || cmd === "list_shells" ? [] : null;
  });
  projectsStore.setState({
    projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: "p1",
    view: "project",
  });
  workspacesStore.setState({ projectId: "p1", workspaces: [CANVAS], activeId: "w1", status: "ready" });
  agentsStore.setState({ agents: [{ id: "claude", available: true }], shells: [], loaded: true });
  libraryPageStore.setState({ open: false, section: "presets" });
  settingsPageStore.setState({ open: false, section: null });
  vi.mocked(placeFleet).mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  clearMocks();
});

describe("opening the Library", () => {
  it("is one tab of the project, on the section asked for, and stores nothing", () => {
    openLibrary("skills");
    openLibrary();
    expect(library()).toHaveLength(1);
    expect(workspacesStore.getState().activeId).toBe(library()[0].id);
    // With no section, the one shown last.
    expect(libraryPageStore.getState()).toEqual({ open: false, section: "skills" });
    expect(calls).not.toContain("create_workspace");
  });

  it("closes as a tab does, nothing deleted from the database", async () => {
    openLibrary();
    await workspacesStore.getState().remove(library()[0].id);
    expect(library()).toEqual([]);
    expect(workspacesStore.getState().activeId).toBe("w1");
    expect(calls).not.toContain("delete_workspace");
  });

  it("is a page over Home with no project on screen, and Settings and it are never open together", async () => {
    projectsStore.setState({ view: "home" });
    settingsPageStore.setState({ open: true });
    await act(async () => root.render(<LibraryHost />));
    await act(async () => openLibrary("plugins"));
    expect(settingsPageStore.getState().open).toBe(false);
    expect(document.querySelector("[data-library-page]")).not.toBeNull();
    expect(library()).toEqual([]);
    await act(async () => settingsPageStore.setState({ open: true }));
    expect(libraryPageStore.getState().open).toBe(false);
    closeLibrary();
  });
});

describe("the page", () => {
  it("has a tab for each section, one mounted at a time", async () => {
    await act(async () => root.render(<LibraryWorkspace />));
    expect([...document.querySelectorAll("[data-library-tab]")].map((tab) => tab.textContent)).toEqual(["Presets", "Fleet types", "Skills", "Plugins", "Shared"]);
    expect(LIBRARY_SECTIONS.map((section) => section.id)).toEqual(["presets", "fleets", "skills", "plugins", "shared"]);
    await vi.waitFor(() => expect(document.querySelector("[data-agent-presets]")).not.toBeNull(), { timeout: 15_000 });
    await act(async () => openLibrary("fleets"));
    await vi.waitFor(() => expect(document.querySelector("[data-fleet-types]")).not.toBeNull(), { timeout: 15_000 });
    expect(document.querySelector("[data-agent-presets]")).toBeNull();
  }, 30_000);
});

describe("Start a Fleet, on a type's page", () => {
  const button = () => host.querySelector<HTMLButtonElement>("[data-start-fleet]")!;

  it("brings the last canvas back and places a Fleet of the type", async () => {
    openLibrary("fleets");
    await act(async () => root.render(<StartFleetButton name="Design audit" typeId="t1" />));
    expect(button().getAttribute("aria-label")).toContain("Design audit");
    await act(async () => button().click());
    await vi.waitFor(() => expect(placeFleet).toHaveBeenCalledExactlyOnceWith(undefined, "t1"));
    expect(canvasOnScreen).toHaveBeenCalled();
  });

  it("is greyed with no canvas, and places nothing", async () => {
    workspacesStore.setState({ workspaces: [], activeId: null });
    await act(async () => root.render(<StartFleetButton name="Generic" />));
    expect(button().disabled).toBe(true);
    await act(async () => button().click());
    expect(placeFleet).not.toHaveBeenCalled();
  });
});
