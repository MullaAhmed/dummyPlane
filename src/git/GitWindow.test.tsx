// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import type { LogEntry, NoPush, RepoState } from "@/ipc/repo";
import type { ChangedFile } from "@/ipc/review";
import { reviewStore } from "@/review/reviewStore";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { sourceFiles } from "@/theme/cssBlocks";
import { GitWindow } from "./GitWindow";
import { gitWindowStore } from "./gitWindowStore";
import { tabTo } from "@/components/ui/tabTo";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
// "Open a terminal here" loads the launch when clicked: it brings the canvas, which this test does not load.
const { launchAt } = vi.hoisted(() => ({ launchAt: vi.fn() }));
vi.mock("@/agents/quickActions", () => ({ launchAt }));
vi.mock("@/agents/launchAgent", () => ({ defaultLaunchOptions: () => ({ cwd: "C:/elsewhere", shell: "pwsh", title: "", command: "" }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = (path: string, status: ChangedFile["status"] = "modified", counts: [number, number] | null = [2, 1]): ChangedFile => ({
  path,
  oldPath: null,
  status,
  added: counts?.[0] ?? null,
  removed: counts?.[1] ?? null,
});

const base: RepoState = { branch: "main", upstream: "origin/main", ahead: 2, behind: 0, pushTo: "origin/main", head: "abc", noPush: null, files: [], stamps: { "src/a.ts": "s1", "b.txt": "s2" }, truncated: false };

let repo: RepoState;
let history: LogEntry[];
let calls: { cmd: string; args: Record<string, unknown> }[];
let fail: Record<string, string>;
/** Answers a command waits for, in turn, instead of the usual one: the test decides when each arrives. */
let held: Record<string, Promise<unknown>[]>;
let branches: string[];
let host: HTMLDivElement;
let root: Root;

const called = (cmd: string) => calls.filter((c) => c.cmd === cmd);

beforeEach(() => {
  repo = { ...base, files: [file("src/a.ts"), file("b.txt", "untracked", [4, 0])] };
  history = [{ hash: "abcdef0123", shortHash: "abcdef0", author: "Mathilde", date: 1_700_000_000, subject: "feat: the first one", parents: [], refs: [] }];
  calls = [];
  fail = {};
  held = {};
  branches = ["main", "side"];
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (held[cmd]?.length) return held[cmd].shift();
    if (fail[cmd]) throw fail[cmd];
    if (cmd === "repo_state") return repo;
    if (cmd === "repo_history") return history;
    if (cmd === "repo_branches") return branches;
    if (cmd === "review_file_diff") return "@@ -1,2 +1,2 @@\n ctx\n-old\n+new\n";
    if (cmd === "repo_commit") return "1234567";
  });
  projectsStore.setState({ projects: [{ id: "p", name: "api", path: "C:/code/api", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: "p" });
  reviewStore.setState({ nodeId: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
  document.body.replaceChildren();
  gitWindowStore.setState({ path: null });
  // The console.warn a problem logs to, silenced by the tests that show one.
  vi.restoreAllMocks();
});

const render = async () => {
  gitWindowStore.getState().open("C:/code/api");
  await act(async () => root.render(<GitWindow />));
};
const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const labelled = (label: string) => document.body.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
/** A Radix checkbox: a button that says its state in `aria-checked`, clicked like a box. */
const check = (label: string) => {
  const box = labelled(label);
  return { get checked() { return box.getAttribute("aria-checked") === "true"; }, click: () => box.click() };
};
/** The project's own canvas, active: a terminal opened from the window lands there. */
const canvas = { id: "w1", projectId: "p", name: "Main", position: 0, pantheon: null, kind: "canvas" as const, folder: null };

/** The problem the window shows: its title, its next step, git's line, each on its own line. */
const problem = () => {
  const lines = [...document.body.querySelectorAll("[data-problem] p")].map((p) => p.textContent);
  return { title: lines[0], next: lines[1], detail: lines[2] };
};
const typeMessage = (value: string) =>
  act(async () => {
    const area = labelled("Commit message") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("the changes", () => {
  it("lists the files with status and +/−, all checked", async () => {
    await render();
    const row = document.body.querySelector<HTMLElement>("[data-git-file='src/a.ts']")!;
    expect(row.textContent).toContain("M");
    expect(row.textContent).toContain("+2");
    expect(row.textContent).toContain("−1");
    expect(check("Include src/a.ts").checked).toBe(true);
    expect(check("Include b.txt").checked).toBe(true);
    expect(button("Commit (2)")).toBeTruthy();
    expect(document.body.textContent).toContain("Changes (2)");
  });

  it("marks a binary file without counts", async () => {
    repo.files = [file("logo.png", "modified", null)];
    await render();
    const row = document.body.querySelector("[data-git-file='logo.png']")!;
    expect(row.textContent).not.toContain("+");
  });

  it("shows the diff of the file clicked, read-only, with the review panel's rows", async () => {
    await render();
    expect(document.body.querySelector("[data-diff-line]")).not.toBeNull();
    await act(async () => button("b.txt")!.click());
    expect(called("review_file_diff").pop()!.args).toMatchObject({ path: "C:/code/api", file: repo.files[1], base: null });
    expect(document.body.querySelector("[data-diff-line='add']")!.textContent).toContain("new");
    expect(document.body.querySelector("[data-diff-line='add']")!.getAttribute("title")).toBeNull();
  });

  it("checks and unchecks all, and a new file arrives checked while unchecked ones stay so", async () => {
    await render();
    await act(async () => check("Include all").click());
    expect(check("Include src/a.ts").checked).toBe(false);
    expect(button("Commit (0)")!.disabled).toBe(true);
    await act(async () => check("Include all").click());
    expect(check("Include src/a.ts").checked).toBe(true);
    await act(async () => check("Include src/a.ts").click());
    repo = { ...repo, files: [...repo.files, file("new.ts", "untracked")] };
    await act(async () => labelled("Refresh").click());
    expect(check("Include src/a.ts").checked).toBe(false);
    expect(check("Include new.ts").checked).toBe(true);
  });

  it("says when the list was cut: what is not shown cannot be committed", async () => {
    repo = { ...repo, truncated: true };
    await render();
    expect(document.body.textContent).toContain("List cut: only the first 2 changes are shown");
  });

  it("keeps the message and the choices when a refresh fails, and says why", async () => {
    await render();
    await act(async () => check("Include b.txt").click());
    await typeMessage("fix: something");
    fail.repo_state = "index.lock";
    await act(async () => labelled("Refresh").click());
    expect(document.body.querySelector("[role='alert']")!.textContent).toContain("index.lock");
    expect((labelled("Commit message") as HTMLTextAreaElement).value).toBe("fix: something");
    expect(check("Include b.txt").checked).toBe(false);
  });

  it("never lets an older answer overwrite a newer one", async () => {
    const answers: ((state: RepoState) => void)[] = [];
    await render();
    mockIPC((cmd) => {
      if (cmd === "repo_state") return new Promise((resolve) => answers.push(resolve));
      if (cmd === "review_file_diff") return "";
    });
    await act(async () => labelled("Refresh").click());
    await act(async () => labelled("Refresh").click());
    await act(async () => answers[1]({ ...repo, files: [file("newer.ts")] }));
    await act(async () => answers[0]({ ...repo, files: [file("older.ts")] }));
    expect(document.body.querySelector("[data-git-file='newer.ts']")).not.toBeNull();
    expect(document.body.querySelector("[data-git-file='older.ts']")).toBeNull();
  });

  it("says when nothing changed", async () => {
    repo.files = [];
    await render();
    expect(document.body.textContent).toContain("Nothing to commit");
  });

  it("says why a folder cannot be read", async () => {
    fail.repo_state = "not a git repository";
    await render();
    expect(document.body.textContent).toContain("not a git repository");
  });

  it("says a folder outside git in its own words, with git's fatal line as the detail, never as the title", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fail.repo_state = "fatal: not a git repository (or any of the parent directories): .git";
    workspacesStore.setState({ projectId: "p", workspaces: [canvas], activeId: "w1", status: "ready" });
    await render();
    expect(problem()).toEqual({
      title: "This folder is not a git repository",
      next: "Run git init in a terminal here, then refresh",
      detail: "fatal: not a git repository (or any of the parent directories): .git",
    });
    expect(button("Open a terminal here")).toBeDefined();
  });

  it("offers no terminal where none can land: the code workspace has no canvas", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fail.repo_state = "fatal: not a git repository (or any of the parent directories): .git";
    workspacesStore.setState({ projectId: "p", workspaces: [{ ...canvas, kind: "code" as never }], activeId: "w1", status: "ready" });
    await render();
    expect(problem().title).toBe("This folder is not a git repository");
    expect(button("Open a terminal here")).toBeUndefined();
  });

  it("says another git holds the repository, and to wait", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await render();
    fail.repo_state = "fatal: Unable to create 'C:/code/api/.git/index.lock': File exists.\n\nAnother git process seems to be running in this repository";
    await act(async () => labelled("Refresh").click());
    expect(problem()).toEqual({
      title: "Another git command is using this repository",
      next: "Wait for it to finish, then try again",
      detail: "fatal: Unable to create 'C:/code/api/.git/index.lock': File exists.",
    });
  });
});

describe("the commit", () => {
  it("needs a message and a file", async () => {
    await render();
    expect(button("Commit (2)")!.disabled).toBe(true);
    await typeMessage("   ");
    expect(button("Commit (2)")!.disabled).toBe(true);
    await typeMessage("fix: something");
    expect(button("Commit (2)")!.disabled).toBe(false);
  });

  it("says what Commit lacks while it is greyed: the files, then the message", async () => {
    await render();
    const why = async () => {
      await act(async () => button("Commit (2)")!.parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
      const said = document.querySelector('[role="tooltip"]')?.textContent ?? "";
      await act(async () => button("Commit (2)")!.parentElement!.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true, pointerType: "mouse" })));
      return said;
    };
    expect(await why()).toBe("Write a message first");
    await typeMessage("fix: something");
    expect(button("Commit (2)")!.disabled).toBe(false);
  });

  it("commits the checked files only, then empties the message and reads again", async () => {
    await render();
    await act(async () => check("Include b.txt").click());
    await typeMessage("fix: something");
    calls = [];
    await act(async () => button("Commit (1)")!.click());
    expect(called("repo_commit")[0].args).toEqual({ path: "C:/code/api", files: [repo.files[0]], message: "fix: something" });
    expect((labelled("Commit message") as HTMLTextAreaElement).value).toBe("");
    expect(called("repo_state").length).toBe(1);
    expect(toast.success).toHaveBeenCalledWith("Commit 1234567 created");
  });

  it("keeps the message and the choices through a look at the history", async () => {
    await render();
    await act(async () => check("Include b.txt").click());
    await typeMessage("fix: something");
    await act(async () => button("History")!.click());
    await act(async () => button("Changes")!.click());
    expect((labelled("Commit message") as HTMLTextAreaElement).value).toBe("fix: something");
    expect(check("Include b.txt").checked).toBe(false);
  });

  it("hands the keyboard to Push after a commit when there is something to push, so Tab does not fall to the page", async () => {
    await render();
    await typeMessage("fix: something");
    // The commit gives the branch one more commit to push, and takes its files from the list.
    repo = { ...repo, ahead: 3, files: [] };
    await act(async () => button("Commit (2)")!.click());
    await vi.waitFor(() => expect(document.activeElement).toBe(button("Push 3")));
  });

  it("hands it to the message when nothing is to be pushed, and to the tab when nothing is left to commit", async () => {
    repo = { ...repo, ahead: 0, upstream: "origin/main", pushTo: "origin/main" };
    await render();
    await typeMessage("fix: something");
    // Only one of two files was committed: the list stays, Push stays greyed.
    repo = { ...repo, files: [repo.files[1]] };
    await act(async () => button("Commit (2)")!.click());
    await vi.waitFor(() => expect(document.activeElement).toBe(labelled("Commit message")));
  });

  it("falls back to the active tab when the commit left no change at all and Push is greyed", async () => {
    repo = { ...repo, ahead: 0, upstream: "origin/main", pushTo: "origin/main" };
    await render();
    await typeMessage("fix: something");
    repo = { ...repo, files: [] };
    await act(async () => button("Commit (2)")!.click());
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("tab"));
  });

  it("never pushes after a commit", async () => {
    await render();
    await typeMessage("fix: something");
    await act(async () => button("Commit (2)")!.click());
    expect(called("repo_push")).toEqual([]);
  });

  it("shows git's refusal and keeps the message", async () => {
    fail.repo_commit = "pre-commit: no way";
    await render();
    await typeMessage("fix: something");
    await act(async () => button("Commit (2)")!.click());
    expect(document.body.querySelector("[role='alert']")!.textContent).toContain("pre-commit: no way");
    expect((labelled("Commit message") as HTMLTextAreaElement).value).toBe("fix: something");
    expect(problem()).toEqual({ title: "Could not commit", next: "Your message and choices are kept: fix what git says, then commit again", detail: "pre-commit: no way" });
  });

  it("says git does not know who commits, and where to tell it, keeping the window and the message", async () => {
    workspacesStore.setState({ projectId: "p", workspaces: [canvas], activeId: "w1", status: "ready" });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fail.repo_commit = "Author identity unknown\n\n*** Please tell me who you are.\n\nRun\n\n  git config --global user.email \"you@example.com\"\n\nfatal: unable to auto-detect email address (got 'me@PC.(none)')";
    await render();
    await typeMessage("fix: something");
    await act(async () => button("Commit (2)")!.click());
    expect(problem()).toEqual({
      title: "Git does not know who you are",
      next: "Set user.name and user.email with git config in a terminal",
      detail: "fatal: unable to auto-detect email address (got 'me@PC.(none)')",
    });
    // A terminal would close the window, and the message with it: the next step names the terminal instead.
    expect(button("Open a terminal here")).toBeUndefined();
    expect((labelled("Commit message") as HTMLTextAreaElement).value).toBe("fix: something");
  });
});

describe("discarding", () => {
  const ask = (path: string) => act(async () => labelled(`Discard ${path}`).click());

  it("touches nothing before the dialog's button", async () => {
    await render();
    await ask("src/a.ts");
    expect(called("repo_discard")).toEqual([]);
    const dialog = document.body.querySelector("[role='dialog']")!;
    expect(dialog.textContent).toContain("src/a.ts");
    expect(dialog.textContent).toContain("cannot be undone");
  });

  it("does nothing when cancelled", async () => {
    await render();
    await ask("src/a.ts");
    await act(async () => button("Cancel")!.click());
    expect(called("repo_discard")).toEqual([]);
    expect(document.body.querySelector("[role='dialog']")).toBeNull();
  });

  it("discards the confirmed file exactly as it was listed, then reads again", async () => {
    await render();
    await ask("src/a.ts");
    calls = [];
    await act(async () => button("Discard this file")!.click());
    expect(called("repo_discard")[0].args).toEqual({ path: "C:/code/api", file: repo.files[0], stamp: "s1" });
    expect(called("repo_state").length).toBe(1);
  });

  it("drops the question when the file leaves the list, so it cannot come back", async () => {
    await render();
    await ask("src/a.ts");
    const kept = repo.files;
    repo = { ...repo, files: [] };
    await act(async () => labelled("Refresh").click());
    repo = { ...repo, files: kept };
    await act(async () => labelled("Refresh").click());
    expect(document.body.querySelector("[role='dialog']")).toBeNull();
    expect(called("repo_discard")).toEqual([]);
  });

  it("says an untracked file will be deleted", async () => {
    await render();
    await ask("b.txt");
    expect(document.body.querySelector("[role='dialog']")!.textContent).toContain("will be deleted");
  });

  it("shows the refusal when the file changed meanwhile, and reads again", async () => {
    fail.repo_discard = "src/a.ts changed since confirmation: nothing was touched.";
    await render();
    await ask("src/a.ts");
    calls = [];
    await act(async () => button("Discard this file")!.click());
    expect(document.body.querySelector("[role='alert']")!.textContent).toContain("nothing was touched");
    expect(called("repo_state").length).toBe(1);
  });
});

describe("the history", () => {
  it("shows hash, author and date", async () => {
    await render();
    await act(async () => button("History")!.click());
    const row = document.body.querySelector<HTMLElement>("[data-git-commit='abcdef0123']")!;
    expect(row.textContent).toContain("abcdef0");
    expect(row.textContent).toContain("feat: the first one");
    expect(row.textContent).toContain("Mathilde");
    expect(row.textContent).toMatch(/2023/);
  });

  it("says when there is no commit", async () => {
    history = [];
    await render();
    await act(async () => button("History")!.click());
    expect(document.body.textContent).toContain("No commit yet");
  });

  const commit = (hash: string, subject: string, parents: string[], refs: LogEntry["refs"] = []): LogEntry => ({
    hash,
    shortHash: hash.slice(0, 7),
    author: "Mathilde",
    date: 1_700_000_000,
    subject,
    parents,
    refs,
  });
  const row = (hash: string) => document.body.querySelector<HTMLElement>(`[data-git-commit='${hash}']`)!;

  it("draws a graph beside every commit, the merges apart, and names the branches and tags", async () => {
    history = [
      commit("merge000", "Merge branch 'side'", ["main0000", "side0000"], [
        { kind: "branch", name: "main", current: true },
        { kind: "remote", name: "origin/main", current: false },
      ]),
      commit("side0000", "feat: on the side", ["root0000"], [{ kind: "branch", name: "side", current: false }]),
      commit("main0000", "fix: on main", ["root0000"]),
      commit("root0000", "first", [], [{ kind: "tag", name: "v1", current: false }]),
    ];
    await render();
    await act(async () => button("History")!.click());
    for (const entry of history) expect(row(entry.hash).querySelector("svg[aria-hidden]"), entry.hash).not.toBeNull();
    // Every row's graph is as wide as the widest, so the subjects line up.
    expect(new Set(history.map((entry) => row(entry.hash).querySelector("svg")!.getAttribute("width"))).size).toBe(1);
    expect(row("merge000").hasAttribute("data-git-merge")).toBe(true);
    expect(row("side0000").hasAttribute("data-git-merge")).toBe(false);
    expect(row("merge000").textContent).toContain("main");
    expect(row("merge000").textContent).toContain("origin/main");
    expect(row("merge000").querySelector("[title='Branch main · HEAD']")).not.toBeNull();
    expect(row("root0000").querySelector("[title='Tag v1']")).not.toBeNull();
    expect(document.body.textContent).not.toContain("Only the latest");
  });

  it("counts the names past the first two, so the subject keeps its room", async () => {
    history = [
      commit("abcdef0123", "feat: the first one", [], [
        { kind: "branch", name: "main", current: true },
        { kind: "branch", name: "next", current: false },
        { kind: "tag", name: "v2", current: false },
      ]),
    ];
    await render();
    await act(async () => button("History")!.click());
    expect(row("abcdef0123").textContent).toContain("+1");
    expect(row("abcdef0123").textContent).not.toContain("v2");
  });

  it("says when older commits are left out", async () => {
    history = [commit("abcdef0123", "feat: the latest", ["0123456789"]), commit("0123456789", "feat: the one before", ["notloaded"])];
    await render();
    await act(async () => button("History")!.click());
    expect(document.body.textContent).toContain("Only the latest 2 commits are shown");
  });

  it("dates today's commits by their time", async () => {
    history = [{ ...commit("abcdef0123", "feat: just now", []), date: Math.floor(Date.now() / 1000) }];
    await render();
    await act(async () => button("History")!.click());
    expect(row("abcdef0123").querySelector("time")!.textContent).toMatch(/^\d\d:\d\d$/);
  });
});

describe("pushing", () => {
  it("only ever pushes on the button's click", async () => {
    await render();
    await act(async () => labelled("Refresh").click());
    await act(async () => button("History")!.click());
    expect(called("repo_push")).toEqual([]);
    calls = [];
    await act(async () => button("Push 2 → origin/main")!.click());
    expect(called("repo_push")).toEqual([{ cmd: "repo_push", args: { path: "C:/code/api", branch: "main", target: "origin/main", head: "abc" } }]);
    expect(called("repo_state").length).toBe(1);
    expect(toast.success).toHaveBeenCalledWith("Pushed to origin/main");
  });

  it("offers a branch without upstream", async () => {
    repo = { ...repo, upstream: null, ahead: 0 };
    await render();
    expect(button("Push → origin/main")!.disabled).toBe(false);
  });

  /** A disabled button takes no focus: its wrapper tells why, in the app's hint, never a native title. */
  const whyHint = async () => {
    expect(button("Push")!.hasAttribute("title"), "a hint, not a native title").toBe(false);
    await act(async () => tabTo(button("Push")!.parentElement!));
    return document.querySelector('[role="tooltip"]')?.textContent ?? null;
  };

  it("is greyed when up to date", async () => {
    repo = { ...repo, ahead: 0 };
    await render();
    expect(button("Push")!.disabled).toBe(true);
    expect(await whyHint()).toBe("Already up to date");
  });

  it.each<[NoPush, string]>([
    ["noRemote", "This repository has no remote"],
    ["manyRemotes", "Several remotes and no origin: push from a terminal"],
    ["detached", "Detached HEAD: no branch to push"],
    ["noCommit", "No commit to push"],
    ["mirror", "This remote is a mirror: push from a terminal"],
  ])("says why it cannot push: %s", async (noPush, why) => {
    repo = { ...repo, upstream: null, ahead: 0, pushTo: null, noPush };
    await render();
    expect(button("Push")!.disabled).toBe(true);
    expect(await whyHint()).toBe(why);
  });

  it("shows a refused push", async () => {
    fail.repo_push = "rejected: fetch first";
    await render();
    await act(async () => button("Push 2 → origin/main")!.click());
    expect(document.body.querySelector("[role='alert']")!.textContent).toContain("rejected: fetch first");
  });

  it("says in its own words that the remote has commits this branch lacks, and offers a terminal for the pull it does not have", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    launchAt.mockClear();
    const said = [
      "To github.com:acme/api.git",
      " ! [rejected]        main -> main (fetch first)",
      "error: failed to push some refs to 'github.com:acme/api.git'",
      "hint: Updates were rejected because the remote contains work that you do not",
      "hint: have locally. Integrate the remote changes (e.g.",
      "hint: 'git pull ...') before pushing again.",
    ].join("\n");
    fail.repo_push = said;
    workspacesStore.setState({ projectId: "p", workspaces: [canvas], activeId: "w1", status: "ready" });
    await render();
    await act(async () => button("Push 2 → origin/main")!.click());
    expect(problem()).toEqual({
      title: "Push refused: origin/main has commits this branch does not have",
      next: "Pull them in, then push again",
      detail: "! [rejected]        main -> main (fetch first)",
    });
    // The fix is the main way on: Pull and push again in the accent, the terminal beside it outlined, and Push steps back.
    const alert = document.body.querySelector("[role='alert']")!;
    expect([...alert.querySelectorAll("button")].map((b) => [b.textContent, b.dataset.variant])).toEqual([
      ["Pull and push again", "default"],
      ["Open a terminal here", "outline"],
    ]);
    expect(button("Push 2 → origin/main")!.dataset.variant).toBe("outline");
    // Git's hint names a command the window does not have: it is not shown, the log keeps it.
    expect(document.body.textContent).not.toContain("git pull");
    expect(warn).toHaveBeenCalledWith("Push refused: origin/main has commits this branch does not have:", expect.objectContaining({ message: said }));
    await act(async () => button("Open a terminal here")!.click());
    // The window gives way to the terminal, which starts in the project's folder.
    expect(gitWindowStore.getState().path).toBeNull();
    await vi.waitFor(() => expect(launchAt).toHaveBeenCalledWith("shell", undefined, { cwd: "C:/code/api", shell: "pwsh", title: "", command: "" }));
  });

  it("pulls and pushes again from the refusal, in a terminal in plain sight on the project's folder, the window giving way to it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    launchAt.mockClear();
    fail.repo_push = "To github.com:acme/api.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs";
    workspacesStore.setState({ projectId: "p", workspaces: [canvas], activeId: "w1", status: "ready" });
    await render();
    await act(async () => button("Push 2 → origin/main")!.click());
    await act(async () => button("Pull and push again")!.click());
    expect(gitWindowStore.getState().path).toBeNull();
    // A one-shot command the person watches: the pull stops at a conflict, and the push waits for it ($? is PowerShell's).
    await vi.waitFor(() =>
      expect(launchAt).toHaveBeenCalledWith("custom", undefined, {
        cwd: "C:/code/api",
        shell: "powershell",
        title: "Pull and push",
        command: "git pull --rebase; if ($?) { git push }",
        oneShot: true,
      }),
    );
  });

  it("says any other refusal of a push plainly, with git's line under it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fail.repo_push = "To github.com:acme/api.git\n ! [remote rejected] main -> main (protected branch hook declined)\nerror: failed to push some refs";
    await render();
    await act(async () => button("Push 2 → origin/main")!.click());
    expect(problem()).toEqual({
      title: "Could not push to origin/main",
      next: "Push from a terminal here to see what git asks for",
      detail: "! [remote rejected] main -> main (protected branch hook declined)",
    });
    // No pull would help: the terminal is the one way on, and Push keeps the accent.
    expect([...document.body.querySelectorAll("[role='alert'] button")].map((b) => b.textContent)).not.toContain("Pull and push again");
    expect(button("Push 2 → origin/main")!.dataset.variant).toBe("default");
  });

  it("has two callers in the whole application: the window's button, and a browser's (src/follower/changes.ts)", () => {
    const callers = Object.entries(sourceFiles()).filter(([, text]) => /repoPush|repo_push/.test(text));
    expect(callers.map(([path]) => path.replace(/\\/g, "/").replace(/^.*src\//, "")).sort()).toEqual(["follower/changes.ts", "git/GitWindow.tsx", "ipc/repo.ts"]);
  });
});

describe("the branch", () => {
  // Radix opens its menus on the pointer's press, not on a click.
  const openBranches = async () => act(async () => labelled("Switch branch").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 })));
  const item = (name: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === name);

  it("lists the local branches and switches to the one picked, then reads again", async () => {
    await render();
    await openBranches();
    expect(called("repo_branches")).toEqual([{ cmd: "repo_branches", args: { path: "C:/code/api" } }]);
    expect(item("main")!.getAttribute("data-disabled")).not.toBeNull();
    calls = [];
    await act(async () => item("side")!.click());
    expect(called("repo_switch")).toEqual([{ cmd: "repo_switch", args: { path: "C:/code/api", branch: "side" } }]);
    expect(called("repo_state").length).toBe(1);
    expect(toast.success).toHaveBeenCalledWith("Switched to side");
  });

  it("names the whole branch in the app's hint, which the keyboard reaches, never a native title", async () => {
    await render();
    const trigger = labelled("Switch branch");
    expect(trigger.hasAttribute("title")).toBe(false);
    await act(async () => tabTo(trigger));
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("main");
  });

  it("shows git's refusal, keeps the window open and the branch as it was", async () => {
    fail.repo_switch = "error: Your local changes to the following files would be overwritten by checkout";
    await render();
    await openBranches();
    calls = [];
    await act(async () => item("side")!.click());
    expect(document.body.querySelector("[role='alert']")!.textContent).toContain("would be overwritten by checkout");
    expect(problem().title).toBe("Could not switch to side: your uncommitted changes would be overwritten");
    expect(problem().next).toBe("Commit or discard them first, then switch");
    expect(toast.success).not.toHaveBeenCalledWith("Switched to side");
    expect(gitWindowStore.getState().path).toBe("C:/code/api");
    // Git moved nothing, and the window still reads the repo again to show what is there.
    expect(called("repo_switch").length).toBe(1);
    expect(called("repo_state").length).toBe(1);
  });

  it("offers only the existing local branches, never a new one", async () => {
    await render();
    await openBranches();
    expect(document.body.querySelectorAll('[role="menuitem"]').length).toBe(2);
    expect(document.body.textContent).not.toMatch(/new branch|create branch/i);
    expect(document.body.textContent).not.toContain("No other local branch");
  });

  it("says there is no other local branch when the current one is the only one", async () => {
    branches = ["main"];
    await render();
    await openBranches();
    const items = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual(["main"]);
    expect(items[0].getAttribute("data-disabled")).not.toBeNull();
    expect(document.body.textContent).toContain("No other local branch");
  });

  it("keeps the newest list when the menu is opened again while an older read is pending", async () => {
    let late!: (names: string[]) => void;
    held.repo_branches = [new Promise<string[]>((resolve) => (late = resolve))];
    await render();
    await openBranches();
    expect(document.body.textContent).toContain("Reading the branches");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(document.body.querySelector("[role='menu']")).toBeNull();
    await openBranches();
    expect(item("side")).toBeTruthy();
    await act(async () => late(["main", "stale"]));
    expect(item("stale")).toBeUndefined();
    expect(item("side")).toBeTruthy();
  });

  it("closes the menu and shows the failure when the branches cannot be read", async () => {
    fail.repo_branches = "fatal: not a git repository";
    await render();
    await openBranches();
    expect(document.body.querySelector("[role='menu']")).toBeNull();
    expect(document.body.querySelector("[role='alert']")!.textContent).toContain("not a git repository");
    expect(document.body.textContent).not.toContain("No other local branch");
  });

  it("does not open the menu again while a switch is under way, and switches once", async () => {
    let done!: () => void;
    held.repo_switch = [new Promise<void>((resolve) => (done = resolve))];
    await render();
    await openBranches();
    await act(async () => item("side")!.click());
    expect(labelled("Switch branch").getAttribute("aria-busy")).toBe("true");
    await openBranches();
    expect(document.body.querySelector("[role='menu']")).toBeNull();
    expect(called("repo_branches").length).toBe(1);
    await act(async () => done());
    expect(labelled("Switch branch").getAttribute("aria-busy")).toBe("false");
    expect(called("repo_switch").length).toBe(1);
    await openBranches();
    expect(item("side")).toBeTruthy();
  });
});

describe("the window", () => {
  it("closes on its button and when the review panel opens", async () => {
    await render();
    await act(async () => labelled("Close").click());
    expect(gitWindowStore.getState().path).toBeNull();
    await render();
    await act(async () => reviewStore.getState().open("batman"));
    expect(gitWindowStore.getState().path).toBeNull();
  });

  it("closes the review panel when it opens", async () => {
    reviewStore.getState().open("batman");
    gitWindowStore.getState().open("C:/code/api");
    expect(reviewStore.getState().nodeId).toBeNull();
  });

  it("closes when another project opens", async () => {
    await render();
    await act(async () => projectsStore.setState({ activeId: null }));
    expect(gitWindowStore.getState().path).toBeNull();
  });

  it("labels the window in English", async () => {
    await render();
    expect(document.body.textContent).toContain("Changes (2)");
    expect(button("Commit (2)")).toBeTruthy();
    expect(button("Push 2 → origin/main")).toBeTruthy();
    await act(async () => labelled("Discard src/a.ts").click());
    expect(document.body.querySelector("[role='dialog']")!.textContent).toContain("cannot be undone");
    // One way out: the footer's Cancel, no corner ✕ beside it.
    expect(document.body.querySelector("[data-slot='dialog-close']")).toBeNull();
    expect(button("Cancel")!.getAttribute("data-variant")).toBe("ghost");
    expect(button("Discard this file")!.getAttribute("data-variant")).toBe("destructive");
    await act(async () => button("Cancel")!.click());
    await act(async () => button("History")!.click());
    expect(document.body.querySelector("[data-git-commit]")).not.toBeNull();
  });
});

describe("the list of changes from the keyboard (P2-16)", () => {
  const rows = () => [...document.body.querySelectorAll<HTMLButtonElement>("button[data-git-row]")];
  const press = (target: Element, key: string) =>
    act(async () => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    });

  it("is one tab stop, moved by the arrows, Home and End; the box and the discard stay for the pointer", async () => {
    repo.files = [file("src/a.ts"), file("b.txt", "untracked", [4, 0]), file("c.md")];
    await render();
    expect(rows().map((row) => row.tabIndex)).toEqual([0, -1, -1]);
    expect(labelled("Include src/a.ts").tabIndex).toBe(-1);
    expect(labelled("Discard src/a.ts").tabIndex).toBe(-1);
    expect(document.getElementById(rows()[0].getAttribute("aria-describedby")!)!.textContent).toContain("Space includes");

    rows()[0].focus();
    const down = await press(rows()[0], "ArrowDown");
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows().map((row) => row.tabIndex)).toEqual([-1, 0, -1]);
    await press(rows()[1], "End");
    expect(document.activeElement).toBe(rows()[2]);
    await press(rows()[2], "ArrowDown");
    expect(document.activeElement).toBe(rows()[2]);
    await press(rows()[2], "Home");
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("includes with Space, shows the diff with Enter, asks to discard with Delete", async () => {
    await render();
    rows()[1].focus();
    const space = await press(rows()[1], " ");
    // Space is not the button's click: the diff shown does not change.
    expect(space.defaultPrevented).toBe(true);
    expect(check("Include b.txt").checked).toBe(false);
    expect(rows()[1].textContent).toContain("left out of the commit");
    expect(rows()[1].getAttribute("aria-current")).toBe("false");
    await act(async () => rows()[1].click());
    expect(rows()[1].getAttribute("aria-current")).toBe("true");
    await press(rows()[1], "Delete");
    expect(document.body.querySelector("[role='dialog']")!.textContent).toContain("b.txt");
    expect(called("repo_discard")).toEqual([]);
  });

  it("gives the keyboard to the next file after a discard, and to the tab when none is left", async () => {
    repo.files = [file("src/a.ts"), file("b.txt", "untracked", [4, 0])];
    await render();
    rows()[0].focus();
    await press(rows()[0], "Delete");
    repo = { ...repo, files: [file("b.txt", "untracked", [4, 0])] };
    await act(async () => button("Discard this file")!.click());
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(document.activeElement).toBe(rows()[0]);
    expect(rows()[0].tabIndex).toBe(0);

    await press(rows()[0], "Delete");
    repo = { ...repo, files: [] };
    await act(async () => button("Discard this file")!.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("Nothing to commit"));
    expect(document.activeElement?.getAttribute("role")).toBe("tab");
  });
});

describe("the rows' paths (P2-40, P2-20)", () => {
  it("cut a path from its start without moving its leading dot, and name the status in words, not in a native title", async () => {
    repo.files = [file(".github/workflows/ci.yml"), { ...file("src/new.ts"), status: "renamed", oldPath: "src/old.ts" }];
    await render();
    const row = document.body.querySelector<HTMLElement>("[data-git-file='.github/workflows/ci.yml']")!;
    expect(row.querySelector("[data-path-tail]")!.innerHTML).toBe("<bdi>.github/workflows/ci.yml</bdi>");
    expect(row.querySelector("[title]")).toBeNull();
    const renamed = document.body.querySelector<HTMLElement>("[data-git-file='src/new.ts'] button[data-git-row]")!;
    expect(renamed.textContent).toContain("renamed from src/old.ts");
  });
});

describe("the folder it follows", () => {
  const own = (id: string, folder: string | null) => ({ id, projectId: "p", name: id, position: 0, pantheon: null, kind: "canvas" as const, folder });

  it("is the active workspace's: it stays open on that folder, and closes when a workspace of another one comes up", async () => {
    workspacesStore.setState({ projectId: "p", workspaces: [own("w1", "D:/work/lib"), own("w2", null)], activeId: "w1", status: "ready" });
    gitWindowStore.getState().open("D:/work/lib");
    await act(async () => root.render(<GitWindow />));
    expect(gitWindowStore.getState().path).toBe("D:/work/lib");
    expect(calls.some((c) => c.cmd === "repo_state" && c.args.path === "D:/work/lib")).toBe(true);
    await act(async () => workspacesStore.setState({ activeId: "w2" }));
    expect(gitWindowStore.getState().path).toBeNull();
  });

  it("closes when the workspace's folder changes under it", async () => {
    workspacesStore.setState({ projectId: "p", workspaces: [own("w1", null)], activeId: "w1", status: "ready" });
    await render();
    expect(gitWindowStore.getState().path).toBe("C:/code/api");
    await act(async () => workspacesStore.setState({ workspaces: [own("w1", "D:/work/lib")] }));
    expect(gitWindowStore.getState().path).toBeNull();
  });
});

describe("the keyboard, from its opener and back (the focus contract)", () => {
  // The project's folder is the one shown, whatever workspace an earlier test left active.
  beforeEach(() => workspacesStore.setState({ workspaces: [], activeId: null }));
  const firstRow = () => document.body.querySelector<HTMLElement>("button[data-git-row]")!;
  const chip = () => {
    const element = document.createElement("button");
    element.setAttribute("data-git-chip", "");
    document.body.append(element);
    return element;
  };
  const escape = () => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

  it("takes the keyboard on its first changed file once read, and Escape gives it back to the chip that opened it", async () => {
    const opener = chip();
    opener.focus();
    await render();
    expect(document.activeElement).toBe(firstRow());
    await escape();
    expect(gitWindowStore.getState().path).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("gives Close's keyboard back to what had it before the palette that opened it: a terminal's input", async () => {
    const terminal = document.createElement("textarea");
    document.body.append(terminal);
    terminal.focus();
    // The palette opens on the terminal, takes the keyboard, then closes before its command runs.
    const { closePalette, openPalette } = await import("@/commands/paletteState");
    openPalette("functions", { project: true, workspaceId: "w", terminalCount: 1, terminalId: null });
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    closePalette();
    await render();
    expect(document.activeElement).toBe(firstRow());
    await act(async () => labelled("Close").click());
    expect(document.activeElement).toBe(terminal);
  });

  it("gives it to the branch chip when what opened it is gone", async () => {
    const fallback = chip();
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    await render();
    opener.remove();
    await escape();
    expect(document.activeElement).toBe(fallback);
  });

  it("opens on its tab when there is nothing to list, so Escape still closes it from the keyboard", async () => {
    repo = { ...base, files: [] };
    chip().focus();
    await render();
    expect(document.activeElement?.getAttribute("role")).toBe("tab");
  });

  it("leaves the keyboard where the user put it while the window was being read", async () => {
    let answer!: (state: RepoState) => void;
    held.repo_state = [new Promise((resolve) => (answer = resolve))];
    chip().focus();
    await render();
    const elsewhere = document.createElement("input");
    document.body.append(elsewhere);
    elsewhere.focus();
    await act(async () => answer(repo));
    expect(document.activeElement).toBe(elsewhere);
  });

  it("gives Escape on the discard dialog back to the row it was asked from", async () => {
    await render();
    firstRow().focus();
    await act(async () => firstRow().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })));
    expect(document.body.querySelector("[role='dialog']")).not.toBeNull();
    await escape();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.body.querySelector("[role='dialog']")).toBeNull();
    expect(document.activeElement).toBe(firstRow());
    expect(gitWindowStore.getState().path).not.toBeNull();
  });
});
