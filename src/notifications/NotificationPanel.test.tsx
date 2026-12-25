// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentChanged, resetTellings, type AgentChange } from "@/agents/agentChanges";
import { arrive } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { completeArrival } from "@/commands/pendingArrival";
import type { Project, Workspace } from "@/ipc/db";
import { getByRole } from "@/lib/a11y";
import { agentActivityStore } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import type { ToastKind } from "./capture";
import { openNotifications } from "./panelStore";
import { NotificationsButton } from "./NotificationPanel";
import { connectNotifications, notificationsStore, type NotificationEntry } from "./store";

vi.mock("@/canvas/arrive", () => ({ arrive: vi.fn(() => true) }));
vi.mock("@/canvas/canvasFocus", () => ({ focusGroup: vi.fn(() => true) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project = (id: string, name: string): Project => ({ id, name, path: `C:/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const workspace = (id: string, projectId: string, name: string): Workspace => ({ id, projectId, name, position: 0, pantheon: null, kind: "canvas", folder: null });

const select = vi.fn();
let host: HTMLDivElement;
let root: Root;

/** A notification; its type follows its tone unless given: info a question, plain a board, the others a finish. */
function note(id: string, kind: ToastKind, title: string, workspaceId: string | null, over: Partial<NotificationEntry> = {}): NotificationEntry {
  return {
    id,
    at: Date.now() - 60_000,
    type: kind === "info" ? "question" : kind === "plain" ? "board" : "finished",
    kind,
    title,
    read: false,
    plane: { projectId: workspaceId ? "p1" : null, workspaceId, nodeId: null, projectName: workspaceId ? "Alpha" : null, workspaceName: null },
    ...over,
  };
}

/** The history, newest first. */
const seed = (...entries: NotificationEntry[]) => notificationsStore.setState({ entries });

beforeEach(async () => {
  vi.mocked(arrive).mockClear();
  select.mockClear();
  projectsStore.setState({ view: "project", activeId: "p1", projects: [project("p1", "Alpha")] });
  workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [workspace("w1", "p1", "Main"), workspace("w2", "p1", "Second")], select } as never);
  nodesStore.setState({ nodes: { alan: { workspaceId: "w2", kind: "terminal", payload: { name: "Alan" } } } } as never);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  agentActivityStore.setState({ activities: {} });
  terminalStatusStore.setState({ statuses: {} });
  deciderWaitsStore.setState({ autonomous: {}, released: {} });
  canvasStore.setState({ api: null });
});

const render = () => act(async () => root.render(<NotificationsButton />));
const content = () => document.body.querySelector<HTMLElement>('[data-slot="popover-content"]');
const rows = () => [...document.body.querySelectorAll<HTMLButtonElement>("[data-row]")];
const rowTitles = () => rows().map((r) => r.textContent ?? "");
const bell = () => host.querySelector<HTMLButtonElement>("button")!;
const headings = () => [...document.body.querySelectorAll<HTMLElement>("[data-section] > div")].map((h) => h.textContent ?? "");
const press = (element: Element, key: string) => act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const open = async () => {
  await render();
  await act(async () => bell().click());
};
const button = (name: string) => getByRole(document.body, "button", name) as HTMLButtonElement;

describe("the bell", () => {
  it("opens its panel marked for the toasts to lift clear of, in a portal right under <body>", async () => {
    await open();
    expect(content()!.hasAttribute("data-rail-overlay")).toBe(true);
    // shell/toastLift.ts watches <body>'s children: the portal it opens in is one.
    let portal: HTMLElement = content()!;
    while (portal.parentElement && portal.parentElement !== document.body) portal = portal.parentElement;
    expect(portal.parentElement).toBe(document.body);
  });

  it("says it is notifications, with no pip when nothing is unread", async () => {
    seed(note("a", "info", "Read", "w1", { read: true }));
    await render();
    expect(bell().getAttribute("aria-label")).toBe("Notifications");
    expect(bell().querySelector("[data-pip]")).toBeNull();
  });

  it("counts the unread ones in a pip and in its name, which starts with the same words", async () => {
    seed(note("a", "info", "One", "w1"), note("b", "error", "Two", "w1"), note("c", "info", "Read", "w1", { read: true }));
    await render();
    expect(bell().getAttribute("aria-label")).toBe("Notifications, 2 unread");
    expect(bell().querySelector("[data-pip]")?.textContent).toBe("2");
  });

  it("caps the pip at 99+", async () => {
    seed(...Array.from({ length: 120 }, (_, i) => note(`n${i}`, "info", `n${i}`, "w1")));
    await render();
    expect(bell().querySelector("[data-pip]")?.textContent).toBe("99+");
  });

  it("opens the panel, and a second press closes it", async () => {
    seed(note("a", "info", "One", "w1"));
    await open();
    expect(content()).not.toBeNull();
    expect(bell().getAttribute("aria-expanded")).toBe("true");
    await act(async () => bell().click());
    expect(content()).toBeNull();
  });
});

describe("the panel", () => {
  it("lists every notification with its text, its time and its plane, under what it asks of the person", async () => {
    seed(
      note("c", "error", "Batman · Failed", "w2", { description: "Tests red", at: Date.now() - 5 * 60_000 }),
      note("b", "success", "Board done: all 3 cards finished", "w1", { type: "board", at: Date.now() - 60 * 60_000 }),
      note("a", "info", "Robin · Waiting", null, { read: true, at: Date.now() - 3 * 24 * 3_600_000 }),
    );
    await open();
    expect(rows().map((r) => r.querySelector("span.min-w-0 span.min-w-0")?.textContent?.replace(/^Unread\. /, ""))).toEqual([
      "Batman · Failed",
      "Board done: all 3 cards finished",
      "Robin · Waiting",
    ]);
    expect(headings()).toEqual(["Needs you1", "Finished1", "Earlier1"]);
    // The title says the state ("Batman · Failed", "Robin · Waiting"): the row does not say it a second time.
    expect(rows()[0].textContent).not.toMatch(/Finished|Question/);
    const first = rows()[0].textContent ?? "";
    expect(first).not.toContain("Error:");
    expect(first).toContain("Tests red");
    expect(first).toContain("5 min ago");
    // The open project's rows are about two workspaces: each names its own, by its current name.
    expect(rows()[0].querySelector("[data-where]")?.textContent).toBe("Second");
    expect(rows()[1].querySelector("[data-where]")?.textContent).toBe("Main");
    expect(rows()[1].textContent).toContain("1 h ago");
    expect(rows()[2].querySelector("[data-where]")).toBeNull();
    expect(rows()[2].textContent).toContain("3 d ago");
    // No line is spent on "Open": the whole row is the one button, and its name says that a press goes there.
    for (const row of rows()) {
      expect(row.textContent).toMatch(/^Open: /);
      expect(row.querySelector(".sr-only")?.textContent).toBe("Open: ");
      expect(row.querySelector("button, a, [role=button]")).toBeNull();
    }
    expect([...rows()[0].querySelectorAll("span:not(.sr-only)")].some((part) => part.textContent === "Open")).toBe(false);
  });

  it("marks a question with a question mark and a Ready agent with the resting ring: the check is for a reported Done", async () => {
    seed(
      note("q", "info", "Odin · Waiting", "w1", { description: "Allow edits to src/cart/checkout.ts?" }),
      note("r", "plain", "Flash · Ready", "w1", { type: "finished" }),
      note("d", "success", "Loki · Done", "w1", { description: "Login fixed" }),
    );
    await open();
    expect(rows().map((r) => r.querySelector("[data-mark]")?.getAttribute("data-mark"))).toEqual(["question", "ready", "success"]);
    // The question's own words under its state word, then the place alone.
    expect(rows()[0].textContent).toContain("Allow edits to src/cart/checkout.ts?");
    expect(rows()[0].textContent).not.toContain("Question ·");
    // A Ready row says it once.
    expect(rows()[1].textContent).not.toMatch(/Ready for your next message|Finished/);
  });

  it("keeps a question read but not answered under Needs you: its agent still waits", async () => {
    terminalStatusStore.setState({ statuses: { alan: { state: "running" } } });
    agentActivityStore.setState({ activities: { alan: { activity: "waiting", since: 1 } } });
    seed(note("a", "info", "Alan · Waiting", "w2", { read: true, plane: { projectId: "p1", workspaceId: "w2", nodeId: "alan", projectName: "Alpha", workspaceName: "Second" } }));
    await open();
    expect(headings()).toEqual(["Needs you1"]);
    // Answered: it is what was.
    await act(async () => agentActivityStore.setState({ activities: { alan: { activity: "working", since: 2 } } }));
    expect(headings()).toEqual(["Earlier1"]);
  });

  it("shows a renamed workspace by its new name, and a closed one as (closed)", async () => {
    seed(note("a", "info", "About w2", "w2", { plane: { projectId: "p1", workspaceId: "w2", nodeId: null, projectName: "Alpha", workspaceName: "Old name" } }), note("b", "info", "About a closed one", "w7"));
    await open();
    expect(rows()[0].querySelector("[data-where]")?.textContent).toBe("Second");
    expect(rows()[1].querySelector("[data-where]")?.textContent).toBe("(closed)");
  });

  it("marks what is unread by its weight and ink, never a dot (the agent's mark), and for a screen reader by its words", async () => {
    seed(note("a", "info", "New", "w1"), note("b", "info", "Old", "w1", { read: true }));
    await open();
    const title = rows()[0].querySelector<HTMLElement>("[data-unread-dot]")!;
    expect(title.className).toContain("font-medium");
    expect(title.className).toContain("text-dp-text");
    expect(rows()[0].querySelector("time")!.className).toContain("text-dp-text");
    expect(rows()[0].textContent).toContain("Unread.");
    expect(rows()[1].querySelector("[data-unread-dot]")).toBeNull();
    expect(rows()[1].querySelector("time")!.className).toContain("text-dp-text-3");
    for (const row of rows()) expect(row.querySelector(".rounded-full")).toBeNull();
  });

  it("says when there is nothing to list", async () => {
    seed();
    await open();
    expect(content()?.textContent).toContain("Nothing yet. Questions, finished work, boards and changes appear here");
    expect(button("Mark all read").disabled).toBe(true);
    expect(button("Clear").disabled).toBe(true);
  });

  it("has an accessible name on the panel, the filters, the list and every button", async () => {
    seed(note("a", "info", "One", "w1"));
    await open();
    expect(content()?.getAttribute("aria-label")).toBe("Notifications");
    expect(content()?.querySelector('[aria-label="Notifications, newest first"]')).not.toBeNull();
    for (const name of ["Mark all read", "Clear", "Close notifications"]) expect(button(name)).toBeDefined();
  });
});

describe("the sections", () => {
  const about = (id: string, title: string, projectId: string, projectName: string, workspaceId: string, over: Partial<NotificationEntry> = {}) =>
    note(id, "plain", title, workspaceId, { type: "finished", plane: { projectId, workspaceId, nodeId: null, projectName, workspaceName: "Canvas" }, ...over });

  it("order the news by need, newest first in each, and name a row's project only when it is not the open one", async () => {
    projectsStore.setState({ projects: [project("p1", "Alpha"), project("p2", "Beta"), project("p3", "Gamma")] });
    seed(
      about("g", "Thor · Ready", "p3", "Gamma", "wg"),
      about("f", "Robin · Failed", "p2", "Beta", "wb", { kind: "error" }),
      about("b", "Batman · Ready", "p2", "Beta", "wb", { read: true }),
      about("a", "Batman · Ready", "p1", "Alpha", "w1"),
    );
    await open();
    expect(headings()).toEqual(["Needs you1", "Finished2", "Earlier1"]);
    expect([...document.body.querySelectorAll<HTMLElement>("[data-section]")].map((section) => section.getAttribute("aria-label"))).toEqual(["Needs you, 1 unread", "Finished, 2 unread", "Earlier"]);
    const said = () => rows().map((r) => [/(Thor|Robin|Batman) · (Failed|Ready)/.exec(r.textContent ?? "")?.[0], r.querySelector("[data-where]")?.textContent]);
    expect(said()).toEqual([
      ["Robin · Failed", "Beta"],
      ["Thor · Ready", "Gamma"],
      ["Batman · Ready", undefined],
      ["Batman · Ready", "Beta"],
    ]);
  });

  it("let the arrows move through the rows across the sections, in the order they show", async () => {
    seed(about("b", "Done", "p1", "Alpha", "w1"), about("a", "Failed", "p1", "Alpha", "w1", { kind: "error" }));
    await open();
    // What needs the person is first, though the other is newer.
    expect(rowTitles().map((t) => /Failed|Done/.exec(t)?.[0])).toEqual(["Failed", "Done"]);
    expect(document.activeElement).toBe(rows()[0]);
    await press(rows()[0], "ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0]);
    await press(rows()[1], "Home");
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("show the waits the Decider holds, live, in place of what was kept of that agent; a press goes to it", async () => {
    terminalStatusStore.setState({ statuses: { alan: { state: "running" } } });
    agentActivityStore.setState({ activities: { alan: { activity: "waiting", since: Date.now() - 60_000, message: "Which parser stays?" } } });
    deciderWaitsStore.setState({ autonomous: { alan: true } });
    seed(note("old", "success", "Alan · Done", "w2", { plane: { projectId: "p1", workspaceId: "w2", nodeId: "alan", projectName: "Alpha", workspaceName: "Second" } }));
    await open();
    expect(headings()).toEqual(["With the Decider1"]);
    // What the live row stands in place of is not counted unread.
    expect(bell().querySelector("[data-pip]")).toBeNull();
    expect(rows()[0].textContent).toContain("Alan · With the Decider");
    expect(rows()[0].textContent).toContain("Which parser stays?");
    // It asks nothing of the person, and is no unread news.
    expect(rows()[0].querySelector("[data-unread-dot]")).toBeNull();
    await act(async () => rows()[0].click());
    completeArrival("w2");
    expect(select).toHaveBeenCalledWith("w2");
    expect(content()).toBeNull();
  });
});

describe("the changes", () => {
  const view = () => document.body.querySelector<HTMLButtonElement>("[data-view]");

  it("are no news: a word at the header counts them and opens their view, the way back beside it", async () => {
    seed(note("c2", "plain", "Batman moved a card", "w1", { type: "change", read: true }), note("q", "info", "A question", "w1"), note("c1", "plain", "Batman added a card", "w1", { type: "change", read: true }));
    await open();
    expect(rowTitles().join(" ")).not.toMatch(/moved a card|added a card/);
    expect(view()!.textContent).toBe("Changes 2");
    await act(async () => view()!.click());
    expect(headings()).toEqual(["Changes2"]);
    expect(rows()).toHaveLength(2);
    expect(view()!.textContent!.trim()).toBe("Back");
    await act(async () => view()!.click());
    expect(rows()).toHaveLength(1);
  });

  it("have no word while there is none, and say where they are when they are all there is", async () => {
    seed(note("q", "info", "A question", "w1"));
    await open();
    expect(view()).toBeNull();
    await act(async () => seed(note("c", "plain", "Added a card", "w1", { type: "change", read: true })));
    expect(content()?.textContent).toContain("No news. What agents changed is under Changes");
    await act(async () => view()!.click());
    // Cleared elsewhere, or read through: the view stays, with its nothing and its way back.
    await act(async () => seed());
    expect(content()?.textContent).toContain("No changes");
    expect(view()).not.toBeNull();
  });
});

describe("the actions", () => {
  it("Mark all read reads them, clears the pip and keeps the list", async () => {
    seed(note("a", "info", "One", "w1"), note("b", "info", "Two", "w1"));
    await open();
    await act(async () => button("Mark all read").click());
    expect(notificationsStore.getState().entries.every((e) => e.read)).toBe(true);
    expect(rows()).toHaveLength(2);
    expect(bell().getAttribute("aria-label")).toBe("Notifications");
    expect(button("Mark all read").disabled).toBe(true);
  });

  it("Clear empties the list, and the keyboard stays in the panel", async () => {
    seed(note("a", "info", "One", "w1"));
    await open();
    await act(async () => button("Clear").click());
    expect(notificationsStore.getState().entries).toEqual([]);
    expect(content()?.textContent).toContain("Nothing yet. Questions, finished work, boards and changes appear here");
    expect(document.activeElement).toBe(button("Close notifications"));
  });

  it("Close closes it", async () => {
    seed(note("a", "info", "One", "w1"));
    await open();
    await act(async () => button("Close notifications").click());
    expect(content()).toBeNull();
  });
});

describe("a click on a notification", () => {
  it("goes to its workspace, centres on its node, reads it and closes the panel", async () => {
    seed(note("a", "info", "Alan finished", "w2", { plane: { projectId: "p1", workspaceId: "w2", nodeId: "alan", projectName: "Alpha", workspaceName: "Second" } }));
    await open();
    await act(async () => rows()[0].click());
    expect(select).toHaveBeenCalledWith("w2");
    completeArrival("w2");
    expect(arrive).toHaveBeenCalledWith("alan");
    expect(notificationsStore.getState().entries[0].read).toBe(true);
    expect(content()).toBeNull();
  });

  it("centres at once on a node of the workspace on screen", async () => {
    canvasStore.setState({ api: {} } as never);
    nodesStore.setState({ nodes: { mine: { workspaceId: "w1", kind: "terminal", payload: { name: "Mine" } } } } as never);
    seed(note("a", "info", "Mine finished", "w1", { plane: { projectId: "p1", workspaceId: "w1", nodeId: "mine", projectName: "Alpha", workspaceName: "Main" } }));
    await open();
    await act(async () => rows()[0].click());
    expect(arrive).toHaveBeenCalledWith("mine");
    expect(select).not.toHaveBeenCalled();
  });
});

describe("a change an agent made", () => {
  const undo = vi.fn();
  const change = (over: Partial<AgentChange> = {}): AgentChange => ({
    agentId: "ag-panel",
    workspaceId: "w2",
    nodeId: "alan",
    text: { who: "Batman", what: "Login", did: "moved to Done" },
    undo,
    ...over,
  });
  const undoButtons = () => [...document.body.querySelectorAll<HTMLButtonElement>("[data-undo]")];
  const results = () => [...document.body.querySelectorAll("[data-undo-result]")].map((r) => r.textContent);
  /** The panel, on the changes: they have a view of their own. */
  const openChanges = async () => {
    await open();
    await act(async () => document.body.querySelector<HTMLElement>('[data-view="changes"]')!.click());
  };

  beforeEach(() => {
    undo.mockReset();
    undo.mockReturnValue({ done: true });
    connectNotifications();
    notificationsStore.setState({ entries: [] });
  });
  afterEach(() => {
    toast.dismiss();
    resetTellings();
  });

  it("has its Undo beside the row, not inside it and not a row of its own, named for its change", async () => {
    agentChanged(change());
    await openChanges();
    expect(rows()).toHaveLength(1);
    expect(rows()[0].querySelector("[data-undo]")).toBeNull();
    expect(undoButtons()).toHaveLength(1);
    expect(undoButtons()[0].hasAttribute("data-row")).toBe(false);
    expect(undoButtons()[0].parentElement).toBe(rows()[0].parentElement);
    expect(undoButtons()[0].textContent).toBe("Undo");
    expect(undoButtons()[0].getAttribute("aria-label")).toBe("Undo: Login, Batman · moved to Done");
    // The thing, then who did what to it, under the mark of the agent that did it; and it is read: no pip.
    expect(rows()[0].querySelector("[data-unread-dot], .text-\\(length\\:--text-ui\\)")?.textContent).toBe("Login");
    expect(rows()[0].textContent).toContain("Batman · moved to Done");
    expect(rows()[0].querySelector("[data-mark]")?.getAttribute("data-mark")).toBe("agent");
    expect(bell().querySelector("[data-pip]")).toBeNull();
  });

  it("runs the Undo once on a click, then the row says Undone and the button is gone", async () => {
    agentChanged(change());
    await openChanges();
    await act(async () => undoButtons()[0].click());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(undoButtons()).toHaveLength(0);
    expect(results()).toEqual(["Undone"]);
    expect(rows()).toHaveLength(1);
    // The keyboard stays on the row: the button it pressed is gone.
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("says why when it could only put part of it back", async () => {
    undo.mockReturnValue({ done: false, why: "Robin moved it since" });
    agentChanged(change());
    await openChanges();
    await act(async () => undoButtons()[0].click());
    expect(results()).toEqual(["Robin moved it since"]);
    expect(undoButtons()).toHaveLength(0);
  });

  it("reads Undone when the toast's Undo was the one pressed: they share one handle", async () => {
    agentChanged(change());
    await openChanges();
    // Made in another workspace: the toast offers "Show" before its Undo.
    const toasted = toast.getToasts().find((t) => String(t.id).startsWith("agent-change:ag-panel:")) as unknown as { cancel: { label: string }; action: { onClick: (event: unknown) => void } };
    expect(toasted.cancel.label).toBe("Show");
    await act(async () => toasted.action.onClick(new MouseEvent("click")));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(results()).toEqual(["Undone"]);
    expect(undoButtons()).toHaveLength(0);
  });

  it("has no Undo for a notice, nor for a change kept from before a restart", async () => {
    agentChanged(change({ undo: undefined, text: { who: "Manager", what: "Login", did: "dropped it" } }));
    seed(
      note("old", "plain", "A change from last session", "w2", { type: "change", read: true, key: "change-before-restart" }),
      ...notificationsStore.getState().entries,
    );
    await openChanges();
    expect(rows()).toHaveLength(2);
    expect(undoButtons()).toHaveLength(0);
  });

  it("still goes to what it is about when the row is clicked", async () => {
    agentChanged(change());
    await openChanges();
    await act(async () => rows()[0].click());
    expect(select).toHaveBeenCalledWith("w2");
    completeArrival("w2");
    expect(arrive).toHaveBeenCalledWith("alan");
    expect(undo).not.toHaveBeenCalled();
    expect(content()).toBeNull();
  });

  it("keeps one Undo in the tab order, the focused row's, and the arrows move through the rows from it", async () => {
    agentChanged(change({ agentId: "ag-one", text: { who: "Batman", what: "Older move", did: "moved to Done" } }));
    agentChanged(change({ agentId: "ag-two", text: { who: "Robin", what: "Latest move", did: "moved to Done" } }));
    await openChanges();
    expect(rows().map((r) => r.textContent?.includes("Latest move"))).toEqual([true, false]);
    expect(undoButtons().map((b) => b.tabIndex)).toEqual([0, -1]);
    await press(undoButtons()[0], "ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    expect(undoButtons().map((b) => b.tabIndex)).toEqual([-1, 0]);
  });

  it("opens on the changes when a toast that counts them sends the user there", async () => {
    agentChanged(change());
    seed(...notificationsStore.getState().entries, note("a", "info", "A question", "w1"));
    await render();
    await act(async () => openNotifications("changes"));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("Login");
    // The bell itself opens on the news.
    await act(async () => bell().click());
    await act(async () => bell().click());
    expect(rows()[0].textContent).toContain("A question");
  });
});

describe("the keyboard", () => {
  const three = () => seed(note("c", "info", "Third", "w1"), note("b", "info", "Second", "w1"), note("a", "info", "First", "w1"));

  it("starts on the first notification when the panel opens", async () => {
    three();
    await open();
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("moves through the notifications with the arrows, Home and End, with one row in the tab order", async () => {
    three();
    await open();
    await press(rows()[0], "ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    await press(rows()[1], "ArrowDown");
    expect(document.activeElement).toBe(rows()[2]);
    // The ends stop: no wrap, no escape from the list.
    await press(rows()[2], "ArrowDown");
    expect(document.activeElement).toBe(rows()[2]);
    await press(rows()[2], "ArrowUp");
    expect(document.activeElement).toBe(rows()[1]);
    await press(rows()[1], "Home");
    expect(document.activeElement).toBe(rows()[0]);
    await press(rows()[0], "End");
    expect(document.activeElement).toBe(rows()[2]);
  });

  it("has a native button per notification, which Enter and Space press", async () => {
    three();
    await open();
    expect(rows().every((r) => r.tagName === "BUTTON")).toBe(true);
  });

  it("closes on Escape", async () => {
    three();
    await open();
    await press(rows()[0], "Escape");
    expect(content()).toBeNull();
  });
});
