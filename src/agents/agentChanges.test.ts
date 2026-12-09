// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { agentChanged, undoChange, type AgentChange, type UndoOutcome } from "./agentChanges";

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
  clearMocks();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const change = (over: Partial<AgentChange> = {}): AgentChange => ({ agentId: "batman", workspaceId: "w1", text: 'Batman moved "Login" to Done', ...over });
const entries = () => notificationsStore.getState().entries;
type Action = { label: string; onClick: (event: unknown) => void };
/** The toasts on screen of one agent's changes: one at most. */
const changeToasts = (agentId: string) => toast.getToasts().filter((t) => t.id === `agent-change:${agentId}`) as { title?: string; description?: string; action?: Action; cancel?: Action }[];
const resultToast = (agentId: string) => toast.getToasts().find((t) => t.id === `agent-undo:${agentId}`) as { title?: string } | undefined;
const pressUndoOnToast = (agentId: string) => changeToasts(agentId)[0].action!.onClick(new MouseEvent("click"));
const done: UndoOutcome = { done: true };

describe("the toast", () => {
  it("is one per agent: its next change replaces it, even a plain notice, which leaves no Undo of the last one", () => {
    agentChanged(change({ agentId: "ag-toast", text: "first", undo: () => done }));
    expect(changeToasts("ag-toast")).toHaveLength(1);
    expect(changeToasts("ag-toast")[0].action?.label).toBe("Undo");
    agentChanged(change({ agentId: "ag-toast", text: "second" }));
    expect(changeToasts("ag-toast")).toHaveLength(1);
    expect(changeToasts("ag-toast")[0]).toMatchObject({ title: "second", action: undefined, description: undefined });
    // Another agent's changes are its own toast.
    agentChanged(change({ agentId: "ag-other", text: "third" }));
    expect(changeToasts("ag-other")).toHaveLength(1);
    expect(changeToasts("ag-toast")).toHaveLength(1);
  });

  it("offers Undo only for a change that can be undone", () => {
    agentChanged(change({ agentId: "ag-plain", text: "Manager dropped a task" }));
    expect(changeToasts("ag-plain")[0].action).toBeUndefined();
  });

  // F-56: what an agent made out of the person's view says where it is, and takes them there, at the zoom they have.
  it("leads with Show for what was made out of view, keeping its Undo beside it, and Undo alone for what is in sight", () => {
    const undo = vi.fn((): UndoOutcome => done);
    vi.mocked(mostlyOutOfSight).mockReturnValue(false);
    agentChanged(change({ agentId: "ag-seen", nodeId: "out1", undo }));
    expect(changeToasts("ag-seen")[0]).toMatchObject({ action: { label: "Undo" }, cancel: undefined });
    vi.mocked(mostlyOutOfSight).mockReturnValue(true);
    agentChanged(change({ agentId: "ag-away", nodeId: "out1", undo }));
    expect(changeToasts("ag-away")[0]).toMatchObject({ action: { label: "Show" }, cancel: { label: "Undo" } });
    // The Undo is still the one change's, once.
    changeToasts("ag-away")[0].cancel!.onClick(new MouseEvent("click"));
    expect(undo).toHaveBeenCalledTimes(1);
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
    agentChanged(change({ agentId: "ag-go", workspaceId: "w2", nodeId: "login", text: "Batman showed it" }));
    changeToasts("ag-go")[0].action!.onClick(new MouseEvent("click"));
    await vi.waitFor(() => expect(goToNode).toHaveBeenCalledWith("w2", "login", "Batman showed it", true, true));
  });

  it("asks about the element Show is to pan to: a drawing's own, not its agent", () => {
    vi.mocked(mostlyOutOfSight).mockClear();
    agentChanged(change({ agentId: "ag-draw", nodeId: "agent-id", shows: "drawing-el" }));
    expect(mostlyOutOfSight).toHaveBeenCalledWith("drawing-el");
  });

  it("offers Show for a change in another workspace: it goes there", () => {
    vi.mocked(mostlyOutOfSight).mockReturnValue(false);
    agentChanged(change({ agentId: "ag-ws", workspaceId: "w2", nodeId: "login" }));
    expect(changeToasts("ag-ws")[0]).toMatchObject({ description: "In Second", action: { label: "Show" } });
  });

  it("names the workspace when it is not the one on screen, and says nothing of it when it is", () => {
    agentChanged(change({ agentId: "ag-here", workspaceId: "w1" }));
    expect(changeToasts("ag-here")[0].description).toBeUndefined();
    agentChanged(change({ agentId: "ag-there", workspaceId: "w2" }));
    expect(changeToasts("ag-there")[0].description).toBe("In Second");
    // On the home screen no workspace is shown.
    projectsStore.setState({ view: "home" });
    agentChanged(change({ agentId: "ag-here", workspaceId: "w1" }));
    expect(changeToasts("ag-here")[0].description).toBe("In Main");
  });

  it("never throws, whatever the telling does: the change is made", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // The projects list is gone: the name of the workspace cannot be read.
    projectsStore.setState({ projects: undefined as never });
    expect(() => agentChanged(change({ agentId: "ag-bad", workspaceId: "w2" }))).not.toThrow();
    expect(warn).toHaveBeenCalledWith("agent change not shown", expect.anything());
  });
});

describe("the panel entry", () => {
  it("is one per change, never replaced like the toast, a change entry read and about its node", () => {
    agentChanged(change({ agentId: "ag-panel", workspaceId: "w2", nodeId: "login", text: "first", undo: () => done }));
    agentChanged(change({ agentId: "ag-panel", workspaceId: "w2", nodeId: "login", text: "second" }));
    expect(entries().map((e) => [e.title, e.type, e.read])).toEqual([
      ["second", "change", true],
      ["first", "change", true],
    ]);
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
    agentChanged(change({ text: "a change", undo: () => done }));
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
    agentChanged(change({ text: "a change", undo: () => done }));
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
    agentChanged(change({ agentId: "ag-partial", undo: () => ({ done: false, why: 'Robin moved "Login" since' }) }));
    expect(await undoChange(entries()[0].key!)).toEqual({ done: false, why: 'Robin moved "Login" since' });
    expect(resultToast("ag-partial")?.title).toBe('Partly undone: Robin moved "Login" since');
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
    expect(await undoChange(entries()[0].key!)).toEqual({ done: false, why: "it could not be put back" });
    expect(resultToast("ag-throw")?.title).toBe("Partly undone: it could not be put back");
    expect(warn).toHaveBeenCalled();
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
