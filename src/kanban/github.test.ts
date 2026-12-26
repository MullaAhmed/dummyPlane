// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { rememberWorkspaceProjects } from "@/store/workspaceProjects";
import { createIssueForCard, linkBoard, moveCardWithGithub, parseProject, syncBoard } from "./github";
import { errorToasts } from "@/lib/errorToast.testkit";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

type Handler = (args: Record<string, unknown>) => unknown;
let calls: [string, Record<string, unknown>][] = [];

/** A list a handler gives bare is the whole of it: nothing was cut. */
function listed(cmd: string, answer: unknown) {
  if (!Array.isArray(answer)) return answer;
  if (cmd === "github_list_issues") return { issues: answer, cut: false };
  if (cmd === "github_list_project_items") return { items: answer, totalCount: answer.length };
  return answer;
}

/** IPC with GitHub commands answered by `handlers`; saves succeed. */
function mockGithub(handlers: Record<string, Handler>) {
  calls = [];
  mockIPC((cmd, args) => {
    const payload = (args ?? {}) as Record<string, unknown>;
    if (cmd.startsWith("github_")) calls.push([cmd, payload]);
    const answer = handlers[cmd]?.(payload);
    return answer instanceof Promise ? answer.then((value) => listed(cmd, value)) : listed(cmd, answer);
  });
}

const issue = (number: number, state: "open" | "closed", title = `Issue ${number}`) => ({
  number,
  title,
  body: "",
  state,
  url: `https://github.com/o/r/issues/${number}`,
  closedAt: null,
  labels: [],
});

const item = (id: string, number: number, status: string | null) => ({
  id,
  title: `Issue ${number}`,
  status,
  content: { kind: "issue", repo: "o/r", number, url: `https://github.com/o/r/issues/${number}`, body: "" },
});

function board(): KanbanPayload {
  const record = nodesStore.getState().nodes.b;
  if (record?.kind !== "kanban") throw new Error("not a kanban");
  return record.payload;
}

const linked = (number: number, state: "open" | "closed") => ({ repo: "o/r", number, url: `https://github.com/o/r/issues/${number}`, state });

beforeEach(async () => {
  toast.success.mockClear();
  toast.error.mockClear();
  toast.warning.mockClear();
  mockGithub({});
  rememberWorkspaceProjects([["w1", "p"]]);
  projectsStore.setState({ projects: [{ id: "p", name: "r", path: "C:/r", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: "p" });
  await nodesStore.getState().create("b", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [
        { id: "todo", title: "To do", cardIds: ["k1", "k2"] },
        { id: "doing", title: "In progress", cardIds: [] },
        { id: "done", title: "Done", cardIds: [] },
      ],
      cards: {
        k1: { id: "k1", title: "Issue 1", notes: "", priority: "none", github: linked(1, "open") },
        k2: { id: "k2", title: "Local", notes: "keep", priority: "high" },
      },
      github: { repo: "o/r", project: { owner: "o", number: 2 } },
    },
  });
  // Linking again forgets what an earlier test learnt about the Project.
  linkBoard("b", { repo: "o/r", project: { owner: "o", number: 2 } });
});

afterEach(() => clearMocks());

describe("parseProject", () => {
  it("reads owner/number and Project URLs", () => {
    expect(parseProject("o/2")).toEqual({ owner: "o", number: 2 });
    expect(parseProject("https://github.com/orgs/acme/projects/7/views/1")).toEqual({ owner: "acme", number: 7 });
    expect(parseProject("https://github.com/users/me/projects/3")).toEqual({ owner: "me", number: 3 });
    expect(parseProject("acme")).toBeNull();
    expect(parseProject("o/0")).toBeNull();
  });
});

describe("linkBoard", () => {
  it("remembers the link and forgets it on unlink", () => {
    linkBoard("b", { repo: "x/y" });
    expect(board().github).toEqual({ repo: "x/y" });
    linkBoard("b", null);
    expect(board().github).toBeUndefined();
    expect(board().cards.k2.notes).toBe("keep");
  });
});

describe("syncBoard", () => {
  it("merges the issues and the Project's Status into the board", async () => {
    mockGithub({
      github_list_issues: () => [issue(1, "open"), issue(5, "closed", "Shipped")],
      github_list_project_items: () => [item("PVTI_1", 1, "In progress")],
      github_project_statuses: () => ["To do", "In progress", "Done"],
    });
    expect(await syncBoard("b")).toBe(true);
    expect(calls.map(([cmd]) => cmd).sort()).toEqual(["github_list_issues", "github_list_project_items", "github_project_statuses"]);
    expect(calls.find(([cmd]) => cmd === "github_list_issues")![1]).toMatchObject({ path: "C:/r", repo: "o/r" });
    const b = board();
    expect(b.columns.find((c) => c.id === "doing")!.cardIds).toEqual(["k1"]);
    const shipped = Object.values(b.cards).find((c) => c.title === "Shipped")!;
    expect(b.columns.find((c) => c.id === "done")!.cardIds).toEqual([shipped.id]);
    expect(b.github).toEqual({ repo: "o/r", project: { owner: "o", number: 2 } });
    expect(toast.success).toHaveBeenCalled();
  });

  it("says when GitHub had more issues or Project items than a sync reads", async () => {
    mockGithub({
      github_list_issues: () => ({ issues: [issue(1, "open")], cut: true }),
      github_list_project_items: () => ({ items: [item("PVTI_1", 1, "To do")], totalCount: 812 }),
      github_project_statuses: () => ["To do", "In progress", "Done"],
    });
    expect(await syncBoard("b")).toBe(true);
    expect(toast.warning.mock.calls).toEqual([
      ["Some issues were left out", { description: "A sync reads the newest 200 of o/r" }],
      ["Some Project items were left out", { description: "Only 1 of 812 is on the board" }],
    ]);
  });

  it("says nothing more when every issue and Project item was read", async () => {
    mockGithub({
      github_list_issues: () => [issue(1, "open")],
      github_list_project_items: () => [item("PVTI_1", 1, "To do")],
      github_project_statuses: () => ["To do", "In progress", "Done"],
    });
    expect(await syncBoard("b")).toBe(true);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("runs in the folder of the board's own project, while another one is on screen", async () => {
    projectsStore.setState((s) => ({ projects: [...s.projects, { ...s.projects[0], id: "shown", path: "C:/shown" }], activeId: "shown" }));
    mockGithub({ github_list_issues: () => [], github_list_project_items: () => [], github_project_statuses: () => [] });
    expect(await syncBoard("b")).toBe(true);
    expect(calls.map(([, args]) => (args as { path: string }).path)).toEqual(["C:/r", "C:/r", "C:/r"]);
  });

  it("says it needs an open project, where gh runs, rather than doing nothing", async () => {
    projectsStore.setState({ projects: [] });
    expect(await syncBoard("b")).toBe(false);
    expect(calls).toEqual([]);
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "No project is open", description: "Open one to use GitHub" }]);
  });

  it("tells a gh failure and leaves the board as it was", async () => {
    mockGithub({
      github_list_issues: () => {
        throw { kind: "github", message: "GitHub CLI (gh) not found: install it" };
      },
    });
    const before = board();
    expect(await syncBoard("b")).toBe(false);
    expect(board()).toBe(before);
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "Could not reach GitHub", description: expect.stringContaining("GitHub CLI (gh) not found") }]);
  });
});

describe("moveCardWithGithub", () => {
  it("closes the issue and moves its Project item when a linked card enters Done", async () => {
    mockGithub({
      github_list_project_items: () => [item("PVTI_1", 1, "To do")],
      github_project_statuses: () => ["To do", "In progress", "Done"],
    });
    await moveCardWithGithub("b", "k1", "done");
    expect(calls).toContainEqual(["github_move_project_item", { path: "C:/r", owner: "o", projectNumber: 2, itemId: "PVTI_1", status: "Done" }]);
    expect(calls).toContainEqual(["github_set_issue_state", { path: "C:/r", repo: "o/r", number: 1, state: "closed" }]);
    expect(board().columns.find((c) => c.id === "done")!.cardIds).toEqual(["k1"]);
    expect(board().cards.k1.github!.state).toBe("closed");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("moves the Project item of an issue added to the Project since the board last read it", async () => {
    let items = [item("PVTI_2", 2, "To do")];
    mockGithub({
      github_list_issues: () => [issue(1, "open")],
      github_list_project_items: () => items,
      github_project_statuses: () => ["To do", "In progress", "Done"],
    });
    expect(await syncBoard("b")).toBe(true);
    // Issue #1 joins the Project on GitHub (an auto-add workflow, a teammate) after the sync.
    items = [...items, item("PVTI_1", 1, "To do")];
    await moveCardWithGithub("b", "k1", "doing");
    expect(calls).toContainEqual(["github_move_project_item", { path: "C:/r", owner: "o", projectNumber: 2, itemId: "PVTI_1", status: "In progress" }]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reads the Project again for an issue that joined it, moved to a column named like a Status but for spaces or case", async () => {
    let items = [item("PVTI_2", 2, "To-Do")];
    mockGithub({
      github_list_issues: () => [issue(1, "open")],
      github_list_project_items: () => items,
      github_project_statuses: () => ["To-Do", "InProgress", "Done"],
    });
    expect(await syncBoard("b")).toBe(true);
    items = [...items, item("PVTI_1", 1, "To-Do")];
    await moveCardWithGithub("b", "k1", "doing");
    expect(calls).toContainEqual(["github_move_project_item", { path: "C:/r", owner: "o", projectNumber: 2, itemId: "PVTI_1", status: "InProgress" }]);
  });

  it("does not read the Project again for a card outside it moved to a column that is no Status", async () => {
    mockGithub({
      github_list_issues: () => [issue(1, "open")],
      github_list_project_items: () => [item("PVTI_2", 2, "Todo")],
      github_project_statuses: () => ["Todo", "Done"],
    });
    expect(await syncBoard("b")).toBe(true);
    calls = [];
    await moveCardWithGithub("b", "k1", "doing");
    expect(calls).toEqual([]);
  });

  it("moves a pull request's Project item into Done, and never runs gh issue close on its number", async () => {
    mockGithub({
      github_list_project_items: () => [
        { id: "PVTI_4", title: "Fix", status: "To do", content: { kind: "pullRequest", repo: "o/r", number: 4, url: "https://github.com/o/r/pull/4", body: "" } },
      ],
      github_project_statuses: () => ["To do", "In progress", "Done"],
    });
    const before = board();
    nodesStore.getState().update("b", {
      columns: before.columns.map((c) => (c.id === "todo" ? { ...c, cardIds: [...c.cardIds, "k4"] } : c)),
      cards: { ...before.cards, k4: { id: "k4", title: "Fix", notes: "", priority: "none", github: { repo: "o/r", number: 4, url: "https://github.com/o/r/pull/4", state: "open" } } },
    });
    await moveCardWithGithub("b", "k4", "done");
    expect(calls.map(([cmd]) => cmd)).not.toContain("github_set_issue_state");
    expect(calls).toContainEqual(["github_move_project_item", { path: "C:/r", owner: "o", projectNumber: 2, itemId: "PVTI_4", status: "Done" }]);
    expect(board().columns.find((c) => c.id === "done")!.cardIds).toEqual(["k4"]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the card moved and says why when GitHub refuses", async () => {
    mockGithub({
      github_list_project_items: () => [],
      github_project_statuses: () => ["To do", "Done"],
      github_set_issue_state: () => {
        throw { kind: "github", message: "GitHub CLI not authenticated: run `gh auth login` in a terminal." };
      },
    });
    await moveCardWithGithub("b", "k1", "done");
    expect(board().columns.find((c) => c.id === "done")!.cardIds).toEqual(["k1"]);
    expect(board().cards.k1.github!.state).toBe("open");
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "Could not reach GitHub", description: expect.stringContaining("gh auth login") }]);
  });

  it("still closes the issue when the Project cannot be read (missing scope)", async () => {
    mockGithub({
      github_list_project_items: () => {
        throw { kind: "github", message: "Access to GitHub Projects denied: run `gh auth refresh -s project`." };
      },
      github_project_statuses: () => [],
    });
    await moveCardWithGithub("b", "k1", "done");
    expect(calls.map(([cmd]) => cmd)).toContain("github_set_issue_state");
    expect(board().cards.k1.github!.state).toBe("closed");
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "Could not reach GitHub", description: expect.stringContaining("gh auth refresh -s project") }]);
  });

  it("follows on GitHub from a mission's folder, the user being on the home screen", async () => {
    mockGithub({ github_list_project_items: () => [], github_project_statuses: () => [] });
    projectsStore.setState({ projects: [] });
    await moveCardWithGithub("b", "k1", "done", undefined, "C:/mission");
    expect(calls).toContainEqual(["github_set_issue_state", { path: "C:/mission", repo: "o/r", number: 1, state: "closed" }]);
  });

  it("lands a linked card at once where the last of two quick moves put it, and GitHub follows them in order", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    let reads = 0;
    const statuses: string[] = [];
    mockGithub({
      // The first read of the Project answers last.
      github_list_project_items: async () => {
        if (reads++ === 0) await slow;
        return [item("PVTI_1", 1, "To do")];
      },
      github_project_statuses: () => ["To do", "In progress", "Done"],
      github_move_project_item: (args) => void statuses.push(String(args.status)),
    });
    const first = moveCardWithGithub("b", "k1", "doing");
    const second = moveCardWithGithub("b", "k1", "done");
    expect(board().columns.find((c) => c.id === "done")!.cardIds).toEqual(["k1"]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await Promise.all([first, second]);
    expect(board().columns.find((c) => c.id === "done")!.cardIds).toEqual(["k1"]);
    expect(statuses).toEqual(["In progress", "Done"]);
    expect(board().cards.k1.github!.state).toBe("closed");
  });

  it("reopens the issue of a card taken out of Done while GitHub was still closing it", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const states: string[] = [];
    mockGithub({
      github_list_project_items: () => [],
      github_project_statuses: () => ["To do", "In progress", "Done"],
      github_set_issue_state: async (args) => {
        if (args.state === "closed") await slow;
        states.push(String(args.state));
      },
    });
    const first = moveCardWithGithub("b", "k1", "done");
    await vi.waitFor(() => expect(board().columns.find((c) => c.id === "done")!.cardIds).toEqual(["k1"]));
    const second = moveCardWithGithub("b", "k1", "doing");
    await vi.waitFor(() => expect(board().columns.find((c) => c.id === "doing")!.cardIds).toEqual(["k1"]));
    release();
    await Promise.all([first, second]);
    expect(states).toEqual(["closed", "open"]);
    expect(board().cards.k1.github!.state).toBe("open");
  });

  it("reorders a linked card within its column without asking GitHub, which has nothing to follow", async () => {
    mockGithub({
      github_list_project_items: () => {
        throw { kind: "github", message: "gh failed: error connecting to api.github.com" };
      },
      github_project_statuses: () => [],
    });
    await moveCardWithGithub("b", "k1", "todo", 1);
    expect(calls).toEqual([]);
    expect(board().columns.find((c) => c.id === "todo")!.cardIds).toEqual(["k2", "k1"]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says no project is open when a linked card's issue cannot follow, the card moving all the same", async () => {
    projectsStore.setState({ projects: [] });
    await moveCardWithGithub("b", "k1", "done");
    expect(calls).toEqual([]);
    expect(board().columns.find((c) => c.id === "done")!.cardIds).toEqual(["k1"]);
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "No project is open", description: "Open one to use GitHub" }]);
    // Within its column, or unlinked, nothing has to follow: nothing is said.
    toast.error.mockClear();
    await moveCardWithGithub("b", "k1", "done", 0);
    await moveCardWithGithub("b", "k2", "doing");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("moves a card without a link locally only", async () => {
    await moveCardWithGithub("b", "k2", "doing", 0);
    expect(calls).toEqual([]);
    expect(board().columns.find((c) => c.id === "doing")!.cardIds).toEqual(["k2"]);
  });
});

describe("createIssueForCard", () => {
  it("creates the issue from the card and links it", async () => {
    mockGithub({ github_create_issue: () => ({ number: 42, url: "https://github.com/o/r/issues/42" }) });
    expect(await createIssueForCard("b", "k2")).toBe(true);
    expect(calls).toEqual([["github_create_issue", { path: "C:/r", repo: "o/r", title: "Local", body: "keep" }]]);
    expect(board().cards.k2.github).toEqual({ repo: "o/r", number: 42, url: "https://github.com/o/r/issues/42", state: "open" });
  });

  it("says it needs an open project, where gh runs, rather than doing nothing", async () => {
    projectsStore.setState({ projects: [] });
    expect(await createIssueForCard("b", "k2")).toBe(false);
    expect(calls).toEqual([]);
    expect(board().cards.k2.github).toBeUndefined();
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "No project is open", description: "Open one to use GitHub" }]);
  });

  it("makes one issue of a card asked for twice at once, and another try after one that failed", async () => {
    let fails = true;
    mockGithub({
      github_create_issue: () => {
        if (fails) throw new Error("offline");
        return { number: 42, url: "u" };
      },
    });
    expect(await Promise.all([createIssueForCard("b", "k2"), createIssueForCard("b", "k2")])).toEqual([false, false]);
    expect(calls).toHaveLength(1);
    fails = false;
    expect(await Promise.all([createIssueForCard("b", "k2"), createIssueForCard("b", "k2")])).toEqual([true, true]);
    expect(calls).toHaveLength(2);
    expect(await createIssueForCard("b", "k2")).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("does nothing for a card already linked", async () => {
    expect(await createIssueForCard("b", "k1")).toBe(false);
    expect(calls).toEqual([]);
  });
});
