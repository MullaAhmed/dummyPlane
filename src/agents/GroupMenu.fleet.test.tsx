// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentsStore } from "./agentsStore";
import { canvasStore } from "@/canvas/canvasStore";
import { addFleetToGroup } from "@/fleet/fleets";
import { fleetTypesStore } from "@/fleetTypes/store";
import { getSetting } from "@/ipc/db";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { workspacesStore } from "@/store/workspaces";
import { GroupMenu } from "./GroupMenu";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./groups", async (importOriginal) => ({ ...(await importOriginal<typeof import("./groups")>()), addAgentToGroup: vi.fn(() => Promise.resolve()) }));
vi.mock("@/fleet/fleets", () => ({ addFleetToGroup: vi.fn(() => Promise.resolve("chef")) }));
vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn(() => Promise.resolve()) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const type = (id: string, name: string, description: string): FleetType => ({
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
});

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  // A CLI that runs a Fleet is installed: without one, the item is greyed.
  mockIPC((cmd) => (cmd === "list_agents" ? [{ id: "claude", available: true }] : []));
  agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true } as never);
  vi.clearAllMocks();
  canvasStore.setState({ frames: [{ id: "g", name: "G", x: 0, y: 0, width: 1, height: 1, group: { role: "general", pantheon: "greek" }, memberIds: [] }] as never });
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }], activeId: "w1", status: "ready" });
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

const repoWith = (types: FleetType[]) => fleetTypesStore.setState({ byProject: { p1: { types } }, status: { p1: "ready" } });
const openMenu = async () => {
  await act(async () => root.render(<GroupMenu groupId="g" />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
};
// A plain item, not the trigger of a submenu: both are menu items to a screen reader.
const plainItem = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]')].find((i) => i.textContent === "Link a Fleet");
const subTrigger = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-sub-trigger"]')].find((i) => i.textContent === "Link a Fleet");
const openTypes = async () => {
  await openMenu();
  await act(async () => void subTrigger()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
};
const picks = () => [...document.querySelectorAll<HTMLElement>('[data-fleet-types] [role="menuitem"]')];

describe("Link a Fleet in the group menu", () => {
  it("greys Link a Fleet and says what it needs, in words, while no installed CLI can run one", async () => {
    agentsStore.setState({ agents: [{ id: "claude", available: false }, { id: "codex", available: false }], loaded: true } as never);
    mockIPC((cmd) => (cmd === "list_agents" ? [{ id: "claude", available: false }, { id: "codex", available: false }] : []));
    await openMenu();
    const item = document.querySelector<HTMLElement>("[data-fleet-needs]")!;
    expect(item.hasAttribute("data-disabled")).toBe(true);
    expect(item.textContent).toBe("Link a FleetNeeds a CLI that runs Fleets: Claude or Codex");
  });

  it("links a Generic fleet at once, an item like any other, when the repo has no fleet type", async () => {
    repoWith([]);
    await openMenu();
    expect(subTrigger()).toBeUndefined();
    await act(async () => plainItem()!.click());
    expect(addFleetToGroup).toHaveBeenCalledExactlyOnceWith("g");
  });

  it("is the same while the fleet types are still being read", async () => {
    // The read never ends: the repo's types are unknown, so none is offered.
    vi.mocked(getSetting).mockReturnValue(new Promise(() => undefined));
    await openMenu();
    expect(fleetTypesStore.getState().status.p1).toBe("loading");
    expect(subTrigger()).toBeUndefined();
    await act(async () => plainItem()!.click());
    expect(addFleetToGroup).toHaveBeenCalledExactlyOnceWith("g");
  });

  it("is a submenu once the repo has a fleet type: Generic first, then each type with its line", async () => {
    repoWith([type("t-audit", "Design audit", "A rendered design audit"), type("t-bugs", "Bug sweep", "")]);
    await openTypes();
    expect(plainItem()).toBeUndefined();
    expect(picks().map((i) => i.dataset.fleetTypePick)).toEqual(["generic", "t-audit", "t-bugs"]);
    expect(picks().map((i) => i.textContent)).toEqual([
      "GenericToday's Fleet: it plans with you, then a Manager runs the team",
      "Design auditA rendered design audit",
      "Bug sweep",
    ]);
  });

  it("links a Generic fleet from Generic's item, and one of the type from a type's", async () => {
    repoWith([type("t-audit", "Design audit", "A rendered design audit")]);
    await openTypes();
    await act(async () => picks()[0].click());
    expect(addFleetToGroup).toHaveBeenLastCalledWith("g");
    await openTypes();
    await act(async () => picks()[1].click());
    expect(addFleetToGroup).toHaveBeenLastCalledWith("g", "t-audit");
    expect(addFleetToGroup).toHaveBeenCalledTimes(2);
  });

  it("keeps its menu rows 32 px high at the UI step: one line each", async () => {
    repoWith([type("t-audit", "Design audit", "A rendered design audit")]);
    await openTypes();
    for (const item of picks()) {
      expect(item.className).toContain("min-h-8");
      expect(item.className).toContain("text-(length:--text-ui)");
    }
  });
});
