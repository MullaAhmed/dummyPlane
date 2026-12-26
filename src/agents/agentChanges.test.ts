// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { toast } from "sonner";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Project, Workspace } from "@/ipc/db";
import { flushAll } from "@/lib/flush";
import { connectNotifications, loadNotifications, MAX_CHANGES, notificationsStore, NOTIFICATIONS_KEY, unreadCount } from "@/notifications/store";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { mostlyOutOfSight, panToNode } from "@/canvas/arrive";
import { goToNode } from "@/commands/goToRun";
import { notificationPanelStore } from "@/notifications/panelStore";
import { agentChanged, MAX_TELLERS, MAX_UNDO_ALL, resetTellings, undoChange, type AgentChange, type UndoOutcome } from "./agentChanges";
import type { ChangeLine } from "./changeLine";

// Where the canvas stands is the canvas's: the toast asks it whether what the agent made is in sight.
vi.mock("@/canvas/arrive", () => ({ mostlyOutOfSight: vi.fn(() => false), panToNode: vi.fn(() => true) }));
vi.mock("@/commands/goToRun", () => ({ goToNode: vi.fn() }));

const project = (id: string, name: string): Project => ({ id, name, path: `C:/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const workspace = (id: string, projectId: string, name: string): Workspace => ({ id, projectId, name, position: 0, pantheon: null, kind: "canvas", folder: null });

let writes: { key: string; value: unknown }[];

beforeEach(() => {
  writes = [];
  notificationsStore.setState({ entries: [], loaded: false });
  connectNotifications();
  nodesStore.setState({ nodes: { login: { workspaceId: "w2", kind: "kanban", payload: { title: "Sprint" } } } as never });
  projectsStore.setState({ view: "project", activeId: "p1", projects: [project("p1", "Alpha")] });
  workspacesStore.setState({ projectId: "p1", activeId: "w1", status: "ready", workspaces: [workspace("w1", "p1", "Main"), workspace("w2", "p1", "Second")] });
  mockIPC((cmd, raw) => {
    const args = raw as { key: string; value: unknown };
    if (cmd === "get_setting") return null;
    if (cmd === "set_setting") writes.push({ key: args.key, value: args.value });
    return undefined;
  });
});
afterEach(() => {
  toast.dismiss();
  // No toaster is mounted to say the toasts left.
  resetTellings();
  clearMocks();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const login: ChangeLine = { who: "Batman", what: "Login", did: "moved to Done" };
/** Another change of the same agent, by the name of what it changed. */
const to = (what: string, who = "Batman"): ChangeLine => ({ who, what, did: "moved to Done" });
const change = (over: Partial<AgentChange> = {}): AgentChange => ({ agentId: "batman", workspaceId: "w1", text: login, ...over });
const entries = () => notificationsStore.getState().entries;
type Action = { label: string; onClick: (event: unknown) => void };
/** The toasts on screen of one agent's changes: one at most. Its title is the thing changed, as it was given. */
const changeToasts = (agentId: string) =>
  toast.getToasts().filter((t) => String(t.id).startsWith(`agent-change:${agentId}:`)).map((t) => {
    const told = t as { title?: unknown; description?: string; action?: Action; cancel?: Action; onAutoClose?: (toast: never) => void };
    return { ...told, title: (told.title as ReactElement<{ children: string }>).props.children };
  });
/** The one shown last: without a toaster, one that left still stands in the list. */
const newest = (agentId: string) => {
  const all = changeToasts(agentId);
  return all[all.length - 1];
};
const resultToast = (agentId: string) => toast.getToasts().find((t) => t.id === `agent-undo:${agentId}`) as { title?: string; description?: string } | undefined;
const click = (button: Action | undefined) => button!.onClick(new MouseEvent("click"));
const pressUndoOnToast = (agentId: string) => click(changeToasts(agentId)[0].action);
const done: UndoOutcome = { done: true };

describe("the toast", () => {
  it("says the thing, then who did what to it: no sentence, no quotes, and its whole name", () => {
    const long = "Return 409 on a duplicate email so the sign-in page can say which field is wrong";
    agentChanged(change({ agentId: "ag-words", text: { who: "Batman", what: long, did: "added to To do" } }));
    expect(changeToasts("ag-words")[0]).toMatchObject({ title: long, description: "Batman · added to To do" });
  });

  it("offers Undo only for a change that can be undone", () => {
    agentChanged(change({ agentId: "ag-plain", text: to("Login", "Manager") }));
    expect(changeToasts("ag-plain")[0].action).toBeUndefined();
  });

  // F-56: what an agent made out of the person's view says where it is, and takes them there, at the zoom they have.
  it("offers Show before its Undo for what was made out of view, and Undo alone for what is in sight", () => {
    const undo = vi.fn((): UndoOutcome => done);
    vi.mocked(mostlyOutOfSight).mockReturnValue(false);
    agentChanged(change({ agentId: "ag-seen", nodeId: "out1", undo }));
    expect(changeToasts("ag-seen")[0]).toMatchObject({ action: { label: "Undo" }, cancel: undefined });
    vi.mocked(mostlyOutOfSight).mockReturnValue(true);
    agentChanged(change({ agentId: "ag-away", nodeId: "out1", undo }));
    expect(changeToasts("ag-away")[0]).toMatchObject({ cancel: { label: "Show" }, action: { label: "Undo" } });
    // The Undo is still the one change's, once.
    pressUndoOnToast("ag-away");
    expect(undo).toHaveBeenCalledTimes(1);
    resetTellings();
    // A notice with no Undo says only where it is.
    agentChanged(change({ agentId: "ag-away-plain", nodeId: "out1" }));
    expect(changeToasts("ag-away-plain")[0]).toMatchObject({ action: { label: "Show" }, cancel: undefined });
    // A change that made nothing to look at has no Show.
    agentChanged(change({ agentId: "ag-nothing", undo }));
    expect(changeToasts("ag-nothing")[0].action?.label).toBe("Undo");
  });

  it("pans to what was made on the canvas on screen, without activating it; goes to the change's node in another workspace", async () => {
    vi.mocked(mostlyOutOfSight).mockReturnValue(true);
    agentChanged(change({ agentId: "ag-pan", nodeId: "agent-id", shows: "drawing-el" }));
    changeToasts("ag-pan")[0].action!.onClick(new MouseEvent("click"));
    expect(panToNode).toHaveBeenCalledWith("drawing-el");
    expect(goToNode).not.toHaveBeenCalled();
    agentChanged(change({ agentId: "ag-go", workspaceId: "w2", nodeId: "login", text: to("Results") }));
    changeToasts("ag-go")[0].action!.onClick(new MouseEvent("click"));
    await vi.waitFor(() => expect(goToNode).toHaveBeenCalledWith("w2", "login", "Results", true, true));
  });

  it("asks about the element Show is to pan to: a drawing's own, not its agent", () => {
    vi.mocked(mostlyOutOfSight).mockClear();
    agentChanged(change({ agentId: "ag-draw", nodeId: "agent-id", shows: "drawing-el" }));
    expect(mostlyOutOfSight).toHaveBeenCalledWith("drawing-el");
  });

  it("offers Show for a change in another workspace: it goes there", () => {
    vi.mocked(mostlyOutOfSight).mockReturnValue(false);
    agentChanged(change({ agentId: "ag-ws", workspaceId: "w2", nodeId: "login" }));
    expect(changeToasts("ag-ws")[0]).toMatchObject({ description: "Batman · moved to Done · in Second", action: { label: "Show" } });
  });

  it("names the workspace when it is not the one on screen, and says nothing of it when it is", () => {
    agentChanged(change({ agentId: "ag-here", workspaceId: "w1" }));
    expect(changeToasts("ag-here")[0].description).toBe("Batman · moved to Done");
    agentChanged(change({ agentId: "ag-there", workspaceId: "w2" }));
    expect(changeToasts("ag-there")[0].description).toBe("Batman · moved to Done · in Second");
    resetTellings();
    // On the home screen no workspace is shown.
    projectsStore.setState({ view: "home" });
    agentChanged(change({ agentId: "ag-home", workspaceId: "w1" }));
    expect(changeToasts("ag-home")[0].description).toBe("Batman · moved to Done · in Main");
  });

  it("never throws, whatever the telling does: the change is made", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // The projects list is gone: the name of the workspace cannot be read.
    projectsStore.setState({ projects: undefined as never });
    expect(() => agentChanged(change({ agentId: "ag-bad", workspaceId: "w2" }))).not.toThrow();
    expect(warn).toHaveBeenCalledWith("agent change not shown", expect.anything());
  });
});

describe("several changes at once", () => {
  it("join one agent's toast, which counts them over what they are, the newest first", () => {
    agentChanged(change({ agentId: "ag-burst", text: to("Login"), undo: () => done }));
    agentChanged(change({ agentId: "ag-burst", text: to("Logout"), undo: () => done }));
    agentChanged(change({ agentId: "ag-burst", text: to("Login"), undo: () => done }));
    expect(changeToasts("ag-burst")).toHaveLength(1);
    expect(changeToasts("ag-burst")[0]).toMatchObject({ title: "Batman · 3 changes", description: "Login, Logout", cancel: { label: "See all" }, action: { label: "Undo all" } });
    // The panel has each, with its own Undo.
    expect(entries()).toHaveLength(3);
  });

  it("are taken back by Undo all, the last made first, each once, and told in one toast", async () => {
    const order: string[] = [];
    for (const name of ["first", "second", "third"]) agentChanged(change({ agentId: "ag-all", text: to(name), undo: () => (order.push(name), done) }));
    // One taken back in the panel already is passed over.
    await undoChange(entries()[1].key!);
    const all = changeToasts("ag-all")[0].action;
    click(all);
    await vi.waitFor(() => expect(resultToast("ag-all")?.title).toBe("2 changes undone"));
    expect(order).toEqual(["second", "third", "first"]);
    click(all);
    await Promise.resolve();
    expect(order).toHaveLength(3);
  });

  it("say how many Undo all took back when some stay, and why", async () => {
    agentChanged(change({ agentId: "ag-some", text: to("first"), undo: () => done }));
    agentChanged(change({ agentId: "ag-some", text: to("second"), undo: () => ({ done: false, why: "Moved again since" }) }));
    pressUndoOnToast("ag-some");
    await vi.waitFor(() => expect(resultToast("ag-some")).toMatchObject({ title: "1 of 2 changes undone", description: "Moved again since" }));
  });

  it("offer no Undo all when one has no Undo, nor past the few it can stand for: See all alone", () => {
    agentChanged(change({ agentId: "ag-mixed", undo: () => done }));
    agentChanged(change({ agentId: "ag-mixed" }));
    expect(changeToasts("ag-mixed")[0]).toMatchObject({ cancel: undefined, action: { label: "See all" } });
    for (let i = 0; i <= MAX_UNDO_ALL; i++) agentChanged(change({ agentId: "ag-lots", undo: () => done }));
    expect(changeToasts("ag-lots")[0]).toMatchObject({ title: `Batman · ${MAX_UNDO_ALL + 1} changes`, cancel: undefined, action: { label: "See all" } });
  });

  it("show in the panel, on the changes, from See all; the home screen has no panel to open", () => {
    agentChanged(change({ agentId: "ag-see" }));
    agentChanged(change({ agentId: "ag-see" }));
    click(changeToasts("ag-see")[0].action);
    expect(notificationPanelStore.getState()).toEqual({ open: true, filter: "changes" });
    projectsStore.setState({ view: "home" });
    agentChanged(change({ agentId: "ag-home-many" }));
    agentChanged(change({ agentId: "ag-home-many" }));
    expect(changeToasts("ag-home-many")[0].action).toBeUndefined();
  });

  it("start a new toast once the last one left, by itself or by a click", () => {
    agentChanged(change({ agentId: "ag-again", undo: () => done }));
    const first = changeToasts("ag-again")[0];
    first.onAutoClose!(undefined as never);
    agentChanged(change({ agentId: "ag-again", text: to("Logout"), undo: () => done }));
    expect(newest("ag-again")).toMatchObject({ title: "Logout", description: "Batman · moved to Done" });
    click(newest("ag-again").action);
    agentChanged(change({ agentId: "ag-again", text: to("Docs"), undo: () => done }));
    expect(newest("ag-again").title).toBe("Docs");
  });

  it("are counted in one toast once more than two agents tell at a time, and no agent's is lost", () => {
    const names = ["Batman", "Robin", "Alfred"];
    names.slice(0, MAX_TELLERS).forEach((who) => agentChanged(change({ agentId: who, text: to("Login", who), undo: () => done })));
    expect(changeToasts("all")).toHaveLength(0);
    agentChanged(change({ agentId: "Alfred", text: to("Login", "Alfred"), undo: () => done }));
    expect(changeToasts("all")[0]).toMatchObject({ title: "3 agents · 3 changes", description: "Alfred, Robin, Batman", cancel: undefined, action: { label: "See all" } });
    for (const who of names) expect(changeToasts(who)).toHaveLength(0);
    // While it stands, each agent's next change is counted there.
    agentChanged(change({ agentId: "Robin", text: to("Docs", "Robin"), undo: () => done }));
    expect(changeToasts("all")[0].title).toBe("3 agents · 4 changes");
    expect(changeToasts("Robin")).toHaveLength(0);
    expect(entries()).toHaveLength(4);
  });
});

describe("the panel entry", () => {
  it("is one per change, never replaced like the toast, a change entry read and about its node", () => {
    agentChanged(change({ agentId: "ag-panel", workspaceId: "w2", nodeId: "login", text: to("first"), undo: () => done }));
    agentChanged(change({ agentId: "ag-panel", workspaceId: "w2", nodeId: "login", text: to("second") }));
    expect(entries().map((e) => [e.title, e.type, e.read])).toEqual([
      ["second", "change", true],
      ["first", "change", true],
    ]);
    expect(entries()[0]).toMatchObject({ description: "Batman · moved to Done", by: "ag-panel" });
    expect(entries()[0].plane).toMatchObject({ workspaceId: "w2", nodeId: "login", workspaceName: "Second" });
    expect(entries()[0].key).not.toBe(entries()[1].key);
    // Read when recorded: it never lights the bell.
    expect(unreadCount(entries())).toBe(0);
  });

  it("is kept for the session only: the saved list never holds a change", async () => {
    vi.useFakeTimers();
    await loadNotifications();
    await vi.advanceTimersByTimeAsync(1100);
    writes.length = 0;
    notificationsStore.getState().add({ type: "finished", kind: "success", title: "Batman · Done", description: undefined, context: null, read: false, at: 1 });
    agentChanged(change({ text: to("a change"), undo: () => done }));
    await flushAll();
    const last = writes[writes.length - 1];
    expect(last.key).toBe(NOTIFICATIONS_KEY);
    expect((last.value as { title: string }[]).map((e) => e.title)).toEqual(["Batman · Done"]);
    expect(entries().map((e) => e.title)).toEqual(["a change", "Batman · Done"]);
  });

  it("writes nothing for a change alone: the saved list has not changed", async () => {
    vi.useFakeTimers();
    await loadNotifications();
    await vi.advanceTimersByTimeAsync(1100);
    writes.length = 0;
    agentChanged(change({ text: to("a change"), undo: () => done }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(writes).toEqual([]);
  });
});

describe("Undo", () => {
  it("runs once, from the toast or the panel, whichever comes first, and tells it in a toast", async () => {
    const undo = vi.fn((): UndoOutcome => done);
    agentChanged(change({ agentId: "ag-once-undo", undo }));
    const key = entries()[0].key!;
    pressUndoOnToast("ag-once-undo");
    expect(undo).toHaveBeenCalledTimes(1);
    expect(await undoChange(key)).toBeNull();
    await vi.waitFor(() => expect(resultToast("ag-once-undo")?.title).toBe("Undone"));
    pressUndoOnToast("ag-once-undo");
    expect(await undoChange(key)).toBeNull();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("is taken while an asynchronous one is under way: a second press does nothing", async () => {
    let finish: (outcome: UndoOutcome) => void = () => undefined;
    const undo = vi.fn(() => new Promise<UndoOutcome>((resolve) => (finish = resolve)));
    agentChanged(change({ agentId: "ag-async", undo }));
    const key = entries()[0].key!;
    const first = undoChange(key);
    expect(await undoChange(key)).toBeNull();
    finish(done);
    expect(await first).toEqual(done);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("says why when it could not put everything back: Partly undone, with the reason", async () => {
    agentChanged(change({ agentId: "ag-partial", undo: () => ({ done: false, why: "Moved again since" }) }));
    expect(await undoChange(entries()[0].key!)).toEqual({ done: false, why: "Moved again since" });
    expect(resultToast("ag-partial")?.title).toBe("Partly undone");
    expect(resultToast("ag-partial")?.description).toBe("Moved again since");
  });

  it("says so when it throws, and the change stays as it is", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    agentChanged(
      change({
        agentId: "ag-throw",
        undo: () => {
          throw new Error("scene gone");
        },
      }),
    );
    expect(await undoChange(entries()[0].key!)).toEqual({ done: false, why: "It could not be put back" });
    expect(resultToast("ag-throw")).toMatchObject({ title: "Partly undone", description: "It could not be put back" });
    expect(warn).toHaveBeenCalled();
  });

  it("of one browser's change outlives all that another, or an agent, changes after it", async () => {
    const undo = vi.fn((): UndoOutcome => done);
    agentChanged(change({ agentId: "ag-one", undo }));
    agentChanged(change({ agentId: "browser:one", undo }));
    const [theirs, mine] = entries().map(({ key }) => key!);
    for (let i = 0; i <= MAX_CHANGES; i++) agentChanged(change({ agentId: "browser:two", undo }));
    expect(entries()).toHaveLength(MAX_CHANGES + 2);
    expect(await undoChange(theirs)).toEqual(done);
    expect(await undoChange(mine)).toEqual(done);
  });

  it("is not there for a notice, nor for a change whose entry was dropped: the oldest go first", async () => {
    agentChanged(change({ agentId: "ag-notice" }));
    expect(await undoChange(entries()[0].key!)).toBeNull();
    expect(await undoChange("change-unknown")).toBeNull();
    const undo = vi.fn((): UndoOutcome => done);
    agentChanged(change({ agentId: "ag-many", undo }));
    const oldest = entries()[0].key!;
    for (let i = 0; i < MAX_CHANGES; i++) agentChanged(change({ agentId: "ag-many", undo }));
    expect(entries()).toHaveLength(MAX_CHANGES);
    expect(await undoChange(oldest)).toBeNull();
    expect(await undoChange(entries()[0].key!)).toEqual(done);
    expect(undo).toHaveBeenCalledTimes(1);
  });
});
