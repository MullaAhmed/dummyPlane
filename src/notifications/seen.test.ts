// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setActiveTerminal } from "@/canvas/activeTerminal";
import { nodeInSight } from "@/canvas/arrive";
import type { Workspace } from "@/ipc/db";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import type { ToastKind } from "./capture";
import { CANVAS_SETTLE_MS, installSeenNotifications } from "./seen";
import { notificationsStore, type NotificationEntry } from "./store";

// The canvas does not load under Vitest: what it shows is said here.
vi.mock("@/canvas/arrive", () => ({ nodeInSight: vi.fn(() => true) }));

const workspace = (id: string): Workspace => ({ id, projectId: "p1", name: id, position: 0, pantheon: null, kind: "canvas", folder: null });

const entry = (id: string, type: NotificationEntry["type"], nodeId: string, workspaceId = "w1", kind: ToastKind = type === "question" ? "info" : "plain"): NotificationEntry => ({
  id,
  at: 0,
  type,
  kind,
  title: id,
  read: false,
  plane: { projectId: "p1", workspaceId, nodeId, projectName: "Alpha", workspaceName: null },
});

const read = () => Object.fromEntries(notificationsStore.getState().entries.map((e) => [e.id, e.read]));
const activity = (nodeId: string, state: "working" | "idle" | "waiting", since = 1) => agentActivityStore.getState().apply({ nodeId, activity: state, since });
const terminal = (workspaceId: string) => ({ workspaceId, kind: "terminal", payload: {} });

let uninstall: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(nodeInSight).mockReturnValue(true);
  setActiveTerminal(null);
  agentActivityStore.setState({ activities: {} });
  projectsStore.setState({ view: "project", activeId: "p1" });
  workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [workspace("w1"), workspace("w2")] });
  nodesStore.setState({ nodes: { batman: terminal("w1"), robin: terminal("w1"), elsewhere: terminal("w2"), fleet1: { workspaceId: "w1", kind: "fleet", payload: {} } } } as never);
  notificationsStore.setState({
    entries: [
      entry("batman-ready", "finished", "batman"),
      entry("robin-ready", "finished", "robin"),
      entry("batman-asks", "question", "batman"),
      entry("board-w2", "board", "board2", "w2"),
      entry("fleet-done", "finished", "fleet1", "w1", "success"),
      entry("elsewhere-ready", "finished", "elsewhere", "w2"),
    ],
  });
  uninstall = installSeenNotifications();
});
afterEach(() => {
  uninstall();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const unreadBut = (...ids: string[]) => Object.fromEntries(Object.keys(read()).map((id) => [id, ids.includes(id)]));

describe("what the user has seen is read", () => {
  it("reads an agent's finish when the user enters its terminal, and leaves the others and its question", () => {
    setActiveTerminal("batman");
    expect(read()).toEqual(unreadBut("batman-ready"));
  });

  it("reads it when the keyboard goes into its xterm, though it was the active terminal already", () => {
    setActiveTerminal("robin");
    notificationsStore.setState({ entries: [entry("robin-ready", "finished", "robin")] });
    document.body.innerHTML = '<div data-terminal="robin"><textarea></textarea></div>';
    document.querySelector<HTMLElement>("textarea")!.focus();
    expect(read()).toEqual({ "robin-ready": true });
  });

  it("reads the active terminal's finish when the window comes back to the front: it finished while the user was in another app", () => {
    setActiveTerminal("batman");
    // It finishes again, the window away: the same terminal is still the active one, so nothing changes in the store.
    notificationsStore.setState({ entries: [entry("batman-done", "finished", "batman", "w1", "success"), entry("robin-ready", "finished", "robin")] });
    setActiveTerminal("batman");
    expect(read()).toEqual({ "batman-done": false, "robin-ready": false });
    window.dispatchEvent(new Event("focus"));
    expect(read()).toEqual({ "batman-done": true, "robin-ready": false });
  });

  it("reads a Fleet's finish when the keyboard goes into it", () => {
    document.body.innerHTML = '<div data-fleet="fleet1"><textarea></textarea></div><input id="elsewhere" />';
    document.querySelector<HTMLElement>("#elsewhere")!.focus();
    expect(read()["fleet-done"]).toBe(false);
    document.querySelector<HTMLElement>("textarea")!.focus();
    expect(read()).toEqual(unreadBut("fleet-done"));
  });

  it("reads a bare Ready when its agent works again: it is no longer what it is", () => {
    activity("robin", "idle");
    expect(read()["robin-ready"]).toBe(false);
    activity("robin", "working", 2);
    expect(read()).toEqual(unreadBut("robin-ready"));
  });

  it("keeps a report unread when its agent works again: a Fleet woken by its mission's end, right after it told it Done", () => {
    activity("fleet1", "idle");
    // The Manager ended the mission while the Fleet rested: the "board is finished" line wakes it for its wrap-up.
    activity("fleet1", "working", 2);
    activity("fleet1", "idle", 3);
    expect(read()["fleet-done"]).toBe(false);
    // The user comes to it: seen.
    document.body.innerHTML = '<div data-fleet="fleet1"><textarea></textarea></div>';
    document.querySelector<HTMLElement>("textarea")!.focus();
    expect(read()["fleet-done"]).toBe(true);
  });

  it("does not take the active terminal of a workspace that is not on screen for one the user is in", () => {
    setActiveTerminal("elsewhere");
    window.dispatchEvent(new Event("focus"));
    expect(read()["elsewhere-ready"]).toBe(false);
  });

  it("reads a board done once its workspace is on screen and the board in view, a moment after: its canvas is drawn by then", () => {
    workspacesStore.setState({ activeId: "w2" });
    expect(read()["board-w2"]).toBe(false);
    vi.advanceTimersByTime(CANVAS_SETTLE_MS);
    expect(read()).toEqual(unreadBut("board-w2"));
  });

  it("keeps a board done unread while the board is out of view, and reads it when the window comes back with it in view", () => {
    vi.mocked(nodeInSight).mockReturnValue(false);
    workspacesStore.setState({ activeId: "w2" });
    vi.advanceTimersByTime(CANVAS_SETTLE_MS);
    window.dispatchEvent(new Event("focus"));
    expect(read()["board-w2"]).toBe(false);
    vi.mocked(nodeInSight).mockImplementation((id) => id === "board2");
    window.dispatchEvent(new Event("focus"));
    expect(read()).toEqual(unreadBut("board-w2"));
  });

  it("reads nothing while no project is on screen (the home screen), and the board once its project is shown again", () => {
    projectsStore.setState({ view: "home" });
    setActiveTerminal("batman");
    workspacesStore.setState({ activeId: "w2" });
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(CANVAS_SETTLE_MS);
    expect(Object.values(read()).some(Boolean)).toBe(false);
    projectsStore.setState({ view: "project" });
    vi.advanceTimersByTime(CANVAS_SETTLE_MS);
    expect(read()["board-w2"]).toBe(true);
  });

  it("stops when uninstalled", () => {
    uninstall();
    setActiveTerminal("batman");
    activity("robin", "working");
    workspacesStore.setState({ activeId: "w2" });
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(CANVAS_SETTLE_MS);
    expect(Object.values(read()).some(Boolean)).toBe(false);
  });
});
