// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Project, Workspace } from "@/ipc/db";
import { flushAll } from "@/lib/flush";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { recordNotification, type Recorded } from "./capture";
import {
  connectNotifications,
  loadNotifications,
  MAX_CHANGES,
  MAX_NOTIFICATIONS,
  notificationsStore,
  NOTIFICATIONS_KEY,
  planeOf,
  readNotifications,
  unreadCount,
} from "./store";

const project = (id: string, name: string): Project => ({ id, name, path: `C:/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const workspace = (id: string, projectId: string, name: string): Workspace => ({ id, projectId, name, position: 0, pantheon: null, kind: "canvas", folder: null });

/** The app with project p1 open: its workspaces w1 (on screen) and w2. */
function showProject(active = "w1") {
  projectsStore.setState({ view: "project", activeId: "p1", projects: [project("p1", "Alpha"), project("p2", "Beta")] });
  workspacesStore.setState({
    projectId: "p1",
    activeId: active,
    status: "ready",
    workspaces: [workspace("w1", "p1", "Main"), workspace("w2", "p1", "Second")],
  });
}

let counter = 0;
/** A notification as `recordNotification` hands it over. */
const note = (over: Partial<Recorded> = {}): Recorded => ({
  type: "finished",
  kind: "success",
  title: `note ${counter}`,
  description: undefined,
  context: null,
  read: false,
  at: 1_000 + counter++,
  ...over,
});
const add = (over: Partial<Recorded> = {}) => notificationsStore.getState().add(note(over));
const entries = () => notificationsStore.getState().entries;
const plane = { projectId: "p1", workspaceId: "w1", nodeId: null, projectName: "Alpha", workspaceName: "Main" };

let writes: { key: string; value: unknown }[];
let stored: Map<string, unknown>;

beforeEach(() => {
  counter = 0;
  writes = [];
  stored = new Map();
  notificationsStore.setState({ entries: [], loaded: false });
  nodesStore.setState({ nodes: {} });
  showProject();
  mockIPC((cmd, raw) => {
    const args = raw as { key: string; value: unknown };
    if (cmd === "get_setting") return stored.get(args.key) ?? null;
    if (cmd === "set_setting") writes.push({ key: args.key, value: args.value });
    return undefined;
  });
});
afterEach(() => {
  clearMocks();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what a notification is about", () => {
  it("is the workspace on screen, with its project, when it names nothing", () => {
    add({ type: "board", title: "Board done: all 3 cards finished" });
    expect(entries()[0]).toMatchObject({
      type: "board",
      kind: "success",
      title: "Board done: all 3 cards finished",
      read: false,
      plane: { projectId: "p1", workspaceId: "w1", nodeId: null, projectName: "Alpha", workspaceName: "Main" },
    });
  });

  it("is the node's workspace when it names a node, even with another canvas on screen", () => {
    nodesStore.setState({ nodes: { alan: { workspaceId: "w2", kind: "terminal", payload: { name: "Alan" } } } as never });
    add({ title: "Alan · Done", context: { nodeId: "alan" } });
    expect(entries()[0].plane).toEqual({ projectId: "p1", workspaceId: "w2", nodeId: "alan", projectName: "Alpha", workspaceName: "Second" });
  });

  it("is the workspace it names, when it names no node", () => {
    add({ title: "x", context: { workspaceId: "w2" } });
    expect(entries()[0].plane).toMatchObject({ workspaceId: "w2", nodeId: null, workspaceName: "Second" });
  });

  it("keeps the plane of a node in a project that is no longer open, from the workspaces seen this run", () => {
    connectNotifications();
    showProject();
    nodesStore.setState({ nodes: { old: { workspaceId: "w1", kind: "terminal", payload: { name: "Old" } } } as never });
    // Another project is opened: its list replaces the first one's.
    projectsStore.setState({ activeId: "p2" });
    workspacesStore.setState({ projectId: "p2", activeId: "x1", workspaces: [workspace("x1", "p2", "Other")] });
    add({ title: "Old · Done", context: { nodeId: "old" } });
    expect(entries()[0].plane).toEqual({ projectId: "p1", workspaceId: "w1", nodeId: "old", projectName: "Alpha", workspaceName: "Main" });
  });

  it("is nothing on the home screen: no workspace is shown there", () => {
    projectsStore.setState({ view: "home" });
    add({ title: "No project" });
    expect(entries()[0].plane).toEqual({ projectId: null, workspaceId: null, nodeId: null, projectName: null, workspaceName: null });
  });

  it("is read when it is asked for, without recording anything", () => {
    expect(planeOf({ workspaceId: "w2" }).workspaceName).toBe("Second");
    expect(entries()).toEqual([]);
  });
});

describe("the list", () => {
  it("lists the newest first, each with its type, its tone and the read mark it came with", () => {
    add({ type: "question", kind: "info", title: "one" });
    add({ type: "finished", kind: "error", title: "two", read: true });
    add({ type: "board", kind: "success", title: "three" });
    expect(entries().map((e) => [e.title, e.type, e.kind, e.read])).toEqual([
      ["three", "board", "success", false],
      ["two", "finished", "error", true],
      ["one", "question", "info", false],
    ]);
  });

  it("keeps the last 200, dropping the oldest", () => {
    for (let i = 0; i < MAX_NOTIFICATIONS + 5; i++) add({ title: `n${i}` });
    expect(entries()).toHaveLength(MAX_NOTIFICATIONS);
    expect(entries()[0].title).toBe(`n${MAX_NOTIFICATIONS + 4}`);
    expect(entries()[entries().length - 1].title).toBe("n5");
  });

  it("keeps the newest 500 changes agents made apart from the rest: a busy agent pushes no other entry out", () => {
    for (let i = 0; i < MAX_NOTIFICATIONS; i++) add({ type: i % 2 === 0 ? "finished" : "question", kind: "info", title: `other ${i}` });
    const others = entries().map((e) => e.id);
    const unread = unreadCount(entries());
    for (let i = 0; i < MAX_CHANGES + 10; i++) add({ type: "change", kind: "plain", title: `change ${i}`, read: true });
    const kept = entries();
    expect(kept.filter((e) => e.type === "change")).toHaveLength(MAX_CHANGES);
    // The newest changes stay, the 10 oldest go; every other entry is still in its place.
    expect(kept[0].title).toBe(`change ${MAX_CHANGES + 9}`);
    expect(kept.filter((e) => e.type === "change").pop()?.title).toBe("change 10");
    expect(kept.filter((e) => e.type !== "change").map((e) => e.id)).toEqual(others);
    expect(kept).toHaveLength(MAX_NOTIFICATIONS + MAX_CHANGES);
    // They are recorded read: the bell's count is what it was.
    expect(unreadCount(kept)).toBe(unread);
  });

  it("keeps the others' 200 as before when changes come between them", () => {
    for (let i = 0; i < 5; i++) add({ type: "change", kind: "plain", title: `change ${i}`, read: true });
    for (let i = 0; i < MAX_NOTIFICATIONS + 5; i++) add({ title: `n${i}` });
    expect(entries().filter((e) => e.type !== "change")).toHaveLength(MAX_NOTIFICATIONS);
    expect(entries().filter((e) => e.type === "change")).toHaveLength(5);
  });

  it("carries the key the caller recorded it with, and no other entry has one", () => {
    add({ type: "change", kind: "plain", title: "moved", read: true, key: "change-7" });
    add({ title: "finished" });
    expect(entries().map((e) => e.key)).toEqual([undefined, "change-7"]);
    expect("key" in entries()[0]).toBe(false);
  });

  it("keeps two notifications with the same words apart: each is news of its own", () => {
    add({ title: "Batman · Done" });
    add({ title: "Batman · Done" });
    expect(entries()).toHaveLength(2);
  });
});

describe("unread", () => {
  it("counts those not read yet, and a click reads one", () => {
    add({ title: "a" });
    add({ title: "b" });
    add({ title: "c" });
    expect(unreadCount(entries())).toBe(3);
    notificationsStore.getState().markRead(entries()[1].id);
    expect(unreadCount(entries())).toBe(2);
    expect(entries().find((e) => e.title === "b")?.read).toBe(true);
  });

  it("reads an agent's questions once it no longer waits, and nothing else", () => {
    nodesStore.setState({ nodes: { batman: { workspaceId: "w1", kind: "terminal", payload: { name: "Batman" } }, robin: { workspaceId: "w1", kind: "terminal", payload: { name: "Robin" } } } as never });
    add({ type: "question", kind: "info", title: "Batman · Waiting", context: { nodeId: "batman" } });
    add({ type: "question", kind: "info", title: "Robin · Waiting", context: { nodeId: "robin" } });
    add({ type: "finished", title: "A turn about no agent" });
    notificationsStore.getState().markQuestionsRead("batman");
    expect(entries().map((e) => [e.title, e.read])).toEqual([
      ["A turn about no agent", false],
      ["Robin · Waiting", false],
      ["Batman · Waiting", true],
    ]);
    const before = entries();
    notificationsStore.getState().markQuestionsRead("batman");
    expect(entries()).toBe(before);
  });

  it("reads an agent's finish once the user came to it, and a board done once it is in view, each by its node", () => {
    nodesStore.setState({
      nodes: {
        batman: { workspaceId: "w1", kind: "terminal", payload: { name: "Batman" } },
        robin: { workspaceId: "w1", kind: "terminal", payload: { name: "Robin" } },
        board1: { workspaceId: "w1", kind: "kanban", payload: {} },
        board2: { workspaceId: "w2", kind: "kanban", payload: {} },
      } as never,
    });
    add({ type: "finished", kind: "plain", title: "Batman · Ready", context: { nodeId: "batman" } });
    add({ type: "question", kind: "info", title: "Robin · Waiting", context: { nodeId: "robin" } });
    add({ type: "board", title: "Board done in w1", context: { nodeId: "board1", workspaceId: "w1" } });
    add({ type: "board", title: "Board done in w2", context: { nodeId: "board2", workspaceId: "w2" } });
    const read = () => Object.fromEntries(entries().map((e) => [e.title, e.read]));
    // A question is not a finish: it stays unread until its agent no longer waits.
    notificationsStore.getState().markFinishesRead("robin");
    expect(unreadCount(entries())).toBe(4);
    notificationsStore.getState().markFinishesRead("batman");
    expect(read()).toEqual({ "Batman · Ready": true, "Robin · Waiting": false, "Board done in w1": false, "Board done in w2": false });
    notificationsStore.getState().markBoardRead("board1");
    expect(read()).toEqual({ "Batman · Ready": true, "Robin · Waiting": false, "Board done in w1": true, "Board done in w2": false });
    // Nothing left to read: the list is not written again.
    const before = entries();
    notificationsStore.getState().markFinishesRead("batman");
    notificationsStore.getState().markBoardRead("board1");
    expect(entries()).toBe(before);
  });

  it("reads only a bare Ready when its agent works again: what it reported stays unread until the user comes to it", () => {
    nodesStore.setState({
      nodes: { batman: { workspaceId: "w1", kind: "terminal", payload: { name: "Batman" } }, robin: { workspaceId: "w1", kind: "terminal", payload: { name: "Robin" } } } as never,
    });
    add({ type: "finished", kind: "plain", title: "Batman · Ready", context: { nodeId: "batman" } });
    add({ type: "finished", kind: "success", title: "Robin · Done", context: { nodeId: "robin" } });
    notificationsStore.getState().markFinishesRead("batman", true);
    notificationsStore.getState().markFinishesRead("robin", true);
    expect(entries().map((e) => [e.title, e.read])).toEqual([
      ["Robin · Done", false],
      ["Batman · Ready", true],
    ]);
    notificationsStore.getState().markFinishesRead("robin");
    expect(unreadCount(entries())).toBe(0);
  });

  it("marks all read, leaving the entries", () => {
    add({ title: "a" });
    add({ title: "b" });
    notificationsStore.getState().markAllRead();
    expect(unreadCount(entries())).toBe(0);
    expect(entries()).toHaveLength(2);
  });

  it("clears the list", () => {
    add({ title: "a" });
    notificationsStore.getState().clear();
    expect(entries()).toEqual([]);
  });

  it("leaves the state alone when there is nothing to change", () => {
    const before = notificationsStore.getState().entries;
    notificationsStore.getState().markAllRead();
    notificationsStore.getState().clear();
    expect(notificationsStore.getState().entries).toBe(before);
  });
});

describe("what is saved", () => {
  const row = (i: number, extra: Record<string, unknown> = {}) => ({ id: `id${i}`, at: i, type: "finished", kind: "success", title: `t${i}`, read: i % 2 === 0, plane, ...extra });

  it("reads back the entries it can, newest first, at most 200, and drops the rest", () => {
    const rows = [...Array.from({ length: 250 }, (_, i) => row(i)), null, 3, { id: "x" }, row(999, { kind: "bogus" }), row(998, { title: "" }), row(997, { type: "error" }), row(5)];
    const read = readNotifications(rows);
    expect(read).toHaveLength(MAX_NOTIFICATIONS);
    expect(read[0].id).toBe("id249");
    expect(readNotifications("nope")).toEqual([]);
    expect(readNotifications(null)).toEqual([]);
  });

  it("never reads a change back: it is this session's only", () => {
    expect(readNotifications([row(1, { type: "change", kind: "plain", read: true }), row(2)]).map((e) => e.id)).toEqual(["id2"]);
  });

  it("drops the popups of the old history, saved with no type: the panel keeps three kinds of news now", () => {
    const old = { id: "old", at: 9, kind: "error", title: "Could not push", description: "rejected", action: "Retry", read: false, plane };
    expect(readNotifications([old, row(1)]).map((e) => e.id)).toEqual(["id1"]);
  });

  it("reads a row saved twice as one", () => {
    expect(readNotifications([row(1), { ...row(1) }])).toHaveLength(1);
  });

  it("reads an entry with its type, its tone, its plane, its read mark and its description", () => {
    const [entry] = readNotifications([
      { id: "a", at: 5, type: "question", kind: "info", title: "Batman · Waiting", description: "Has a question for you", read: true, plane: { ...plane, nodeId: "batman" } },
    ]);
    expect(entry).toEqual({
      id: "a",
      at: 5,
      type: "question",
      kind: "info",
      title: "Batman · Waiting",
      description: "Has a question for you",
      read: true,
      plane: { ...plane, nodeId: "batman" },
    });
  });

  it("writes the list a second after the last change, as one write", async () => {
    vi.useFakeTimers();
    await loadNotifications();
    await vi.advanceTimersByTimeAsync(1100);
    writes.length = 0;
    add({ title: "a" });
    add({ title: "b" });
    add({ title: "c" });
    await vi.advanceTimersByTimeAsync(900);
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(writes).toHaveLength(1);
    expect(writes[0].key).toBe(NOTIFICATIONS_KEY);
    expect((writes[0].value as Record<string, unknown>[]).map((e) => [e.title, e.type])).toEqual([
      ["c", "finished"],
      ["b", "finished"],
      ["a", "finished"],
    ]);
  });

  it("writes at once when the app is asked to save everything (closing, switching project)", async () => {
    vi.useFakeTimers();
    await loadNotifications();
    await vi.advanceTimersByTimeAsync(1100);
    writes.length = 0;
    add({ title: "last words" });
    await flushAll();
    expect(writes).toHaveLength(1);
  });

  it("loads the saved list at boot, newest first", async () => {
    stored.set(NOTIFICATIONS_KEY, [row(10, { title: "older", read: true }), row(20, { title: "newer", type: "question", kind: "info", read: false })]);
    await loadNotifications();
    expect(entries().map((e) => e.title)).toEqual(["newer", "older"]);
    expect(entries()[0]).toMatchObject({ type: "question", read: false, plane: { workspaceId: "w1", workspaceName: "Main" } });
    expect(notificationsStore.getState().loaded).toBe(true);
  });

  it("writes over the old popup history at the first save, once: what it could read stays", async () => {
    vi.useFakeTimers();
    const oldPopup = { id: "old", at: 9, kind: "warning", title: "Past Max agents", read: false, plane };
    stored.set(NOTIFICATIONS_KEY, [oldPopup, row(1, { title: "kept" })]);
    await loadNotifications();
    expect(entries().map((e) => e.title)).toEqual(["kept"]);
    await vi.advanceTimersByTimeAsync(1100);
    expect((writes[writes.length - 1].value as { id: string }[]).map((e) => e.id)).toEqual(["id1"]);
  });

  it("puts what was recorded during boot above the saved list, and writes both", async () => {
    vi.useFakeTimers();
    stored.set(NOTIFICATIONS_KEY, [row(10, { title: "from last run", read: true })]);
    connectNotifications();
    // A question asked before the list was read.
    recordNotification({ type: "question", kind: "info", title: "Batman · Waiting" });
    expect(entries().map((e) => e.title)).toEqual(["Batman · Waiting"]);
    await loadNotifications();
    expect(entries().map((e) => e.title)).toEqual(["Batman · Waiting", "from last run"]);
    await vi.advanceTimersByTimeAsync(1100);
    expect((writes[writes.length - 1].value as { title: string }[]).map((e) => e.title)).toEqual(["Batman · Waiting", "from last run"]);
  });

  it("writes nothing before the saved list was read: it is the only copy", async () => {
    vi.useFakeTimers();
    connectNotifications();
    add({ title: "too early" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toEqual([]);
  });

  it("leaves a list it could not read on disk: nothing is written this run, and no popup says so", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mockIPC((cmd, raw) => {
      if (cmd === "get_setting") throw new Error("db locked");
      if (cmd === "set_setting") writes.push(raw as { key: string; value: unknown });
      return undefined;
    });
    await loadNotifications();
    expect(notificationsStore.getState().loaded).toBe(false);
    add({ title: "after the failure" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toEqual([]);
    expect(entries()).toHaveLength(1);
  });

  it("does not loop when a save fails: it is logged, never shown as a popup", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await loadNotifications();
    await vi.advanceTimersByTimeAsync(1100);
    mockIPC((cmd) => {
      if (cmd === "set_setting") throw new Error("disk full");
      return null;
    });
    const before = entries().length;
    add({ title: "a" });
    await vi.advanceTimersByTimeAsync(1100);
    expect(warn).toHaveBeenCalledWith("notifications not saved", expect.anything());
    expect(entries()).toHaveLength(before + 1);
  });
});

describe("one row per agent and per board", () => {
  const agents = () =>
    nodesStore.setState({
      nodes: {
        batman: { workspaceId: "w1", kind: "terminal", payload: { name: "Batman" } },
        robin: { workspaceId: "w1", kind: "terminal", payload: { name: "Robin" } },
        board1: { workspaceId: "w1", kind: "kanban", payload: {} },
      } as never,
    });
  const titles = () => entries().map((e) => e.title);

  it("keeps an agent's latest word: its newer finish replaces the older, and the question it asked before", () => {
    showProject();
    agents();
    add({ type: "finished", kind: "plain", title: "Batman · Ready (1)", context: { nodeId: "batman" } });
    add({ type: "finished", kind: "plain", title: "Robin · Ready", context: { nodeId: "robin" } });
    add({ type: "question", kind: "info", title: "Batman · Waiting", context: { nodeId: "batman" } });
    expect(titles()).toEqual(["Batman · Waiting", "Robin · Ready"]);
    add({ type: "finished", kind: "plain", title: "Batman · Ready (2)", context: { nodeId: "batman" } });
    expect(titles()).toEqual(["Batman · Ready (2)", "Robin · Ready"]);
    add({ type: "finished", kind: "success", title: "Batman · Done", context: { nodeId: "batman" } });
    expect(titles()).toEqual(["Batman · Done", "Robin · Ready"]);
  });

  it("keeps a board's latest done, apart from the agents'", () => {
    showProject();
    agents();
    add({ type: "board", title: "Board done: all 3 cards finished", context: { nodeId: "board1" } });
    add({ type: "finished", kind: "plain", title: "Batman · Ready", context: { nodeId: "batman" } });
    add({ type: "board", title: "Board done: all 4 cards finished", context: { nodeId: "board1" } });
    expect(titles()).toEqual(["Board done: all 4 cards finished", "Batman · Ready"]);
  });

  it("never replaces a change (each has its Undo), news about no node, nor news recorded standalone", () => {
    showProject();
    agents();
    add({ type: "change", kind: "plain", title: "Batman moved a card", context: { nodeId: "batman" }, read: true, key: "c1" });
    add({ type: "change", kind: "plain", title: "Batman moved another", context: { nodeId: "batman" }, read: true, key: "c2" });
    add({ type: "question", kind: "info", title: "Batman proposes a preset", context: { nodeId: "batman" }, standalone: true });
    add({ type: "finished", title: "A finish about no node" });
    add({ type: "finished", title: "Another about no node" });
    add({ type: "finished", kind: "plain", title: "Batman · Ready", context: { nodeId: "batman" } });
    expect(titles()).toEqual(["Batman · Ready", "Another about no node", "A finish about no node", "Batman proposes a preset", "Batman moved another", "Batman moved a card"]);
    // The proposal is not the agent's state: a later finish leaves it, and it is saved as what it is.
    expect(entries().find((e) => e.title === "Batman proposes a preset")?.standalone).toBe(true);
  });

  it("reads a history kept from before as one row per agent: the newest of each", () => {
    const row = (id: string, at: number, title: string, nodeId: string | null, type = "finished") => ({ id, at, type, kind: "plain", title, read: false, plane: { ...plane, nodeId } });
    const read = readNotifications([
      row("1", 10, "Batman · Ready (old)", "batman"),
      row("2", 20, "Robin · Ready", "robin"),
      row("3", 30, "Batman · Waiting", "batman", "question"),
      row("4", 40, "Batman · Ready (new)", "batman"),
      row("5", 50, "No node", null),
      row("6", 60, "No node again", null),
      { ...row("7", 5, "Batman proposes a preset", "batman", "question"), standalone: true },
    ]);
    expect(read.map((e) => e.title)).toEqual(["No node again", "No node", "Batman · Ready (new)", "Robin · Ready", "Batman proposes a preset"]);
    expect(read[4]!.standalone).toBe(true);
  });
});
