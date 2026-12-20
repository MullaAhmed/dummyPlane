import { describe, expect, it } from "vitest";
import type { WaitingAgent } from "@/agents/waitingAgents";
import type { Project, Workspace } from "@/ipc/db";
import type { NotificationEntry } from "@/notifications/store";
import { buildWidgetSnapshot, MAX_UNREAD, MAX_WAITING, readTarget, type SnapshotInput } from "./snapshot";

const project = (id: string, name: string): Project => ({ id, name, path: `C:/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const workspace = (id: string, name: string): Workspace => ({ id, projectId: "p1", name, position: 0, pantheon: null, kind: "canvas", folder: null });
const sources = { workspaces: [workspace("w1", "Main"), workspace("w2", "Second")], projectId: "p1", projects: [project("p1", "Alpha")] };

const agent = (id: string, over: Partial<WaitingAgent> = {}): SnapshotInput["waiting"][number] => {
  const workspaceId = over.workspaceId ?? "w1";
  return { id, kind: "terminal", name: id, workspaceId, since: 1_000, plane: { projectId: "p1", workspaceId, nodeId: id, projectName: null, workspaceName: null }, ...over };
};
function entry(id: string, over: Partial<NotificationEntry> = {}): NotificationEntry {
  return {
    id,
    at: 2_000,
    type: "finished",
    kind: "success",
    title: `${id} · Done`,
    read: false,
    plane: { projectId: "p1", workspaceId: "w2", nodeId: null, projectName: "Alpha", workspaceName: "Second" },
    ...over,
  };
}
const build = (over: Partial<SnapshotInput>) => buildWidgetSnapshot({ waiting: [], entries: [], sources, palette: "calm", scheme: "light", ...over });

describe("the corner widget's snapshot", () => {
  it("names each waiting agent with the waiting notice's words, its own message under it, and where it is", () => {
    const snapshot = build({ waiting: [agent("Storm", { message: "Which branch?" }), agent("Fleet", { kind: "fleet", workspaceId: "w2", decision: "plan" })] });
    expect(snapshot.waiting).toEqual([
      // One shape for every row: the name and the state word, one line under it (what it asks), where.
      { nodeId: "Storm", title: "Storm · Waiting", detail: "Which branch?", where: "Alpha › Main", since: 1_000 },
      { nodeId: "Fleet", title: "Fleet · Waiting", detail: "Has a plan for your go-ahead", where: "Alpha › Second", since: 1_000 },
    ]);
    expect(snapshot.waitingTotal).toBe(2);
  });

  it("names the project of an agent that waits in one not on screen", () => {
    const projects = [project("p1", "Alpha"), project("p2", "example-project")];
    const plane = (workspaceName: string | null) => ({ projectId: "p2", workspaceId: "w9", nodeId: "Cyborg", projectName: "example-project", workspaceName });
    const where = (workspaceName: string | null) =>
      build({ sources: { ...sources, projects }, waiting: [agent("Cyborg", { workspaceId: "w9" })].map((a) => ({ ...a, plane: plane(workspaceName) })) }).waiting[0].where;
    expect(where("Main")).toBe("example-project › Main");
    // A tab never read has no name to keep: its project alone, never "Closed".
    expect(where(null)).toBe("example-project");
  });

  it("lists the unread notifications, newest first as kept, with their type's word and their plane", () => {
    const snapshot = build({ entries: [entry("Loki", { description: "Tests pass" }), entry("Old", { read: true })] });
    // A finish says its state in its title: no type's word beside the plane.
    expect(snapshot.unread).toEqual([{ id: "Loki", type: "finished", tone: "success", title: "Loki · Done", detail: "Tests pass", label: "", where: "Alpha › Second", at: 2_000 }]);
    expect(snapshot.unreadTotal).toBe(1);
  });

  it("does not show a question twice: one whose agent still waits is its waiting row", () => {
    const question = entry("q1", { type: "question", kind: "info", plane: { projectId: "p1", workspaceId: "w1", nodeId: "Storm", projectName: "Alpha", workspaceName: "Main" } });
    const other = entry("q2", { type: "question", kind: "info", plane: { projectId: "p1", workspaceId: "w1", nodeId: "Gone", projectName: "Alpha", workspaceName: "Main" } });
    const snapshot = build({ waiting: [agent("Storm")], entries: [question, other] });
    expect(snapshot.unread.map((row) => row.id)).toEqual(["q2"]);
  });

  it("shows a few of each and counts them all", () => {
    const snapshot = build({
      waiting: Array.from({ length: MAX_WAITING + 2 }, (_, i) => agent(`a${i}`)),
      entries: Array.from({ length: MAX_UNREAD + 3 }, (_, i) => entry(`n${i}`)),
    });
    expect(snapshot.waiting).toHaveLength(MAX_WAITING);
    expect(snapshot.waitingTotal).toBe(MAX_WAITING + 2);
    expect(snapshot.unread).toHaveLength(MAX_UNREAD);
    expect(snapshot.unreadTotal).toBe(MAX_UNREAD + 3);
  });

  it("carries the palette on screen, and nothing but display text and ids", () => {
    const snapshot = build({ waiting: [agent("Storm")], entries: [entry("Loki")], palette: "expressive", scheme: "dark" });
    expect(snapshot).toMatchObject({ palette: "expressive", scheme: "dark" });
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });
});

describe("a click's target, as the main window reads it", () => {
  it("keeps an agent's node or a notification's id", () => {
    expect(readTarget({ kind: "agent", nodeId: "Storm" })).toEqual({ kind: "agent", nodeId: "Storm" });
    expect(readTarget({ kind: "notice", id: "n1", extra: true })).toEqual({ kind: "notice", id: "n1" });
  });

  it("drops anything else", () => {
    for (const raw of [null, "agent", 3, {}, { kind: "agent" }, { kind: "agent", nodeId: 4 }, { kind: "notice", id: null }, { kind: "shell", id: "x" }]) {
      expect(readTarget(raw)).toBeNull();
    }
  });
});
