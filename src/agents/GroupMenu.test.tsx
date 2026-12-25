// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { forgetScene, rememberScene } from "@/canvas/sceneCache";
import { GroupMenu } from "./GroupMenu";
import { workspacesStore } from "@/store/workspaces";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { setSetting } from "@/ipc/db";
import { arrangeWorkspace } from "./arrangeCanvas";
import { AGENT_IDS, type AgentInfo } from "@/ipc/pty";
import { agentsStore } from "./agentsStore";
import { addAgentToGroup, setGroupFolded } from "./groups";
import { setRemoteControlAll } from "./remoteControl";
import { menuLayoutStore } from "@/menus/menuLayout";
import { nodesStore, updateSession } from "@/store/nodes";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./groups", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./groups")>()),
  setGroupFolded: vi.fn(),
  addAgentToGroup: vi.fn(() => Promise.resolve()),
  groupMembers: vi.fn(() => ["c1", "c2", "s1"]),
}));
vi.mock("./remoteControl", async (importOriginal) => ({ ...(await importOriginal<typeof import("./remoteControl")>()), setRemoteControlAll: vi.fn(() => Promise.resolve()) }));
vi.mock("./arrangeCanvas", () => ({ arrangeWorkspace: vi.fn(() => true) }));
vi.mock("@/ipc/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/ipc/db")>()), getSetting: vi.fn(), setSetting: vi.fn(() => Promise.resolve()) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const frame = (folded: boolean) => ({ id: "g", name: "G", x: 0, y: 0, width: 1, height: 1, group: { role: "general", pantheon: "greek", ...(folded ? { folded } : {}) }, memberIds: [] });

it("offers to fold an unfolded group and to unfold a folded one", async () => {
  mockIPC(() => []);
  canvasStore.setState({ frames: [frame(false)] as never });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GroupMenu groupId="g" />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const item = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === text);
  await act(async () => item("Fold the group")!.click());
  expect(setGroupFolded).toHaveBeenLastCalledWith("g", true);
  await act(async () => canvasStore.setState({ frames: [frame(true)] as never }));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await act(async () => item("Unfold the group")!.click());
  expect(setGroupFolded).toHaveBeenLastCalledWith("g", false);
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));

it("gives focus back to the panel's ⋯ when it closes, but not to the canvas label's ⌄ nor after Rename", async () => {
  mockIPC(() => []);
  canvasStore.setState({ frames: [frame(false)] as never });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const openWith = async (button: HTMLButtonElement) => {
    button.focus();
    await act(async () => button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await settle();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  };
  const escape = async () => {
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    await act(async () => menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  };

  // The agents panel's ⋯: the keyboard keeps its place after a pick or Escape.
  await act(async () => root.render(<GroupMenu groupId="g" trigger={<button type="button">⋯</button>} />));
  const dots = host.querySelector("button")!;
  await openWith(dots);
  await escape();
  expect(document.activeElement).toBe(dots);

  // Rename hands the keyboard to the label's field: focus stays away from the ⋯.
  await openWith(dots);
  const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Rename the group")!;
  await act(async () => rename.click());
  await settle();
  expect(document.activeElement).not.toBe(dots);

  // The canvas label's ⌄: focus never comes back, it would close Excalidraw's name editor.
  await act(async () => root.render(<GroupMenu groupId="g" />));
  const chevron = host.querySelector("button")!;
  await openWith(chevron);
  await escape();
  expect(document.activeElement).not.toBe(chevron);

  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("lists the seven layouts under Arrange, and arranges the group once in the one picked, inside its frame in the shown workspace, the setting untouched", async () => {
  mockIPC(() => []);
  vi.clearAllMocks();
  canvasStore.setState({ frames: [frame(false)] as never });
  workspacesStore.setState({ activeId: "w1" });
  arrangeLayoutStore.setState({ layout: "column" });
  rememberScene("w1", [{ id: "g", type: "frame", isDeleted: false, customData: { dummyplane: { kind: "group", role: "general", pantheon: "greek", arranged: "columns-3" } } }] as never, {} as never, {}, []);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GroupMenu groupId="g" />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  // The old one-shot item is a submenu now.
  expect([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].some((i) => i.textContent === "Arrange as a tree")).toBe(false);
  const trigger = [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-sub-trigger"]')].find((i) => i.textContent === "Arrange")!;
  expect(trigger).toBeDefined();
  await act(async () => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  const layouts = () => [...document.querySelectorAll<HTMLElement>('[data-arrange-layouts] [role="menuitemradio"]')];
  expect(layouts().map((i) => i.textContent)).toEqual(["Grid", "One row", "One column", "2 columns", "3 columns", "4 columns", "Tree"]);
  // The layout the group stands in ticked (its own Arrange gave it 3 columns), never the canvas's setting ("column" here).
  expect(layouts().map((i) => i.getAttribute("aria-checked"))).toEqual(["false", "false", "false", "false", "true", "false", "false"]);
  await act(async () => layouts()[6].click());
  expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { only: ["g"], layout: "tree", undoable: true });
  // For this group, this once: not the setting the Settings row and Auto-arrange read.
  expect(arrangeLayoutStore.getState().layout).toBe("column");
  expect(setSetting).not.toHaveBeenCalled();
  forgetScene("w1");
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("offers a group of groups its Arrange, name, Pause, Resume, Ungroup and Close only: nothing that adds to it, links it or folds it", async () => {
  mockIPC(() => []);
  const groupFrame = (id: string, dummyplane: Record<string, unknown>) => ({ id, type: "frame", isDeleted: false, customData: { dummyplane: { kind: "group", role: "general", pantheon: "greek", ...dummyplane } } });
  const elements = [groupFrame("n", { holds: ["a", "b"] }), groupFrame("a", { nest: "n" }), groupFrame("b", { nest: "n" })];
  canvasStore.setState({ frames: [{ ...frame(false), id: "n" }] as never, api: { getSceneElements: () => elements } as never });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GroupMenu groupId="n" />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent?.trim());
  expect(items).toEqual(["Arrange", "Rename the group", "Pause group", "Resume group", "Ungroup", "Close the group"]);
  await act(async () => root.unmount());
  document.body.replaceChildren();
  canvasStore.setState({ api: null } as never);
});

it("lists under Add an agent the agents this machine has and no more, none greyed, and adds the one picked to the group", async () => {
  mockIPC(() => []);
  vi.clearAllMocks();
  const found = (...ids: string[]): AgentInfo[] => AGENT_IDS.map((id) => ({ id, available: id === "shell" || id === "custom" || ids.includes(id) }));
  agentsStore.setState({ agents: found("claude", "aider"), loaded: true });
  canvasStore.setState({ frames: [frame(false)] as never });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GroupMenu groupId="g" />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const trigger = [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-sub-trigger"]')].find((i) => i.textContent === "Add an agent")!;
  await act(async () => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  const rows = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-sub-content"] [role="menuitem"]')];
  expect(rows().map((i) => i.textContent?.trim())).toEqual(["Claude", "Aider", "Terminal"]);
  expect(rows().some((i) => i.hasAttribute("data-disabled"))).toBe(false);
  await act(async () => rows()[1].click());
  expect(addAgentToGroup).toHaveBeenCalledWith("g", "aider");
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const openGroupMenu = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GroupMenu groupId="g" />));
  await act(async () => host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  return { host, root };
};
/** The rows, the Pantheon's current name left off its own. */
const menuRows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')].map((i) => i.textContent?.trim().replace(/^Agent names.+/, "Agent names"));

it("puts the frequent rows first, Remote Control in one row, then Fold and Ungroup, and Close the group alone at the end", async () => {
  mockIPC(() => []);
  canvasStore.setState({ frames: [frame(false)] as never });
  agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: id === "claude" })), loaded: true });
  const { root } = await openGroupMenu();
  expect(menuRows()).toEqual([
    "Add an agent",
    "Arrange",
    "Rename the group",
    "Link a Fleet",
    "Pause group",
    "Resume group",
    "Remote Control",
    "Notes of the group…",
    "Speciality",
    "Agent names",
    "Fold the group",
    "Ungroup",
    "Close the group",
  ]);
  expect(document.body.textContent).not.toContain("Turn on Remote Control");
  expect(document.body.textContent).not.toContain("Turn off Remote Control");
  // Two separators: one before the group's own shape (Fold, Ungroup), one before the row that ends it.
  expect(document.querySelectorAll('[data-slot="dropdown-menu-separator"]')).toHaveLength(2);
  expect(menuRows()[menuRows().length - 1]).toBe("Close the group");
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("checks Remote Control when every Claude session of the group has it, and turns it off for all; otherwise it turns it on for all", async () => {
  mockIPC(() => []);
  canvasStore.setState({ frames: [frame(false)] as never });
  const payload = (agent: "claude" | "shell") => ({ title: agent, name: agent, agent, cwd: "C:/code", shell: "default" as const, command: "" });
  await nodesStore.getState().create("c1", { workspaceId: "w1", kind: "terminal", payload: payload("claude") });
  await nodesStore.getState().create("c2", { workspaceId: "w1", kind: "terminal", payload: payload("claude") });
  await nodesStore.getState().create("s1", { workspaceId: "w1", kind: "terminal", payload: payload("shell") });
  const checkbox = () => document.querySelector<HTMLElement>('[role="menuitemcheckbox"]')!;
  // One of the two has it: a mixed group reads unchecked, and the choice turns it on for all.
  updateSession("c1", { remoteControl: true });
  let { root } = await openGroupMenu();
  expect(checkbox().getAttribute("aria-checked")).toBe("false");
  await act(async () => checkbox().click());
  expect(setRemoteControlAll).toHaveBeenLastCalledWith(["c1", "c2", "s1"], true);
  await act(async () => root.unmount());
  document.body.replaceChildren();
  // Both have it (the shell has none to have): checked, and the choice turns it off for all.
  updateSession("c2", { remoteControl: true });
  ({ root } = await openGroupMenu());
  expect(checkbox().getAttribute("aria-checked")).toBe("true");
  await act(async () => checkbox().click());
  expect(setRemoteControlAll).toHaveBeenLastCalledWith(["c1", "c2", "s1"], false);
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("follows the person's layout: a hidden row is gone, a pinned one comes first, the group's Close stays", async () => {
  mockIPC(() => []);
  canvasStore.setState({ frames: [frame(false)] as never });
  agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: id === "claude" })), loaded: true });
  menuLayoutStore.setState({ layouts: { "menu.group": { pinned: ["group.close", "group.ungroup"], order: [], hidden: ["group.close", "group.rename", "group.notes", "group.speciality", "group.pantheon"] } } });
  try {
    const { root } = await openGroupMenu();
    const rows = menuRows();
    // Close the group is locked: pinned, it comes first; Rename, Notes, Speciality and Pantheon are gone.
    expect(rows.slice(0, 2)).toEqual(["Close the group", "Ungroup"]);
    expect(rows).not.toContain("Rename the group");
    expect(rows).not.toContain("Notes of the group…");
    expect(rows).not.toContain("Speciality");
    expect(rows).toEqual(expect.arrayContaining(["Add an agent", "Arrange", "Pause group"]));
    await act(async () => root.unmount());
    document.body.replaceChildren();
  } finally {
    menuLayoutStore.setState({ layouts: {} });
  }
});
