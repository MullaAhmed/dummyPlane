// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { requestUi } from "@/commands/uiRequests";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { AGENT_IDS } from "@/ipc/pty";
import { projectsStore } from "@/store/projects";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { agentsStore } from "./agentsStore";
import { AgentMenu } from "./AgentMenu";
import { launchFolderStore } from "./launchFolder";
import { placeFleet } from "./quickActions";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
vi.mock("./quickActions", () => ({ placeFleet: vi.fn() }));
vi.mock("@/studio/placeMarkdown", () => ({ placeMarkdown: vi.fn(() => Promise.resolve()) }));
vi.mock("@/canvas/arrive", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/canvas/arrive")>()), arrive: vi.fn(() => true) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const type = (id: string, name: string, description: string, over: Partial<FleetType> = {}): FleetType => ({
  id,
  name,
  description,
  playbook: "",
  roles: [],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
  ...over,
});
const audit = type("t-audit", "Design audit", "A rendered, multi-skill design audit");
const bugs = type("t-bugs", "Bug sweep", "");

let host: HTMLDivElement;
let root: Root;

/** The project p1 is shown, its fleet types read (none: the repo has none). */
const repoWith = (types: FleetType[]) => {
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }], activeId: "w1", status: "ready" });
  fleetTypesStore.setState({ byProject: { p1: { types } }, status: { p1: "ready" } });
};

beforeEach(() => {
  vi.mocked(placeFleet).mockClear();
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  uiStore.getState().setPlacing(null);
  projectsStore.setState({ projects: [], activeId: null });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null, status: "loading" });
  fleetTypesStore.setState({ byProject: {}, status: {} });
  launchFolderStore.setState({ projectId: null, recent: [], loaded: false });
  mockIPC((cmd) => {
    if (cmd === "list_agents") return AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "shell" }));
    if (cmd === "list_shells") return ["powershell"];
    return undefined;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
  document.body.replaceChildren();
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

const openMenu = async () => {
  await act(async () => root.render(<AgentMenu answersRequests trigger={() => <button type="button">open</button>} />));
  await act(async () => host.querySelector("button")!.click());
};
const fleetRow = () => document.body.querySelector<HTMLButtonElement>("[data-fleet-pick]")!;
const picks = () => [...document.body.querySelectorAll<HTMLButtonElement>("[data-fleet-type-pick]")];
const pick = (id: string) => picks().find((b) => b.dataset.fleetTypePick === id)!;
const menuOpen = () => document.body.querySelector('[data-slot="popover-content"]') !== null;

describe("Fleet in the ＋ menu, with no fleet type in the repo", () => {
  it("places a Generic fleet at once, with no extra click and no chevron", async () => {
    repoWith([]);
    await openMenu();
    expect(fleetRow().querySelector("svg.lucide-chevron-right")).toBeNull();
    await act(async () => fleetRow().click());
    expect(picks()).toEqual([]);
    expect(uiStore.getState().placing).toEqual({ fleet: true });
    expect(menuOpen()).toBe(false);
  });

  it("does the same while the fleet types are still being read", async () => {
    // The read never ends: the repo's types are unknown, so none is offered.
    mockIPC((cmd, args) => {
      if ((args as { key?: string } | undefined)?.key?.startsWith("fleetTypes.")) return new Promise(() => undefined);
      return cmd === "list_agents" ? AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "shell" })) : cmd === "list_shells" ? ["powershell"] : undefined;
    });
    workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }], activeId: "w1", status: "ready" });
    await openMenu();
    expect(fleetTypesStore.getState().status.p1).toBe("loading");
    await act(async () => fleetRow().click());
    expect(uiStore.getState().placing).toEqual({ fleet: true });
  });
});

describe("Fleet in the ＋ menu, with fleet types in the repo", () => {
  beforeEach(() => repoWith([audit, bugs]));

  it("opens the fleet types instead of placing a fleet: Generic first, then each type with its line", async () => {
    await openMenu();
    expect(fleetRow().querySelector("svg.lucide-chevron-right")).not.toBeNull();
    await act(async () => fleetRow().click());
    expect(uiStore.getState().placing).toBeNull();
    expect(picks().map((b) => b.dataset.fleetTypePick)).toEqual(["generic", "t-audit", "t-bugs"]);
    expect(picks().map((b) => b.textContent)).toEqual([
      "GenericPlans with you; agents work in lanes, a Manager merges",
      "DDesign auditA rendered, multi-skill design audit",
      // A type with no description says what it holds.
      "BBug sweepNo lanes or phases yet",
    ]);
    // Each type has a mark of its own, its first letter: the one glyph on every row told none apart. Generic keeps the fleet's.
    expect(picks().map((b) => b.querySelector("[data-fleet-chip]")?.textContent)).toEqual(["", "D", "B"]);
    expect(pick("generic").querySelector("svg.lucide-network")).not.toBeNull();
    expect(pick("t-audit").querySelector("svg")).toBeNull();
    // The name is one line; a long description wraps to two lines and then ends in an ellipsis, never a hard clip at the popover's edge (audit 3 R-3).
    expect(pick("t-audit").querySelectorAll("span.truncate")).toHaveLength(1);
    expect(pick("t-audit").querySelectorAll("span.line-clamp-2")).toHaveLength(1);
    expect(pick("generic").querySelectorAll("span.line-clamp-2")).toHaveLength(1);
    // The list is one track that may shrink: a line wider than the popover wraps inside it, it does not widen the list.
    expect(pick("generic").closest("[role=group]")?.className).toContain("grid-cols-1");
    expect(document.body.textContent).toContain("Click the canvas to place it");
  });

  it("gives the keyboard to Generic, so Enter alone makes the fleet it always made", async () => {
    await openMenu();
    await act(async () => fleetRow().click());
    expect(document.activeElement).toBe(pick("generic"));
  });

  it("places a Generic fleet from Generic's row, without a type", async () => {
    await openMenu();
    await act(async () => fleetRow().click());
    await act(async () => pick("generic").click());
    expect(uiStore.getState().placing).toEqual({ fleet: true });
    expect(menuOpen()).toBe(false);
  });

  it("places a fleet of the type picked", async () => {
    await openMenu();
    await act(async () => fleetRow().click());
    await act(async () => pick("t-audit").click());
    expect(uiStore.getState().placing).toEqual({ fleet: true, fleetTypeId: "t-audit" });
    expect(menuOpen()).toBe(false);
  });

  it("gives the keyboard back to the Fleet row when Back leaves the types", async () => {
    await openMenu();
    fleetRow().focus();
    await act(async () => fleetRow().click());
    await act(async () => document.body.querySelector<HTMLButtonElement>("[data-slot='popover-content'] button")!.click());
    expect(picks()).toEqual([]);
    expect(document.activeElement).toBe(fleetRow());
  });

  it("places where the radial menu was pressed, with the type, and Generic with none", async () => {
    const at = { x: 30, y: 40 };
    await openMenu();
    await act(async () => requestUi({ kind: "agentMenu", view: "agents", at }));
    await act(async () => fleetRow().click());
    expect(document.body.textContent).toContain("launched where you clicked");
    await act(async () => pick("t-bugs").click());
    expect(placeFleet).toHaveBeenLastCalledWith(at, "t-bugs");
    expect(uiStore.getState().placing).toBeNull();
    await act(async () => requestUi({ kind: "agentMenu", view: "agents", at }));
    await act(async () => fleetRow().click());
    await act(async () => pick("generic").click());
    expect(placeFleet).toHaveBeenLastCalledWith(at);
  });
});
