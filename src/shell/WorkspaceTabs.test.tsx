// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { requestUi } from "@/commands/uiRequests";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { Workspace } from "@/ipc/db";
import { getByRole, queryAllByRole } from "@/lib/a11y";
import { workspacesStore } from "@/store/workspaces";
import { WorkspaceTabs } from "./WorkspaceTabs";
import { tabTo } from "@/components/ui/tabTo";

// A canvas tab's menu holds the scene files (sceneActions), which reach Excalidraw: never drawn here.
vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let calls: string[];
/** What the folder picker answers next; null is a cancelled picker. */
let picked: string | null;
/** What the backend was told about the folders of workspaces. */
let folderWrites: { id: string; folder: string | null }[];
let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  calls = [];
  picked = null;
  folderWrites = [];
  projectsStore.setState({ projects: [{ id: "p1", name: "api", path: "D:/code/api", lastOpenedAt: 0, missing: false } as Project], activeId: "p1" });
  // The confirmation is answered "no": nothing is deleted.
  mockIPC((cmd, args) => {
    calls.push(cmd);
    if (cmd === "set_workspace_folder") folderWrites.push(args as { id: string; folder: string | null });
    if (cmd === "plugin:dialog|open") return picked;
    if (cmd === "load_workspace") return { elementsJson: null, appStateJson: null, files: [], nodes: [] };
    if (cmd === "list_closed_workspaces") return [];
    return cmd.startsWith("plugin:dialog|") ? false : undefined;
  });
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [
      { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, folder: null },
      { id: "w2", projectId: "p1", name: "Backend", position: 1, pantheon: null, folder: null },
    ],
    activeId: "w2",
    closed: [],
  } as never);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <WorkspaceTabs />
        <ConfirmDialog />
      </>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const row = () => host.firstElementChild as HTMLElement;
const tabs = () => [...row().querySelectorAll<HTMLElement>("[data-tab]")];

it("lays the workspaces as pills in the title bar, then +: no surface of its own", () => {
  expect(row().className).not.toContain("dp-glass");
  // It narrows with the bar: its tabs scroll.
  expect(row().className).toContain("min-w-0");
  expect(tabs().map((t) => t.dataset.tab)).toEqual(["w1", "w2"]);
  expect(tabs()[1].dataset.active).toBe("true");
  // The active pill: the pill-on fill and a hairline; the others have neither.
  expect(tabs()[1].className).toContain("bg-dp-pill-on");
  expect(tabs()[1].className).toContain("border-dp-line");
  expect(tabs()[1].className).toContain("rounded-full");
  expect(tabs()[0].className).not.toContain("bg-dp-pill-on");
  expect(row().querySelector('[aria-label="Open a tab"]')).not.toBeNull();
  // The scrolling row never drags the window: a press on it would not scroll. The bar's empty space does (TitleBar).
  expect(scroller().hasAttribute("data-tauri-drag-region")).toBe(false);
  // + ends the bar: no empty space after it.
  expect(row().lastElementChild).toBe(row().querySelector('[aria-label="Open a tab"]'));
});

it("tells which workspace is on screen: the row is a navigation, the active tab its current page", async () => {
  const nav = getByRole(host, "navigation", "Tabs");
  expect(nav).toBe(row());
  expect(getByRole(nav, "button", "Backend").getAttribute("aria-current")).toBe("page");
  expect(getByRole(nav, "button", "Workspace 1").hasAttribute("aria-current")).toBe(false);
  expect(queryAllByRole(nav, "button").filter((b) => b.getAttribute("aria-current") === "page")).toHaveLength(1);
  await act(async () => getByRole(nav, "button", "Workspace 1").click());
  expect(getByRole(nav, "button", "Workspace 1").getAttribute("aria-current")).toBe("page");
  expect(getByRole(nav, "button", "Backend").hasAttribute("aria-current")).toBe(false);
});

it("names a tab's agent count and folder in words, never a bare digit", async () => {
  await act(async () => {
    await nodesStore.getState().create("t1", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
    });
    terminalStatusStore.getState().set("t1", { state: "running" });
    agentActivityStore.getState().apply({ nodeId: "t1", activity: "working", since: 1 });
    // A resting agent beside it: running, but not at work, so it adds nothing.
    await nodesStore.getState().create("t2", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Bo", name: "Bo", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
    });
    terminalStatusStore.getState().set("t2", { state: "running" });
    agentActivityStore.getState().apply({ nodeId: "t2", activity: "idle", since: 1 });
    workspacesStore.setState({
      workspaces: workspacesStore.getState().workspaces.map((w) => (w.id === "w1" ? { ...w, folder: "D:/work/lib" } : w)),
    });
  });
  const tab = getByRole(host, "button", "Workspace 1, in lib, 1 agent working");
  expect(tab.querySelector("[data-badge]")!.textContent).toBe("1");
  // The hint says the same words under the tab's name.
  await act(async () => tabTo(tab));
  expect(document.querySelector('[role="tooltip"]')!.textContent).toContain("1 agent working");
  await act(async () => tab.blur());
  // The active tab shows 0 with nothing at work: no count to name.
  expect(getByRole(host, "button", "Backend").querySelector("[data-badge]")!.textContent).toBe("0");
});

it("counts agents on a canvas tab only: the code, notes and settings tabs hold none, and show no 0 when active", async () => {
  for (const kind of ["code", "notes", "settings"] as const) {
    await act(async () =>
      workspacesStore.setState({
        workspaces: [{ id: "k1", projectId: "p1", name: kind, position: 0, pantheon: null, kind, folder: null }],
        activeId: "k1",
      } as never),
    );
    expect(host.querySelector('[data-tab="k1"] [data-badge]'), kind).toBeNull();
  }
});

const scroller = () => row().querySelector<HTMLElement>("[data-tab-scroller]")!;

it("scrolls the tabs sideways with the wheel, without a scrollbar eating their height", async () => {
  expect(scroller().className).toContain("[scrollbar-width:none]");
  expect(scroller().className).toContain("overflow-y-hidden");
  await act(async () => scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true })));
  expect(scroller().scrollLeft).toBe(120);
});

it("keeps + out of the scrolling tabs, so it never scrolls away with them", () => {
  const plus = row().querySelector('[aria-label="Open a tab"]')!;
  expect(scroller().contains(plus)).toBe(false);
  expect(plus.parentElement).toBe(row());
  expect(tabs().every((tab) => scroller().contains(tab))).toBe(true);
});

it("scrolls the tab on screen into view when another workspace is opened", async () => {
  const shown: string[] = [];
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    if (this.dataset.tab) shown.push(this.dataset.tab);
  };
  try {
    await act(async () => workspacesStore.setState({ activeId: "w1" }));
    expect(shown[shown.length - 1]).toBe("w1");
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
  }
});

it("fades an edge the tabs are cut at, and only then", async () => {
  const el = scroller();
  Object.defineProperty(el, "clientWidth", { configurable: true, value: 200 });
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: 600 });
  await act(async () => el.dispatchEvent(new Event("scroll")));
  expect(el.style.maskImage).toContain("black calc(100% - 24px), transparent)");
  expect(el.style.maskImage).toMatch(/^linear-gradient\(to right, black,/);
  el.scrollLeft = 400;
  await act(async () => el.dispatchEvent(new Event("scroll")));
  expect(el.style.maskImage).toMatch(/^linear-gradient\(to right, transparent,.*black\)$/);
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: 200 });
  el.scrollLeft = 0;
  await act(async () => el.dispatchEvent(new Event("scroll")));
  expect(el.style.maskImage).toBe("");
});

describe("tabs out of sight", () => {
  const names = ["Workspace 1", "Backend", "Release checks", "Design pass", "Audit run"];
  /** Five 120 px tabs in a row `width` wide, scrolled to `left`. */
  const layOut = async (width: number, left = 0) => {
    await act(async () =>
      workspacesStore.setState({
        workspaces: names.map((name, i) => ({ id: `w${i + 1}`, projectId: "p1", name, position: i, pantheon: null, kind: "canvas", folder: null })),
        activeId: "w1",
      } as never),
    );
    const el = scroller();
    Object.defineProperty(el, "clientWidth", { configurable: true, value: width });
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: Math.max(width, 600) });
    tabs().forEach((tab, i) => {
      Object.defineProperty(tab, "offsetLeft", { configurable: true, value: i * 120 });
      Object.defineProperty(tab, "offsetWidth", { configurable: true, value: 120 });
    });
    el.scrollLeft = left;
    await act(async () => void el.dispatchEvent(new Event("scroll")));
  };
  const menuButton = () => row().querySelector<HTMLButtonElement>("[data-tabs-menu]");
  const openMenu = () =>
    act(async () => void menuButton()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })));
  const rows = () => [...document.querySelectorAll<HTMLElement>("[data-tab-row]")];

  it("has no menu while every tab fits", async () => {
    await layOut(600);
    expect(menuButton()).toBeNull();
  });

  it("says how many tabs are not wholly in view, on either side, between the tabs and +", async () => {
    await layOut(250);
    expect(menuButton()!.textContent).toBe("3");
    expect(menuButton()!.getAttribute("aria-label")).toBe("All tabs, 3 out of sight");
    expect(menuButton()!.previousElementSibling).toBe(scroller());
    expect(menuButton()!.nextElementSibling).toBe(row().querySelector('[aria-label="Open a tab"]'));
    // Scrolled between two tabs: one gone at the left, one cut at each edge, one gone at the right.
    await layOut(250, 180);
    expect(menuButton()!.textContent).toBe("4");
  });

  it("goes once the tabs fit in the room it takes itself", async () => {
    await layOut(560);
    expect(menuButton()).not.toBeNull();
    Object.defineProperty(menuButton()!, "offsetWidth", { configurable: true, value: 48 });
    await act(async () => void scroller().dispatchEvent(new Event("scroll")));
    expect(menuButton()).toBeNull();
  });

  it("lists every tab, the one on screen ticked, and shows the one picked", async () => {
    await layOut(250);
    await openMenu();
    expect(rows().map((r) => r.querySelector("span")!.textContent)).toEqual(names);
    expect(rows().filter((r) => r.getAttribute("aria-current") === "page").map((r) => r.dataset.tabRow)).toEqual(["w1"]);
    await act(async () => rows()[4].click());
    expect(workspacesStore.getState().activeId).toBe("w5");
  });

  it("brings the tab on screen back into view when it is picked again", async () => {
    await layOut(250, 240);
    await openMenu();
    const shown: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      if (this.dataset.tab) shown.push(this.dataset.tab);
    };
    try {
      await act(async () => rows()[0].click());
      expect(shown).toContain("w1");
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});

it("selects a tab from anywhere on it, its badge included", async () => {
  // An agent at work in Workspace 1 gives its tab a badge.
  await act(async () => {
    await nodesStore.getState().create("t1", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
    });
    terminalStatusStore.getState().set("t1", { state: "running" });
    agentActivityStore.getState().apply({ nodeId: "t1", activity: "working", since: 2 });
  });
  const badge = tabs()[0].querySelector<HTMLElement>("[data-badge]")!;
  expect(badge.textContent).toBe("1");
  await act(async () => badge.click());
  expect(workspacesStore.getState().activeId).toBe("w1");
  // The select button spans the whole tab, padding included.
  expect(badge.closest("button")!.className).toContain("self-stretch");
});

it("closes a canvas from its ×, asks nothing when nothing would stop, and never closes the last one", async () => {
  nodesStore.setState({ nodes: {} });
  const close = tabs()[0].querySelector<HTMLButtonElement>('[aria-label="Close the canvas"]')!;
  expect(close.className).toContain("group-hover:opacity-100");
  await act(async () => close.click());
  await vi.waitFor(() => expect(calls).toContain("close_workspace"), { timeout: 30_000 });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(calls).not.toContain("delete_workspace");
  await vi.waitFor(() => expect(tabs().map((t) => t.dataset.tab)).toEqual(["w2"]));
  expect(host.querySelector('[aria-label="Close the canvas"]')).toBeNull();
});

it("deletes a canvas from the last row of its menu, after the app's own question", async () => {
  await act(async () => void tabs()[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  const rows = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  expect(rows.slice(-2).map((row) => row.textContent)).toEqual(["Close", "Delete the canvas"]);
  await act(async () => rows[rows.length - 1].click());
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Delete “Workspace 1” for good?"), { timeout: 30_000 });
  // Asked in the app's dialog, in its look: never the system's message box.
  expect(calls.some((cmd) => cmd.startsWith("plugin:dialog|"))).toBe(false);
  await act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click());
  expect(workspacesStore.getState().workspaces).toHaveLength(2);
  expect(calls).not.toContain("delete_workspace");
});

it("keeps no room for a × at rest: the tab opens to it under the pointer or with the keyboard", () => {
  const close = tabs()[0].querySelector<HTMLButtonElement>('[aria-label="Close the canvas"]')!;
  const classes = close.className.split(" ");
  expect(classes).toContain("w-0");
  expect(classes).not.toContain("ml-1");
  expect(classes).toEqual(expect.arrayContaining(["group-hover:w-6", "group-hover:ml-1", "group-has-[:focus-visible]:w-6"]));
  expect(tabs()[0].className.split(" ")).toEqual(expect.arrayContaining(["px-3", "hover:pr-1"]));
});

it("counts its menu without an open ×: a tab opening under the pointer decides nothing", async () => {
  const el = scroller();
  Object.defineProperty(el, "clientWidth", { configurable: true, value: 200 });
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: 220 });
  const close = tabs()[0].querySelector<HTMLElement>("[data-tab-close]")!;
  Object.defineProperty(close, "offsetWidth", { configurable: true, value: 24 });
  await act(async () => el.dispatchEvent(new Event("scroll")));
  expect(row().querySelector("[data-tabs-menu]")).toBeNull();
  Object.defineProperty(close, "offsetWidth", { configurable: true, value: 0 });
  await act(async () => el.dispatchEvent(new Event("scroll")));
  expect(row().querySelector("[data-tabs-menu]")).not.toBeNull();
});

it("shows the Settings tab with an icon of its own, and closes it without the erase question even when only one canvas remains", async () => {
  await act(async () =>
    workspacesStore.setState({
      workspaces: [
        { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null },
        { id: "s1", projectId: "p1", name: "Settings", position: 1, pantheon: null, kind: "settings", folder: null },
      ],
      activeId: "s1",
    }),
  );
  const [canvas, settings] = tabs();
  expect(settings.querySelector("[data-settings-icon]")).not.toBeNull();
  expect(canvas.querySelector("[data-settings-icon]")).toBeNull();
  expect(settings.querySelector("[data-notes-icon], [data-code-icon]")).toBeNull();
  // The last canvas has no ×; the Settings tab always does.
  expect(canvas.querySelector('[aria-label="Close the canvas"]')).toBeNull();
  await act(async () => settings.querySelector<HTMLButtonElement>('[aria-label="Close the tab"]')!.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await vi.waitFor(() => expect(workspacesStore.getState().workspaces.map((w) => w.id)).toEqual(["w1"]));
  expect(calls).toContain("delete_workspace");
  expect(workspacesStore.getState().activeId).toBe("w1");
});

it("opens a tab's name editor on request (\"Rename the workspace\")", async () => {
  await act(async () => requestUi({ kind: "renameWorkspace", id: "w2" }));
  const field = row().querySelector("input")!;
  expect(field.value).toBe("Backend");
  expect(document.activeElement).toBe(field);
  // A field that takes focus says what it edits.
  expect(field.getAttribute("aria-label")).toBe("Canvas name");
  // In a full row it keeps its width: the row scrolls instead of squeezing it to nothing.
  expect([...field.classList]).toEqual(expect.arrayContaining(["w-40", "shrink-0"]));
});

it("moves a tab with Alt+arrows from the keyboard, or by dragging it onto another", async () => {
  workspacesStore.setState({ projectId: "p1" });
  const first = tabs()[0].querySelector("button")!;
  await act(async () => void first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true })));
  expect(tabs().map((t) => t.dataset.tab)).toEqual(["w2", "w1"]);
  // Dragging w2 (now first) onto the tab at the right puts it there: it dims, and a line marks the far edge of that tab.
  const fire = (tab: number, type: string) => act(async () => void tabs()[tab].dispatchEvent(new Event(type, { bubbles: true, cancelable: true })));
  await fire(0, "dragstart");
  expect(tabs()[0].classList.contains("border-dashed")).toBe(true);
  await fire(1, "dragover");
  expect(tabs()[1].querySelector("[data-tab-drop]")?.getAttribute("data-tab-drop")).toBe("after");
  await fire(1, "drop");
  expect(row().querySelector("[data-tab-drop]")).toBeNull();
  expect(tabs().some((t) => t.classList.contains("border-dashed"))).toBe(false);
  // Back the other way the line stands before the tab, and a drag let go elsewhere leaves nothing.
  await fire(1, "dragstart");
  await fire(0, "dragover");
  expect(tabs()[0].querySelector("[data-tab-drop]")?.getAttribute("data-tab-drop")).toBe("before");
  await fire(1, "dragend");
  expect(row().querySelector("[data-tab-drop]")).toBeNull();
  expect(tabs().map((t) => t.dataset.tab)).toEqual(["w1", "w2"]);
});

/** What the app's hint says of a greyed control once the pointer is on its wrapper: a disabled control takes none. */
async function reasonOf(control: HTMLElement | undefined): Promise<string> {
  await act(async () => control!.parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  const said = document.querySelector('[role="tooltip"]')?.textContent ?? "";
  await act(async () => control!.parentElement!.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true, pointerType: "mouse" })));
  return said;
}

describe("the folder of a workspace", () => {
  const withFolder = (folder: string | null, extra: Partial<Workspace>[] = []) =>
    act(async () =>
      workspacesStore.setState({
        workspaces: [
          { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder },
          { id: "w2", projectId: "p1", name: "Backend", position: 1, pantheon: null, kind: "canvas", folder: null },
          ...extra.map((w, i) => ({ id: `x${i}`, projectId: "p1", name: `X${i}`, position: 2 + i, pantheon: null, kind: "canvas" as const, folder: null, ...w })),
        ],
        activeId: "w2",
      }),
    );
  const folderTag = (id: string) => host.querySelector(`[data-tab="${id}"] [data-tab-folder]`)?.textContent ?? null;
  const hintOf = async (id: string) => {
    await act(async () => tabTo(host.querySelector<HTMLElement>(`[data-tab="${id}"] button`)!));
    return document.querySelector('[role="tooltip"]')?.textContent ?? null;
  };
  const openMenu = async (id: string) => {
    await act(async () => void host.querySelector(`[data-tab="${id}"]`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  };
  // A row by its label; the Canvas folder row carries the folder in force after it.
  const item = (text: string) => {
    const rows = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    return rows.find((e) => e.textContent === text) ?? rows.find((e) => e.textContent?.startsWith(text) && e.querySelector("[data-folder-value]"));
  };

  it("shows after the tab's name the folder it picked, and the full path in its hint; the project's own is only in the hint", async () => {
    await withFolder("D:/work/lib");
    expect(folderTag("w1")).toBe("lib");
    expect(folderTag("w2")).toBeNull();
    expect(await hintOf("w1")).toContain("D:/work/lib");
    await act(async () => host.querySelector<HTMLElement>('[data-tab="w1"] button')!.blur());
    expect(await hintOf("w2")).toContain("D:/code/api");
  });

  it("is picked from the tab's menu, for that tab's workspace even when it is not the active one", async () => {
    await withFolder(null);
    await openMenu("w1");
    expect(item("Canvas folder")).toBeTruthy();
    picked = "D:/work/picked";
    await act(async () => item("Canvas folder")!.click());
    expect(folderWrites).toEqual([{ id: "w1", folder: "D:/work/picked" }]);
    expect(folderTag("w1")).toBe("picked");
    expect(workspacesStore.getState().activeId).toBe("w2");
  });

  it("changes nothing when the picker is cancelled", async () => {
    await withFolder(null);
    await openMenu("w1");
    await act(async () => item("Canvas folder")!.click());
    expect(folderWrites).toEqual([]);
    expect(folderTag("w1")).toBeNull();
  });

  it("goes back to the project's folder from « Use the project folder », which is only offered after a pick", async () => {
    await withFolder(null);
    await openMenu("w1");
    // With none picked, the project's folder is already the one: no row to go back to it.
    expect(item("Use the project folder")).toBeUndefined();
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await withFolder("D:/work/lib");
    await openMenu("w1");
    expect(item("Use the project folder")).toBeTruthy();
    await act(async () => item("Use the project folder")!.click());
    expect(folderWrites).toEqual([{ id: "w1", folder: null }]);
    expect(folderTag("w1")).toBeNull();
  });

  it("says why Move left, Move right and Delete are greyed: the first tab, the last one, the only canvas", async () => {
    await withFolder(null);
    await openMenu("w1");
    const left = item("Move left");
    expect(left!.hasAttribute("data-disabled")).toBe(true);
    expect(await reasonOf(left)).toBe("Already the first tab");
    expect(item("Move right")!.hasAttribute("data-disabled")).toBe(false);
    expect(item("Delete the canvas")!.hasAttribute("data-disabled")).toBe(false);
  });

  it("shows the folder in force on the Canvas folder row, and no sentence in the menu", async () => {
    await withFolder("D:/work/lib");
    await openMenu("w1");
    expect(item("Canvas folder")!.querySelector("[data-folder-value]")?.textContent).toBe("lib");
    expect(item("Canvas folder")!.querySelector("[data-folder-value]")?.getAttribute("title")).toBe("D:/work/lib");
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await withFolder(null);
    await openMenu("w1");
    // The project's own folder, until one is picked.
    expect(item("Canvas folder")!.querySelector("[data-folder-value]")?.textContent).toBe("api");
    expect(document.body.textContent).not.toContain("terminals already open");
    // Every row is a label: nothing in the menu is a paragraph.
    for (const row of document.body.querySelectorAll('[role="menuitem"]')) expect((row.textContent ?? "").split(/\s+/).length).toBeLessThan(6);
  });

  it("offers a canvas tab's scene files in its menu, beside what they act on, and not a code tab's", async () => {
    await withFolder(null, [{ kind: "code", name: "Code" }]);
    await openMenu("w1");
    expect([...document.body.querySelectorAll<HTMLElement>("[data-scene-action]")].map((e) => e.textContent)).toEqual([
      "Export the canvas",
      "Import a canvas",
      "Export as image",
    ]);
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await openMenu("x0");
    expect(document.body.querySelector("[data-scene-action]")).toBeNull();
  });

  it("is not offered on the code workspace, which stays on the project", async () => {
    await withFolder(null, [{ kind: "code", name: "Code" }]);
    await openMenu("x0");
    expect(item("Rename")).toBeTruthy();
    expect(item("Canvas folder")).toBeUndefined();
    expect(folderTag("x0")).toBeNull();
  });
  it("is not offered on the notes tab either, which shows its own icon and closes without the erase question", async () => {
    await withFolder(null, [{ kind: "notes", name: "Notes" }]);
    const notes = tabs().find((t) => t.dataset.tab === "x0")!;
    expect(notes.querySelector("[data-notes-icon]")).not.toBeNull();
    await openMenu("x0");
    expect(item("Canvas folder")).toBeUndefined();
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(async () => notes.querySelector<HTMLButtonElement>('[aria-label="Close the tab"]')!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

it("shows an output's tab under its title, with a way to close it and none to rename or delete it", async () => {
  await act(async () => workspacesStore.getState().openOutput("o1", "w2", "Test run"));
  const tab = tabs()[2];
  expect(tab.textContent).toBe("Test run");
  expect(tab.querySelector("[data-output-icon]")).not.toBeNull();
  // No count of agents: it holds none.
  expect(tab.querySelector("[data-badge]")).toBeNull();
  expect(getByRole(tab, "button", "Close the tab")).not.toBeNull();
  await act(async () => void getByRole(tab, "button", "Test run").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(row().querySelector("input")).toBeNull();
  await act(async () => void tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  const items = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  expect(items.map((item) => item.textContent)).toEqual(["Move left", "Move right", "Close the tab"]);
  await act(async () => items[2].click());
  expect(tabs().map((t) => t.dataset.tab)).toEqual(["w1", "w2"]);
  expect(calls).not.toContain("delete_workspace");
});

describe("+", () => {
  const plus = () => row().querySelector<HTMLButtonElement>("[data-new-tab]")!;
  const openPlus = () => act(async () => void plus().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })));
  const kinds = () => [...document.querySelectorAll<HTMLElement>("[data-new-tab-kind]")];
  const kind = (name: string) => kinds().find((row) => row.dataset.newTabKind === name)!;
  /** The store's own makers, replaced: the backend is not there. */
  const made: string[] = [];
  const fakeMakers = () =>
    act(async () =>
      workspacesStore.setState({
        create: async () => {
          made.push("canvas");
          workspacesStore.setState((s) => ({
            workspaces: [...s.workspaces, { id: "w3", projectId: "p1", name: "Workspace 2", position: 2, pantheon: null, kind: "canvas", folder: null }],
            activeId: "w3",
          }));
        },
        openCode: async () => (made.push("code"), "c1"),
        openNotes: async () => (made.push("notes"), "n1"),
        openSettings: async () => (made.push("settings"), "s1"),
      } as never),
    );
  beforeEach(() => void made.splice(0));

  it("offers every kind a tab can hold, and marks the one-per-project tabs already open", async () => {
    await act(async () =>
      workspacesStore.setState((s) => ({ workspaces: [...s.workspaces, { id: "s1", projectId: "p1", name: "Settings", position: 2, pantheon: null, kind: "settings", folder: null }] }) as never),
    );
    await openPlus();
    expect(kinds().map((row) => row.dataset.newTabKind)).toEqual(["canvas", "canvas-folder", "code", "notes", "library", "usage", "settings"]);
    expect(kind("settings").textContent).toContain("Open");
    expect(kind("code").textContent).not.toContain("Open");
  });

  it("lists the three canvases closed last, then the way to all of them; nothing of it while none is closed", async () => {
    await openPlus();
    expect(document.body.textContent).not.toContain("Closed canvases");
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    const closed = ["a", "b", "c", "d"].map((id) => ({ id, name: `Canvas ${id}`, closedAt: Date.now(), agents: [{ id: `${id}1`, name: "Robin" }], consoles: 0, boards: [], notes: 0, nodes: {} }));
    await act(async () => workspacesStore.setState({ closed }));
    await openPlus();
    const rows = [...document.querySelectorAll<HTMLElement>("[data-closed-row]")];
    expect(rows.map((row) => row.dataset.closedRow)).toEqual(["a", "b", "c"]);
    expect(rows[0].textContent).toBe("Canvas aClosed just now · 1 agent");
    expect(document.querySelector("[data-closed-all]")?.textContent).toBe("All closed canvases4");
    await act(async () => workspacesStore.setState({ closed: [] }));
  });

  it("opens the Library as a tab of its own, one for the project", async () => {
    await act(async () => projectsStore.setState({ view: "project" }));
    for (let i = 0; i < 2; i++) {
      await openPlus();
      await act(async () => kind("library").click());
    }
    expect(workspacesStore.getState().workspaces.filter((w) => w.kind === "library")).toHaveLength(1);
    expect(tabs().at(-1)!.querySelector("[data-library-icon]")).not.toBeNull();
  });

  it("makes a canvas, or goes to the code, memory or settings tab", async () => {
    await fakeMakers();
    for (const name of ["canvas", "code", "notes", "settings"]) {
      await openPlus();
      await act(async () => kind(name).click());
    }
    expect(made).toEqual(["canvas", "code", "notes", "settings"]);
  });

  it("asks for the folder first for a canvas in a folder, and makes no tab when the pick is cancelled", async () => {
    await fakeMakers();
    await openPlus();
    await act(async () => kind("canvas-folder").click());
    expect(made).toEqual([]);
    picked = "D:/work/picked";
    await openPlus();
    await act(async () => kind("canvas-folder").click());
    expect(made).toEqual(["canvas"]);
    expect(folderWrites).toEqual([{ id: "w3", folder: "D:/work/picked" }]);
  });
});

it("says Close, not Delete, on the × of a tab that is no canvas", async () => {
  await act(async () =>
    workspacesStore.setState({
      workspaces: ["canvas", "settings", "notes", "code"].map((kind, position) => ({ id: `k${position}`, projectId: "p1", name: kind, position, pantheon: null, kind: kind as never, folder: null })),
      activeId: "k0",
    }),
  );
  expect(tabs().map((tab) => tab.querySelector("[data-tab-close]")?.getAttribute("aria-label") ?? null)).toEqual([null, "Close the tab", "Close the tab", "Close the tab"]);
});
