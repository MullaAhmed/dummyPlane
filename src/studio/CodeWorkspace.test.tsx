// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { openUrl } from "@tauri-apps/plugin-opener";
import { undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { insertFileNode } from "./insert";
import { projectsStore, type Project } from "@/store/projects";
import { CodeWorkspace } from "./CodeWorkspace";
import { editFile, showStudioView, studioStore } from "./studioStore";
import { tabTo } from "@/components/ui/tabTo";
import { canOpenGitWindow, gitWindowStore, openGitWindow } from "@/git/gitWindowStore";
import { splitStore } from "@/lib/split";

vi.mock("@/commands/registry", () => ({ commandContext: () => ({}) }));
vi.mock("./insert", () => ({ insertFileNode: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let calls: { cmd: string; args: Record<string, unknown> }[];
/** What the tree reads: three entries, unless a test wants more. */
let entries: { path: string; kind: "file" | "dir" }[];
/** Whether the tree answers that the project has more files than it lists. */
let treeIsCut: boolean;
/** What a file reads. */
let fileText: string;
/** What the disk answers to a comparison. */
let disk: string | null;
/** The project's repository, whose root is the folder above the project; null outside one. */
let repo: { branch: string; upstream: string | null; ahead: number; behind: number; pushTo: string | null; head: string; noPush: string | null; files: object[]; stamps: object; truncated: boolean } | null;
let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  calls = [];
  disk = "v1";
  treeIsCut = false;
  localStorage.clear();
  splitStore.setState({ sizes: {} });
  repo = null;
  entries = [
    { path: "docs", kind: "dir" },
    { path: "docs/guide.md", kind: "file" },
    { path: "main.ts", kind: "file" },
  ];
  fileText = "# Guide\n<script>alert(1)</script>\n";
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (cmd === "studio_tree" && !entries) throw new Error("os error 5");
    if (cmd === "studio_tree") return { entries, truncated: treeIsCut };
    if (cmd === "studio_read") return { text: fileText, version: "v1" };
    if (cmd === "studio_version") return disk;
    if (cmd === "git_status") return repo && { branch: repo.branch, changed: repo.files.length };
    if (cmd === "git_worktree") return repo && { root: "C:/code", branch: repo.branch, linked: false };
    if (cmd === "repo_state") return repo;
    if (cmd === "repo_history") return [];
    if (cmd === "review_file_diff") return "";
    if (cmd === "studio_write" || cmd === "library_save_file") return { status: "saved", version: "v2" };
    return undefined;
  });
  studioStore.setState({ project: null, tabsFor: null, tabs: [], active: null, parked: {}, pendingLine: null, quitting: false });
  const project: Project = {
    id: "p1",
    name: "proj",
    path: "C:/code/proj",
    position: 0,
    lastOpenedAt: 0,
    workspaceCount: 1,
    missing: false,
    liveAgents: 0,
  };
  projectsStore.setState({ projects: [project], activeId: "p1" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<CodeWorkspace />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const modal = () => document.querySelector<HTMLElement>("[data-code-workspace]")!;
const click = (el: Element | null) => act(async () => (el as HTMLElement).click());

it("says that nothing is picked as a page with nothing on it does, not as one small line", () => {
  expect(modal().querySelector("[data-empty-pane] p")?.textContent).toBe("No file open");
  // A way on besides the tree.
  expect(modal().querySelector("[data-empty-pane] button")?.textContent).toBe("Find a file");
});

it("says when the project has more files than the tree lists, so that a file past the cut is not taken for a missing one", async () => {
  await vi.waitFor(() => expect(modal().querySelector('[data-path="docs"]')).not.toBeNull());
  expect(modal().textContent).not.toContain("are listed");
  treeIsCut = true;
  await click(modal().querySelector('button[aria-label="Refresh the tree"]'));
  await vi.waitFor(() => expect(modal().textContent).toContain("Only the first 3 entries are listed: the filter searches these only"));
  // The tree itself is still there to browse.
  expect(modal().querySelector('[data-path="docs"]')).not.toBeNull();
});

it("browses the tree, edits a file, saves it with Ctrl+S and previews Markdown safely", async () => {
  await vi.waitFor(() => expect(modal().querySelector('[data-path="docs"]')).not.toBeNull());
  expect(modal().querySelector('[data-path="docs/guide.md"]')).toBeNull();
  await click(modal().querySelector('[data-path="docs"]'));
  await click(modal().querySelector('[data-path="docs/guide.md"]'));
  await vi.waitFor(() => expect(modal().querySelector('[data-editor="docs/guide.md"]')).not.toBeNull());
  expect(calls.find((c) => c.cmd === "studio_read")?.args).toMatchObject({ projectId: "p1", path: "docs/guide.md" });

  await act(async () => editFile("docs/guide.md", "# Guide\nedited\n"));
  expect(modal().querySelector('[data-tab="docs/guide.md"] [data-dirty]')).not.toBeNull();
  await act(async () => modal().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })));
  // As the user's own save, over the version the editor was filled from.
  await vi.waitFor(() => expect(calls.some((c) => c.cmd === "library_save_file")).toBe(true));
  expect(calls.find((c) => c.cmd === "library_save_file")?.args).toMatchObject({ projectId: "p1", path: "docs/guide.md", content: "# Guide\nedited\n", expected: "v1" });
  await vi.waitFor(() => expect(modal().querySelector("[data-dirty]")).toBeNull());

  await act(async () => editFile("docs/guide.md", "# Guide\n<script>alert(1)</script>\n"));
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Preview")!);
  const preview = modal().querySelector("[data-preview]")!;
  expect(preview.querySelector("h1")?.textContent).toBe("Guide");
  expect(preview.querySelector("script")).toBeNull();

  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Insert")!);
  expect(insertFileNode).toHaveBeenCalledWith("docs/guide.md");
});

it("asks before closing a tab with unsaved changes", async () => {
  await vi.waitFor(() => expect(modal().querySelector('[data-path="main.ts"]')).not.toBeNull());
  await click(modal().querySelector('[data-path="main.ts"]'));
  await vi.waitFor(() => expect(studioStore.getState().tabs[0]?.session.getState().version).toBe("v1"));
  await act(async () => editFile("main.ts", "changed"));
  await click(modal().querySelector('[aria-label="Close main.ts"]'));
  expect(modal().querySelector('[role="alert"]')).not.toBeNull();
  expect(studioStore.getState().tabs).toHaveLength(1);
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Don't save")!);
  expect(studioStore.getState().tabs).toHaveLength(0);
});

it("shows the project's files in a panel the bar folds, and closes the studio when it goes", async () => {
  expect(studioStore.getState().project).toBe("p1");
  await vi.waitFor(() => expect(modal().querySelector("[data-files]")).not.toBeNull());
  // One name, its state pressed or not (P2-15).
  const toggle = () => modal().querySelector('[data-code-head] [aria-label="File tree"]')!;
  expect(toggle().getAttribute("aria-pressed")).toBe("true");
  await click(toggle());
  expect(modal().querySelector("[data-files]")).toBeNull();
  expect(toggle().getAttribute("aria-pressed")).toBe("false");
  // Kept for the next time.
  await act(async () => root.render(<></>));
  await act(async () => root.render(<CodeWorkspace />));
  expect(modal().querySelector("[data-files]")).toBeNull();
  // Ctrl+B is the same toggle.
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, cancelable: true })));
  expect(modal().querySelector("[data-files]")).not.toBeNull();
  await act(async () => root.render(<></>));
  expect(studioStore.getState().project).toBeNull();
});

const opened = async () => {
  await vi.waitFor(() => expect(modal().querySelector('[data-path="main.ts"]')).not.toBeNull());
  await click(modal().querySelector('[data-path="main.ts"]'));
  await vi.waitFor(() => expect(studioStore.getState().tabs[0]?.session.getState().version).toBe("v1"));
};

it("names its controls, its documents and its rows in the shared hint, never a native title (P2-20)", async () => {
  await opened();
  await vi.waitFor(() => expect(modal().querySelector("[data-editor]")).not.toBeNull());
  await act(async () => editFile("main.ts", "changed"));
  expect(modal().querySelectorAll("button[title], [data-dirty][title]")).toHaveLength(0);
  // A document of the strip: a button, the one shown aria-current; its unsaved dot is read as words.
  const doc = modal().querySelector<HTMLElement>('[data-tab="main.ts"] button')!;
  expect(doc.getAttribute("role")).toBeNull();
  expect(doc.getAttribute("aria-current")).toBe("page");
  expect(doc.textContent).toContain("Unsaved changes");
  expect(modal().querySelector("[data-dirty]")!.getAttribute("aria-hidden")).toBe("true");
  // A pencil, not a dot: the round dot is an agent's mark.
  expect(modal().querySelector("[data-dirty]")!.tagName.toLowerCase()).toBe("svg");
  expect(modal().querySelector('[data-doc-strip] [role="tab"], [data-doc-strip] [role="tablist"]')).toBeNull();
});

it("answers a tab's discard bar like the window's dialog, in its words: Cancel, destructive, then the primary action", async () => {
  await opened();
  await act(async () => editFile("main.ts", "changed"));
  await click(modal().querySelector('[aria-label="Close main.ts"]'));
  expect(modal().querySelector('[role="alert"]')!.textContent).toContain("Save main.ts?");
  const bar = [...modal().querySelectorAll<HTMLElement>('[role="alert"] button')];
  expect(bar.map((b) => b.textContent)).toEqual(["Cancel", "Don't save", "Save"]);
  expect(bar[1].dataset.variant).toBe("destructive");
  // No dialog for a tab: the dialog is the window's (QuitPrompt).
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it("asks about the disk in the same bar, right under the tabs, one question at a time", async () => {
  await opened();
  await act(async () => editFile("main.ts", "mine"));
  disk = "agent";
  await act(async () => window.dispatchEvent(new Event("focus")));
  await vi.waitFor(() => expect(modal().querySelector('[role="alert"]')?.textContent).toContain("changed on disk"));
  const shown = () => [...modal().querySelectorAll<HTMLElement>("[data-decision-bar]")].filter((bar) => !bar.classList.contains("invisible"));
  const conflict = shown()[0];
  // In the flow, first under the strip: it stands while the file is edited, and a wrapped bar never covers the code.
  expect(conflict.className.split(/\s+/)).not.toContain("absolute");
  expect(conflict.previousElementSibling!.querySelector("[data-doc-strip]")).not.toBeNull();
  // The safe answer first and in the accent; the two that lose something name what and take the danger ink.
  const answers = [...conflict.querySelectorAll<HTMLElement>("button")];
  expect(answers.map((b) => b.textContent)).toEqual(["Compare", "Take the disk's version (loses mine)", "Keep mine (loses the disk's)"]);
  expect(answers.map((b) => b.dataset.variant)).toEqual(["default", "destructive", "destructive"]);
  // One primary in the view (audit 3 F-67): Save, which the question is about, is the outline while it stands, and the primary again once answered.
  const save = () => [...modal().querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === "Save" && !conflict.contains(b))!;
  expect(save().dataset.variant).toBe("outline");
  // Closing the tab asks over it, in its place: one bar shows, the newer question; Cancel brings the disk's back.
  await click(modal().querySelector('[aria-label="Close main.ts"]'));
  expect(shown()).toHaveLength(1);
  expect(shown()[0].textContent).toContain("Save main.ts?");
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Cancel")!);
  expect(shown()).toHaveLength(1);
  expect(shown()[0].textContent).toContain("changed on disk");
});

it("warns when a file with unsaved changes moved on the disk, and overwrites only on request", async () => {
  await opened();
  await act(async () => editFile("main.ts", "mine"));
  disk = "agent";
  await act(async () => window.dispatchEvent(new Event("focus")));
  await vi.waitFor(() => expect(modal().querySelector('[role="alert"]')?.textContent).toContain("changed on disk"));
  expect(calls.some((c) => c.cmd === "studio_write" || c.cmd === "library_save_file")).toBe(false);
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Keep mine (loses the disk's)")!);
  await vi.waitFor(() => expect(calls.find((c) => c.cmd === "studio_write")?.args).toMatchObject({ content: "mine", expected: "agent" }));
});

it("compares the buffer with the disk before anything is lost: what each side has, nothing written or reloaded", async () => {
  await opened();
  fileText = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n";
  await act(async () => editFile("main.ts", "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nmine\n"));
  disk = "agent";
  fileText = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nagent\n";
  await act(async () => window.dispatchEvent(new Event("focus")));
  await vi.waitFor(() => expect(modal().querySelector('[role="alert"]')?.textContent).toContain("changed on disk"));
  expect(modal().querySelector("[data-compare]")).toBeNull();
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Compare")!);
  await vi.waitFor(() => expect(modal().querySelector("[data-compare]")).not.toBeNull());
  const rows = [...modal().querySelectorAll<HTMLElement>("[data-compare] [data-diff-line]")];
  expect(rows.filter((r) => r.dataset.diffLine === "del").map((r) => r.textContent)).toEqual([expect.stringContaining("agent")]);
  expect(rows.filter((r) => r.dataset.diffLine === "add").map((r) => r.textContent)).toEqual([expect.stringContaining("mine")]);
  // Long unchanged runs fold into one row that counts them.
  expect(rows[0].textContent).toBe("6 unchanged lines");
  expect(calls.some((c) => c.cmd === "studio_write" || c.cmd === "library_save_file")).toBe(false);
  expect(studioStore.getState().tabs[0].session.getState().draft).toContain("mine");
  // The button turns into its own undo; the bar stays for the choice.
  const toggle = [...modal().querySelectorAll("button")].find((b) => b.textContent === "Hide the comparison")!;
  await click(toggle);
  expect(modal().querySelector("[data-compare]")).toBeNull();
  expect(modal().querySelector('[role="alert"]')?.textContent).toContain("changed on disk");
});

it("closes the tab of a file deleted from the disk when asked", async () => {
  await opened();
  await act(async () => editFile("main.ts", "mine"));
  disk = null;
  await act(async () => window.dispatchEvent(new Event("focus")));
  await vi.waitFor(() => expect(modal().querySelector('[role="alert"]')?.textContent).toContain("was deleted from the disk"));
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Close without keeping")!);
  expect(studioStore.getState().tabs).toHaveLength(0);
});

it("leaves Ctrl+S to a dialog over the workspace", async () => {
  await opened();
  await act(async () => editFile("main.ts", "mine"));
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })));
  dialog.remove();
  expect(calls.some((c) => c.cmd === "studio_write" || c.cmd === "library_save_file")).toBe(false);
});

it("lays the discard bar over the editor's top edge: the code under the pointer does not move down", async () => {
  await opened();
  await act(async () => editFile("main.ts", "changed"));
  await click(modal().querySelector('[aria-label="Close main.ts"]'));
  const bar = modal().querySelector<HTMLElement>('[role="alert"]')!;
  expect(bar.className.split(/\s+/)).toEqual(expect.arrayContaining(["absolute", "inset-x-0", "top-full", "z-10"]));
  expect(bar.parentElement!.className.split(/\s+/)).toContain("relative");
  // Under the tab strip, outside the editor's flow.
  expect(bar.previousElementSibling!.hasAttribute("data-doc-strip")).toBe(true);
});

const items = () => [...modal().querySelectorAll<HTMLElement>('[role="treeitem"]')];
const press = (target: Element, key: string) =>
  act(async () => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  });

it("walks the tree from the keyboard: one tab stop, the arrows, Home and End, each row placed (P2-15)", async () => {
  await vi.waitFor(() => expect(items()).toHaveLength(2));
  const tree = modal().querySelector('[role="tree"]')!;
  expect(tree.getAttribute("aria-label")).toBe("Files");
  expect(items().map((i) => i.tabIndex)).toEqual([0, -1]);
  expect(items().map((i) => `${i.getAttribute("aria-level")}:${i.getAttribute("aria-posinset")}/${i.getAttribute("aria-setsize")}`)).toEqual(["1:1/2", "1:2/2"]);

  items()[0].focus();
  // Right opens the folder, then goes in.
  await press(items()[0], "ArrowRight");
  expect(items().map((i) => i.dataset.path)).toEqual(["docs", "docs/guide.md", "main.ts"]);
  expect(items()[0].getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(items()[0]);
  await press(items()[0], "ArrowRight");
  expect(document.activeElement).toBe(items()[1]);
  expect(items()[1].getAttribute("aria-level")).toBe("2");
  expect(items().map((i) => i.tabIndex)).toEqual([-1, 0, -1]);
  // Left goes to the parent, then closes it.
  await press(items()[1], "ArrowLeft");
  expect(document.activeElement).toBe(items()[0]);
  await press(items()[0], "ArrowLeft");
  expect(items()).toHaveLength(2);
  expect(items()[0].getAttribute("aria-expanded")).toBe("false");
  const end = await press(items()[0], "End");
  expect(end.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(items()[1]);
  await press(items()[1], "ArrowDown");
  expect(document.activeElement).toBe(items()[1]);
  await press(items()[1], "Home");
  expect(document.activeElement).toBe(items()[0]);
  // Enter is the row's own click: a file opens.
  await click(items()[1]);
  await vi.waitFor(() => expect(studioStore.getState().active).toBe("main.ts"));
});

it("says when the tree stops at its 2000 rows (P2-52)", async () => {
  await act(async () => root.unmount());
  entries = Array.from({ length: 2001 }, (_, i) => ({ path: `f${String(i).padStart(4, "0")}.ts`, kind: "file" as const }));
  root = createRoot(host);
  await act(async () => root.render(<CodeWorkspace />));
  await vi.waitFor(() => expect(items()).toHaveLength(2000));
  expect(modal().querySelector("[data-files]")!.textContent).toContain("Only the first 2000 rows are shown: filter to narrow down");
});

it("keeps the editor and its undo history through a look at the preview (P2-49)", async () => {
  await vi.waitFor(() => expect(modal().querySelector('[data-path="docs"]')).not.toBeNull());
  await click(modal().querySelector('[data-path="docs"]'));
  await click(modal().querySelector('[data-path="docs/guide.md"]'));
  await vi.waitFor(() => expect(modal().querySelector('[data-editor="docs/guide.md"]')).not.toBeNull());
  const editor = modal().querySelector('[data-editor="docs/guide.md"]');
  const view = EditorView.findFromDOM(modal().querySelector<HTMLElement>(".cm-editor")!)!;
  await act(async () => view.dispatch({ changes: { from: view.state.doc.length, insert: "typed" } }));
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Preview")!);
  expect(modal().querySelector("[data-preview]")).not.toBeNull();
  // Hidden under the preview, not destroyed.
  expect(modal().querySelector('[data-editor="docs/guide.md"]')).toBe(editor);
  expect(editor!.parentElement!.className.split(/\s+/)).toContain("hidden");
  // One button, pressed or not.
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Preview")!);
  expect(modal().querySelector('[data-editor="docs/guide.md"]')).toBe(editor);
  expect(EditorView.findFromDOM(modal().querySelector<HTMLElement>(".cm-editor")!)).toBe(view);
  expect(undoDepth(view.state)).toBe(1);
});

it("opens the preview's links: the web through the system, a relative path in the studio (P2-51)", async () => {
  fileText = "[site](https://x.dev) [main](../main.ts#top) [here](#top)\n";
  await vi.waitFor(() => expect(modal().querySelector('[data-path="docs"]')).not.toBeNull());
  await click(modal().querySelector('[data-path="docs"]'));
  await click(modal().querySelector('[data-path="docs/guide.md"]'));
  await vi.waitFor(() => expect(studioStore.getState().tabs[0]?.session.getState().version).toBe("v1"));
  await click([...modal().querySelectorAll("button")].find((b) => b.textContent === "Preview")!);
  const link = (text: string) => [...modal().querySelectorAll<HTMLElement>("[data-preview] a")].find((a) => a.textContent === text);
  const web = new MouseEvent("click", { bubbles: true, cancelable: true });
  await act(async () => void link("site")!.dispatchEvent(web));
  expect(web.defaultPrevented).toBe(true);
  expect(openUrl).toHaveBeenCalledWith("https://x.dev");
  // A bare anchor goes nowhere here: it stays text.
  expect(link("here")).toBeUndefined();
  await click(link("main")!);
  await vi.waitFor(() => expect(studioStore.getState().active).toBe("main.ts"));
});

it("shows a row's path in the app's hint when its long name is cut, and spares a short one the hint (P2-20, P2-59)", async () => {
  await act(async () => root.unmount());
  entries = [
    { path: "a-very-long-file-name-that-the-panel-cannot-hold.ts", kind: "file" },
    { path: "main.ts", kind: "file" },
    // Wide glyphs: 18 characters, but a full em each.
    { path: "設計書と仕様書の最新版ドラフト.md", kind: "file" },
  ];
  root = createRoot(host);
  await act(async () => root.render(<CodeWorkspace />));
  await vi.waitFor(() => expect(items()).toHaveLength(3));
  const long = items().find((i) => i.dataset.path?.startsWith("a-very"))!;
  const short = items().find((i) => i.dataset.path === "main.ts")!;
  const wide = items().find((i) => i.dataset.path?.endsWith(".md"))!;
  expect(short.getAttribute("data-slot")).toBeNull();
  expect(long.getAttribute("data-slot")).toBe("tooltip-trigger");
  expect(wide.getAttribute("data-slot")).toBe("tooltip-trigger");
  const name = long.querySelector(".truncate")!;
  Object.defineProperty(name, "scrollWidth", { configurable: true, value: 400 });
  Object.defineProperty(name, "clientWidth", { configurable: true, value: 180 });
  await act(async () => tabTo(long));
  expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain("a-very-long-file-name-that-the-panel-cannot-hold.ts");
});

const button = (label: string) => [...modal().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label)!;
const again = async () => {
  await act(async () => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(<CodeWorkspace />));
};
const changedFiles = (...paths: string[]) => ({
  branch: "main",
  upstream: "origin/main",
  ahead: 1,
  behind: 0,
  pushTo: "origin/main",
  head: "abc",
  noPush: null,
  files: paths.map((path) => ({ path, oldPath: null, status: "modified", added: 1, removed: 0 })),
  stamps: {},
  truncated: false,
});

it("shows the changes and the history as its own tabs, read when they show, the editor kept under them", async () => {
  repo = changedFiles("proj/main.ts", "other/readme.md");
  await again();
  await opened();
  await vi.waitFor(() => expect(modal().querySelector("[data-code-branch]")?.textContent).toBe("main"));
  const tabs = () => [...modal().querySelectorAll<HTMLElement>('[data-code-head] [role="tab"]')];
  expect(tabs().map((x) => x.textContent)).toEqual(["Files", "Changes (2)", "History"]);
  expect(calls.some((c) => c.cmd === "repo_state")).toBe(false);
  const editor = modal().querySelector("[data-editor]");
  await click(tabs()[1]);
  await vi.waitFor(() => expect(modal().querySelectorAll("[data-git-file]")).toHaveLength(2));
  expect(modal().querySelector("[data-editor]")).toBe(editor);
  expect(modal().querySelector("[data-git-push]")).not.toBeNull();
  await click(tabs()[2]);
  await vi.waitFor(() => expect(modal().textContent).toContain("No commit yet"));
});

it("opens a changed file of the project in the editor, never one outside it", async () => {
  repo = changedFiles("proj/main.ts", "other/readme.md");
  await again();
  await vi.waitFor(() => expect(canOpenGitWindow(false)).toBe(true));
  // Ctrl+Shift+B: the changes come up here, not in a window over the page, and take the keyboard.
  await act(async () => openGitWindow());
  expect(gitWindowStore.getState().path).toBeNull();
  await vi.waitFor(() => expect(document.activeElement?.closest("[data-git-file]")?.getAttribute("data-git-file")).toBe("proj/main.ts"));
  await vi.waitFor(() => expect(button("Open file").disabled).toBe(false));
  await click(modal().querySelectorAll("[data-git-row]")[1]);
  expect(button("Open file").disabled).toBe(true);
  await click(modal().querySelectorAll("[data-git-row]")[0]);
  await click(button("Open file"));
  await vi.waitFor(() => expect(studioStore.getState()).toMatchObject({ view: "files", active: "main.ts" }));
});

it("has nothing for Ctrl+Shift+B outside a repository", () => {
  expect(canOpenGitWindow(false)).toBe(false);
});

it("keeps the column's width under one name, for the tree and the changed files", async () => {
  repo = changedFiles("proj/main.ts");
  await again();
  const edge = () => modal().querySelector<HTMLElement>('[data-split="code-side"]')!;
  expect(edge().parentElement!.style.width).toBe("256px");
  await act(async () => splitStore.setState({ sizes: { "code-side": 320 } }));
  expect(edge().parentElement!.style.width).toBe("320px");
  await act(async () => showStudioView("changes"));
  await vi.waitFor(() => expect(modal().querySelectorAll('[data-split="code-side"]')).toHaveLength(2));
  for (const one of modal().querySelectorAll<HTMLElement>('[data-split="code-side"]')) expect(one.parentElement!.style.width).toBe("320px");
});

it("says once that the files could not be read, with a way to try again", async () => {
  entries = undefined as never;
  await again();
  await vi.waitFor(() => expect(modal().querySelectorAll("[data-problem]")).toHaveLength(1));
  entries = [{ path: "main.ts", kind: "file" }];
  await click(button("Try again"));
  await vi.waitFor(() => expect(items()).toHaveLength(1));
});
