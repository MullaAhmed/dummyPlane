import { describe, expect, it } from "vitest";
import type { NotificationType } from "./capture";
import type { NotificationEntry } from "./store";
import { filterCounts, filterNotifications, NOTIFICATION_FILTERS, sectionsByProject, spansWorkspaces } from "./view";

const entry = (id: string, type: NotificationType, workspaceId: string | null, over: Partial<NotificationEntry> = {}): NotificationEntry => ({
  id,
  at: 0,
  type,
  kind: type === "question" ? "info" : "success",
  title: id,
  read: false,
  plane: { projectId: "p1", workspaceId, nodeId: null, projectName: "Alpha", workspaceName: null },
  ...over,
});

const entries = [entry("a", "question", "w1"), entry("b", "finished", "w2"), entry("c", "finished", "w1"), entry("d", "board", null), entry("e", "question", "w2")];
const ids = (list: readonly NotificationEntry[]) => list.map((e) => e.id);

describe("the filters", () => {
  it("are All, Questions, Finished, Boards and Changes: no Errors, and no This workspace (the list is by project)", () => {
    expect(NOTIFICATION_FILTERS).toEqual(["all", "question", "finished", "board", "changes"]);
  });

  it("All keeps the news, in order", () => {
    expect(ids(filterNotifications(entries, "all"))).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("Questions, Finished and Boards each keep their type, in any workspace", () => {
    expect(ids(filterNotifications(entries, "question"))).toEqual(["a", "e"]);
    expect(ids(filterNotifications(entries, "finished"))).toEqual(["b", "c"]);
    expect(ids(filterNotifications(entries, "board"))).toEqual(["d"]);
  });

  it("Changes alone keeps the changes agents made: All leaves them out, so a busy agent's log never buries a question", () => {
    const withChanges = [entry("f", "change", "w2"), ...entries, entry("g", "change", "w1")];
    expect(ids(filterNotifications(withChanges, "changes"))).toEqual(["f", "g"]);
    expect(ids(filterNotifications(withChanges, "all"))).toEqual(["a", "b", "c", "d", "e"]);
    expect(ids(filterNotifications(withChanges, "finished"))).toEqual(["b", "c"]);
    expect(filterCounts(withChanges)).toEqual({ all: 5, question: 2, finished: 2, board: 1, changes: 2 });
  });

  it("count what each keeps", () => {
    expect(filterCounts(entries)).toEqual({ all: 5, question: 2, finished: 2, board: 1, changes: 0 });
  });
});

describe("the sections", () => {
  const of = (id: string, projectId: string | null, workspaceId: string | null, read = false) =>
    entry(id, "finished", workspaceId, { read, plane: { projectId, workspaceId, nodeId: null, projectName: projectId, workspaceName: null } });
  // Newest first: Gamma's is the newest of all, the open project's (Beta) comes third.
  const mixed = [of("g1", "gamma", "wg"), of("a1", "alpha", "wa"), of("b1", "beta", "wb1"), of("n1", null, null), of("a2", "alpha", "wa", true), of("b2", "beta", "wb2")];

  it("put the open project first, then the others by their newest entry, and what is about no project last", () => {
    const sections = sectionsByProject(mixed, "beta");
    expect(sections.map((s) => s.projectId)).toEqual(["beta", "gamma", "alpha", null]);
    expect(sections.map((s) => ids(s.entries))).toEqual([["b1", "b2"], ["g1"], ["a1", "a2"], ["n1"]]);
  });

  it("keep the order of the newest entries when no project is open (the home screen)", () => {
    expect(sectionsByProject(mixed, null).map((s) => s.projectId)).toEqual(["gamma", "alpha", "beta", null]);
  });

  it("count each project's unread rows", () => {
    expect(sectionsByProject(mixed, "beta").map((s) => s.unread)).toEqual([2, 1, 1, 1]);
  });

  it("are none for an empty list", () => {
    expect(sectionsByProject([], "beta")).toEqual([]);
  });

  it("say when their rows are about more than one workspace: only then does a row name its own", () => {
    const [beta, gamma, alpha] = sectionsByProject(mixed, "beta");
    expect(spansWorkspaces(beta!)).toBe(true);
    expect(spansWorkspaces(gamma!)).toBe(false);
    expect(spansWorkspaces(alpha!)).toBe(false);
  });
});
