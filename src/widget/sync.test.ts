import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goToAgent } from "@/commands/goToRun";
import type { Project, Workspace } from "@/ipc/db";
import { onWidgetGo, widgetSnapshot } from "@/ipc/widget";
import { openNotification } from "@/notifications/go";
import { reachAgent } from "@/notifications/reachAgent";
import { connectNotifications, notificationsStore, type NotificationEntry } from "@/notifications/store";
import { readSource } from "@/theme/cssBlocks";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { goFromWidget, installWidgetSync } from "./sync";

vi.mock("@/ipc/widget", () => ({ widgetSnapshot: vi.fn(() => Promise.resolve()), onWidgetGo: vi.fn(() => Promise.resolve(() => undefined)) }));
vi.mock("@/notifications/go", () => ({ openNotification: vi.fn(() => Promise.resolve()) }));
vi.mock("@/commands/goToRun", () => ({ goToAgent: vi.fn() }));
vi.mock("@/notifications/reachAgent", async (original) => {
  const real = await original<typeof import("@/notifications/reachAgent")>();
  return { reachAgent: vi.fn(real.reachAgent) };
});

const project = (id: string, name: string): Project => ({ id, name, path: `C:/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const workspace = (id: string, name: string): Workspace => ({ id, projectId: "p1", name, position: 0, pantheon: null, kind: "canvas", folder: null });
const entry: NotificationEntry = {
  id: "n1",
  at: 1,
  type: "finished",
  kind: "success",
  title: "Loki · Done",
  read: false,
  plane: { projectId: "p1", workspaceId: "w1", nodeId: "loki", projectName: "Alpha", workspaceName: "Main" },
};

let uninstall: (() => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  projectsStore.setState({ view: "project", activeId: "p1", projects: [project("p1", "Alpha")] });
  workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [workspace("w1", "Main")] } as never);
  nodesStore.setState({ nodes: { storm: { workspaceId: "w1", kind: "terminal", payload: { name: "Storm", agent: "claude" } } } } as never);
  terminalStatusStore.setState({ statuses: {} } as never);
  notificationsStore.setState({ entries: [entry] });
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
});

describe("a click in the corner widget, back in the main window", () => {
  it("opens a notification as the panel does", () => {
    goFromWidget({ kind: "notice", id: "n1" });
    expect(openNotification).toHaveBeenCalledWith(entry);
  });

  it("goes to an agent of the open project", () => {
    goFromWidget({ kind: "agent", nodeId: "storm" });
    expect(goToAgent).toHaveBeenCalledWith({ id: "storm", kind: "terminal", name: "Storm", workspaceId: "w1" });
  });

  it("stays where it is for what is gone", () => {
    goFromWidget({ kind: "notice", id: "cleared" });
    goFromWidget({ kind: "agent", nodeId: "closed" });
    expect(openNotification).not.toHaveBeenCalled();
    expect(reachAgent).not.toHaveBeenCalled();
  });
});

describe("the main window's side of the widget", () => {
  it("lists an agent waiting in a project left for another, and a click reaches it", () => {
    // As at boot: the tab is read, and so kept, before its project is left.
    connectNotifications();
    workspacesStore.setState({ projectId: "p2", activeId: "w2", workspaces: [{ ...workspace("w2", "Main"), projectId: "p2" }] } as never);
    projectsStore.setState({ activeId: "p2", projects: [project("p1", "Alpha"), project("p2", "example-project")] });
    terminalStatusStore.setState({ statuses: { storm: { state: "running" } } } as never);
    agentActivityStore.setState({ activities: { storm: { activity: "waiting", since: 5 } } });
    vi.mocked(reachAgent).mockImplementationOnce(async () => undefined);
    uninstall = installWidgetSync();
    expect(vi.mocked(widgetSnapshot).mock.calls[0][0].waiting.map((row) => [row.nodeId, row.where])).toEqual([["storm", "Alpha › Main"]]);
    goFromWidget({ kind: "agent", nodeId: "storm" });
    expect(reachAgent).toHaveBeenCalledWith({ id: "storm", kind: "terminal", name: "Storm", workspaceId: "w1" });
    agentActivityStore.setState({ activities: {} });
  });

  it("hands over a first snapshot at once, then one per burst of changes, and none when nothing it shows changed", () => {
    vi.useFakeTimers();
    uninstall = installWidgetSync();
    expect(widgetSnapshot).toHaveBeenCalledTimes(1);
    expect(vi.mocked(widgetSnapshot).mock.calls[0][0].unread.map((row) => row.id)).toEqual(["n1"]);

    notificationsStore.getState().markRead("n1");
    agentActivityStore.setState({});
    vi.advanceTimersByTime(300);
    expect(widgetSnapshot).toHaveBeenCalledTimes(2);
    expect(vi.mocked(widgetSnapshot).mock.calls[1][0].unreadTotal).toBe(0);

    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes } });
    vi.advanceTimersByTime(300);
    expect(widgetSnapshot).toHaveBeenCalledTimes(2);
  });

  it("hears the widget's clicks, and only well-formed ones go anywhere", async () => {
    uninstall = installWidgetSync();
    const handler = vi.mocked(onWidgetGo).mock.calls[0][0];
    handler({ kind: "notice", id: "n1" });
    handler({ kind: "notice" });
    handler("storm");
    expect(openNotification).toHaveBeenCalledTimes(1);
    expect(goToAgent).not.toHaveBeenCalled();
  });

  it("is installed at boot with its setting, after the alerts that record what it shows", () => {
    const boot = readSource("app/boot.ts");
    expect(boot).toContain("await Promise.all([loadBootSettings(), listenToAgents()])");
    expect(readSource("app/bootSettings.ts")).toContain("loadCornerWidget(),");
    expect(boot.indexOf("installWidgetSync()")).toBeGreaterThan(boot.indexOf("installWaitingAlerts()"));
  });
});
