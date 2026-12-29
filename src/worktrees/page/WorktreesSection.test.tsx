// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/ipc/db";
import { projectsStore } from "@/store/projects";
import type { Offer, Offers, Reason, Removal } from "../ipc";
import type { CleanupPlan, Space } from "../ipc";
import { cleanupRulesStore, DEFAULT_RULES } from "../cleanup/rules";
import { cleanupAvailableStore } from "../cleanup/runner";
import { emptySettings, worktreeSettingsStore } from "../projectSettings";
import { diskSize } from "./messages";
import { removalStore } from "./removal";
import { CHATS_UNREAD, reasonWords } from "./view";
import WorktreesSection from "./WorktreesSection";
import { freshStore } from "../fresh/freshStore";

const app = vi.hoisted(() => ({ offers: vi.fn(), names: vi.fn(), remove: vi.fn(), rebuildable: vi.fn(), file: vi.fn(), setup: vi.fn(), branches: vi.fn(), success: vi.fn(), plans: vi.fn(), space: vi.fn(), sweep: vi.fn(), back: vi.fn(), info: vi.fn(), rules: vi.fn(), change: vi.fn(), reveal: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: app.reveal }));
vi.mock("../ipc", () => ({
  worktreeOffers: app.offers,
  worktreeNames: app.names,
  worktreeRemove: app.remove,
  worktreeRebuildable: app.rebuildable,
  worktreeProjectFile: app.file,
  worktreeSetupCommands: app.setup,
  worktreeBranches: app.branches,
  worktreePlans: app.plans,
  worktreeSpace: app.space,
  worktreeSweep: app.sweep,
  worktreeBringBack: app.back,
  worktreesCleanupRules: app.rules,
  worktreesCleanupChange: app.change,
}));
vi.mock("sonner", () => ({ toast: { success: app.success, info: app.info } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GB = 1024 ** 3;
const offer = (name: string, reasons: Reason[] = [], more: Partial<Offer> = {}): Offer => ({
  name,
  path: `C:/api.worktrees/${name}`,
  branch: `feat/${name}`,
  head: "abc",
  committed: true,
  rebuildable: ["node_modules/"],
  rebuildableCount: 1,
  ignored: [],
  ignoredCount: 0,
  ignoredCut: false,
  keptCommits: 0,
  reasons,
  ...more,
});
const KEPT = offer("kept", [{ kind: "inUse", by: ["Quill"] }, { kind: "unsaved", files: ["a.ts"], count: 7 }, { kind: "notInMain", commits: 2 }]);
const ENV = { path: ".env", bytes: 412, atLeast: false, copy: false };
const list = (...worktrees: Offer[]): Offers => ({ main: "main", keptFolder: "C:\\api.worktrees\\.kept", worktrees });

const SPACE: Space = {
  worktrees: [],
  elsewhere: [],
  total: { bytes: 0, build: 0, keptBuild: 0, atLeast: false },
  free: 100 * GB,
  capacity: 400 * GB,
  lowDrive: 20 * GB,
  gone: [],
  firstSeen: 0,
  lastRun: null,
  lastWords: null,
};
const plan = (name: string, more: Partial<CleanupPlan> = {}): CleanupPlan => ({
  name,
  path: `C:/api.worktrees/${name}`,
  branch: `feat/${name}`,
  lastUsed: Math.floor(Date.now() / 1000) - 4 * 86_400,
  worktreeAt: null,
  buildAt: null,
  noBuild: false,
  holds: [],
  mergedInto: null,
  reasons: [],
  ...more,
});

let root: Root;
const query = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const rows = () => [...document.querySelectorAll("[data-worktree]")].map((each) => each.getAttribute("data-worktree"));
const row = (name: string) => query(`[data-worktree="${name}"]`)!;
const click = (target: HTMLElement) => act(async () => target.click());
const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button")].find((each) => each.textContent === text)!;
const pick = (name: string) => click(query(`[aria-label="Pick ${name}"]`)!);
async function open(offers: Offers | Error) {
  if (offers instanceof Error) app.offers.mockRejectedValue(offers);
  else app.offers.mockResolvedValue(offers);
  await act(async () => root.render(<WorktreesSection />));
}

beforeEach(() => {
  vi.clearAllMocks();
  app.file.mockResolvedValue({ setup: [] });
  app.setup.mockResolvedValue([]);
  app.branches.mockResolvedValue([{ name: "main", isDefault: true }, { name: "develop", isDefault: false }]);
  app.rebuildable.mockResolvedValue({ entries: [{ path: "node_modules/", bytes: 2 * GB, atLeast: false }], count: 1, bytes: 2 * GB, atLeast: false });
  app.names.mockResolvedValue([]);
  app.plans.mockResolvedValue([]);
  app.space.mockResolvedValue(SPACE);
  app.sweep.mockResolvedValue({ ran: "cleaned", why: null, firstLook: false, plans: [], gone: [], freed: 0, stopped: [] });
  localStorage.clear();
  cleanupRulesStore.setState({ rules: DEFAULT_RULES, unread: null });
  cleanupAvailableStore.setState({ available: true });
  worktreeSettingsStore.setState({ stored: emptySettings });
  removalStore.setState({ state: null, shown: false });
  projectsStore.setState({ view: "project", activeId: "p", projects: [{ id: "p", path: "C:/api", name: "api" } as Project] });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("the worktrees' list", () => {
  it("gives a kept worktree's folder a way there: its path copied, or the folder opened", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await open(list(KEPT));
    await click(query('[aria-label="What is in kept"]')!);
    await click(button("Copy the path"));
    expect(writeText).toHaveBeenCalledWith("C:/api.worktrees/kept");
    await click(button("Open folder"));
    expect(app.reveal).toHaveBeenCalledWith("C:/api.worktrees/kept");
  });

  it("opens the window of a new chat in a worktree from its header, on both tabs", async () => {
    await open(list());
    await click(query("[data-new-worktree]")!);
    expect(freshStore.getState().shown).toBe(true);
    freshStore.setState({ state: null, shown: false });
  });

  it("has those that may go first, and no way to a removal for a kept one, which says every reason", async () => {
    await open(list(KEPT, offer("merged"), offer("unused", [], { committed: false })));
    expect(rows()).toEqual(["merged", "unused", "kept"]);
    expect(row("kept").querySelector("[role=checkbox]")).toBeNull();
    expect(row("kept").textContent).toContain("Used by Quill · 7 files not committed · 2 commits that main does not have");
    expect(row("merged").textContent).toContain("main has all of it");
    // A branch nothing was committed on looks merged to git: it is not called so.
    expect(row("unused").textContent).toContain("Nothing was committed on it");
    expect(row("unused").textContent).not.toContain("main has");
  });

  it("picks nothing by itself, and offers no removal before something is picked", async () => {
    await open(list(offer("merged")));
    expect([...document.querySelectorAll("[data-worktree] [role=checkbox]")].map((each) => each.getAttribute("aria-checked"))).toEqual(["false"]);
    expect(query("[data-picked-worktrees]")).toBeNull();
  });

  it("says once that the chats are not read, not on each row", async () => {
    const unread: Reason = { kind: "unreadable", what: CHATS_UNREAD };
    await open(list(offer("merged", [unread]), { ...KEPT, reasons: [...KEPT.reasons, unread] }));
    expect(query("[data-worktrees-notice]")!.textContent).toContain("Open a chat to start the engine");
    expect(row("merged").textContent).toContain("Not checked yet");
    expect(document.body.textContent!.split(CHATS_UNREAD)).toHaveLength(1);
    expect(query("[data-worktree] [role=checkbox]")).toBeNull();
  });

  it("measures one worktree after the other, those that may go first", async () => {
    const answers: (() => void)[] = [];
    app.rebuildable.mockImplementation(() => new Promise((done) => answers.push(() => done({ entries: [], count: 1, bytes: 3 * GB, atLeast: true }))));
    await open(list(KEPT, offer("merged")));
    expect(app.rebuildable.mock.calls).toEqual([["C:/api", "C:/api.worktrees/merged"]]);
    await act(async () => answers[0]());
    expect(row("merged").textContent).toContain("frees at least 3.0 GB");
    expect(app.rebuildable.mock.calls[1]).toEqual(["C:/api", "C:/api.worktrees/kept"]);
  });

  it("names the worktrees at once, with nothing to pick, while each is judged", async () => {
    let answer = (_: Offers) => {};
    app.offers.mockImplementation(() => new Promise<Offers>((done) => (answer = done)));
    app.names.mockResolvedValue([KEPT, offer("merged")].map(({ name, path, branch }) => ({ name, path, branch })));
    await act(async () => root.render(<WorktreesSection />));
    expect([...document.querySelectorAll("[data-judged]")].map((each) => each.textContent)).toEqual(["keptfeat/keptNot checked yet", "mergedfeat/mergedNot checked yet"]);
    expect(query("[role=checkbox]")).toBeNull();
    await act(async () => answer(list(KEPT, offer("merged"))));
    expect(query("[data-judged]")).toBeNull();
    expect(rows()).toEqual(["merged", "kept"]);
  });

  it("does without the names when they cannot be read", async () => {
    app.names.mockRejectedValue(new Error("no"));
    await open(list(KEPT));
    expect(rows()).toEqual(["kept"]);
  });

  it("shows the list before it asks for the cleanup's plans and the sizes, which would hold it up", async () => {
    let answer = (_: Offers) => {};
    app.offers.mockImplementation(() => new Promise<Offers>((done) => (answer = done)));
    await act(async () => root.render(<WorktreesSection />));
    expect(app.offers).toHaveBeenCalledOnce();
    expect([app.plans.mock.calls, app.space.mock.calls]).toEqual([[], []]);
    await act(async () => answer(list(KEPT)));
    expect(rows()).toEqual(["kept"]);
    expect(app.plans).toHaveBeenCalledOnce();
    expect(app.space.mock.calls).toEqual([["C:/api", false]]);
    // Looked at again: the list first once more, then every size walked again, and only that once.
    await click(button("Look again"));
    expect(app.space).toHaveBeenCalledOnce();
    await act(async () => answer(list(KEPT)));
    expect(app.plans).toHaveBeenCalledTimes(2);
    expect(app.space.mock.calls[1]).toEqual(["C:/api", true]);
  });

  it("says what failed, and looks again when asked", async () => {
    await open(new Error("git is not here"));
    expect(document.body.textContent).toContain("git is not here");
    app.offers.mockResolvedValue(list(offer("merged")));
    await click(button("Try again"));
    expect(rows()).toEqual(["merged"]);
  });

  it("asks of the branch the project's file names, unless the person set another", async () => {
    app.file.mockResolvedValue({ setup: [], baseBranch: "develop" });
    await open(list());
    expect(app.offers).toHaveBeenCalledExactlyOnceWith("C:/api", "develop");
  });
});

describe("removing worktrees", () => {
  const SAFE = offer("safe", [], { ignored: [ENV, { ...ENV, path: ".env.test", copy: true }], ignoredCount: 9, ignoredCut: true });
  const removal = (more: Partial<Removal> = {}): Removal => ({ removed: ["safe"], kept: [], moved: [], keptRefs: [], ...more });
  const dialog = () => query("[data-remove-worktrees]")!;
  async function ask() {
    await open(list(offer("merged"), SAFE));
    await pick("safe");
    await click(button("Remove 1 worktree"));
  }

  it("asks first, with the safe answer under the keyboard, naming those picked alone and all that git does not have of them", async () => {
    await ask();
    expect(app.remove).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect([...dialog().querySelectorAll("[data-removes]")].map((each) => each.getAttribute("data-removes"))).toEqual(["safe"]);
    const text = (kind: string) => dialog().querySelector(`[data-holds="${kind}"]`)!.textContent;
    expect(text("aside")).toContain("C:/api.worktrees/.kept/safe");
    expect(text("aside")).toContain(".env412 B");
    // The app cut its list: those it left out are said too.
    expect(text("aside")).toContain("7 files more are not shown here. They are kept aside too");
    expect(text("copies")).toContain(".env.test");
    expect(text("rebuilt")).toContain("node_modules/2.0 GB");
    expect(dialog().textContent).toContain("Their branches are kept");
  });

  it("does nothing on Cancel", async () => {
    await ask();
    await click(button("Cancel", dialog()));
    expect([app.remove.mock.calls.length, query("[data-remove-worktrees]")]).toEqual([0, null]);
  });

  it("hands the app the very offers that were shown, then says what went, what stayed and where files are", async () => {
    app.remove.mockResolvedValue(removal({ kept: [offer("merged", [{ kind: "changed" }])], moved: [{ worktree: "safe", folder: "C:\\api.worktrees\\.kept\\safe", files: [".env"], count: 1 }] }));
    await ask();
    app.offers.mockResolvedValue(list(offer("merged")));
    await click(button("Remove 1 worktree", dialog()));
    expect(app.remove).toHaveBeenCalledExactlyOnceWith("C:/api", "", [SAFE]);
    const ended = query('[data-removal="ended"]')!.textContent;
    expect(ended).toContain("Removed 1 worktree. The branches are kept · 1 worktree left as it is");
    expect(ended).toContain("C:/api.worktrees/.kept/safe");
    expect(ended).toContain("It changed since you looked");
    // The folders are read again, and nothing stays picked.
    expect(rows()).toEqual(["merged"]);
    expect(query("[data-picked-worktrees]")).toBeNull();
    // On the page, no toast beside it.
    expect(app.success).not.toHaveBeenCalled();
  });

  it("lets no second removal start while one runs, and reads the list again even when it stopped half way", async () => {
    let stop!: (error: Error) => void;
    app.remove.mockImplementation(() => new Promise((_, refuse) => (stop = refuse)));
    await ask();
    await click(button("Remove 1 worktree", dialog()));
    expect(query('[data-removal="running"]')!.textContent).toBe("Removing 1 worktree…");
    expect([...document.querySelectorAll<HTMLButtonElement>("[data-worktree] [role=checkbox]")].every((each) => each.disabled)).toBe(true);
    const read = app.offers.mock.calls.length;
    await act(async () => stop(new Error("A clean-up is already under way")));
    expect(document.body.textContent).toContain("A clean-up is already under way");
    expect(app.offers.mock.calls.length).toBe(read + 1);
  });

  it("drops a pick that may no longer go once the list is read again", async () => {
    await open(list(offer("merged"), SAFE));
    await pick("safe");
    app.offers.mockResolvedValue(list(offer("merged"), { ...SAFE, reasons: [{ kind: "changed" }] }));
    await click(button("Look again"));
    expect(query("[data-picked-worktrees]")).toBeNull();
  });

  it("tells a person who left the page with a toast", async () => {
    let done!: (removal: Removal) => void;
    app.remove.mockImplementation(() => new Promise((take) => (done = take)));
    await ask();
    await click(button("Remove 1 worktree", dialog()));
    await act(async () => root.render(null));
    await act(async () => done(removal()));
    expect(app.success).toHaveBeenCalledExactlyOnceWith("Removed 1 worktree. The branches are kept");
  });
});

describe("what a new worktree starts from", () => {
  const fresh = async () => {
    await open(list());
    await act(async () => query('[data-section-tab="fresh"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  };
  const type = (text: string) =>
    act(async () => {
      const field = query<HTMLInputElement>("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("saves a prefix for this project alone, or for every one, and can go back", async () => {
    await fresh();
    await type("me");
    expect(document.body.textContent).toContain("me/fix-the-sign-in-page");
    await act(async () => query("input")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(worktreeSettingsStore.getState().stored).toEqual({ everywhere: {}, projects: { "c:/api": { branchPrefix: "me" } } });
    await click(button("Use every project's"));
    expect(worktreeSettingsStore.getState().stored.projects).toEqual({});
  });

  it("lists the project's commands, and which the person said yes to", async () => {
    app.setup.mockResolvedValue([{ command: "pnpm install", approved: true }, { command: "cargo fetch", approved: false }]);
    await fresh();
    expect([...document.querySelectorAll("[data-setup-command]")].map((each) => each.textContent)).toEqual(["pnpm installApproved", "cargo fetchAsks you first"]);
  });
});

it("has words for every reason the app may give", () => {
  const kinds: Reason[] = [{ kind: "inUse", by: ["Quill"] }, { kind: "unsaved", files: [], count: 1 }, { kind: "notInMain", commits: 1 }, { kind: "unreadable", what: "no" }, ...(["mainBranch", "detached", "locked", "underWay", "submodules", "holdsWorktree", "changed"] as const).map((kind) => ({ kind }))];
  expect(kinds.map((reason) => reasonWords(reason, "main")).filter((words) => typeof words !== "string" || words === "")).toEqual([]);
});

it("says a size as a person reads it", () => {
  expect([0, 412, 18_400, 5 * 1024 ** 2, 4.7 * GB, 154 * GB].map(diskSize)).toEqual(["0 B", "412 B", "18 KB", "5 MB", "4.7 GB", "154 GB"]);
});

describe("the cleanup on the page", () => {
  const now = () => Math.floor(Date.now() / 1000);
  const sized = (name: string, bytes: number, build: number) => ({ name, path: `C:/api.worktrees/${name}`, branch: `feat/${name}`, size: { bytes, build, keptBuild: 0, atLeast: false } });

  it("shows each worktree's size, the total, and what goes next and when", async () => {
    app.space.mockResolvedValue({ ...SPACE, worktrees: [sized("merged", 6 * GB, 5 * GB), sized("kept", 5 * GB, 4 * GB)], total: { bytes: 11 * GB, build: 9 * GB, atLeast: false } });
    app.plans.mockResolvedValue([plan("merged", { worktreeAt: now() - 60 }), plan("kept", { reasons: KEPT.reasons, buildAt: now() + 5 * 3600, lastUsed: now() - 19 * 3600 })]);
    await open(list(KEPT, offer("merged")));
    expect(query("[data-space]")!.textContent).toContain("11.0 GB");
    expect(row("merged").querySelector("[data-used]")!.textContent).toBe("6.0 GB");
    expect(row("merged").querySelector("[data-soon]")!.textContent).toBe("Unused 4 days · removed at the next run");
    expect(row("kept").querySelector("[data-soon]")!.textContent).toBe("At rest 19 h · build output 4.0 GB goes in 5 h");
  });

  it("warns before the drive runs low, with one button that frees only what is safe", async () => {
    app.space.mockResolvedValue({ ...SPACE, free: 14 * GB, worktrees: [sized("merged", 6 * GB, 5 * GB), sized("kept", 5 * GB, 4 * GB)] });
    app.plans.mockResolvedValue([plan("merged", { worktreeAt: now() - 60 }), plan("kept", { reasons: KEPT.reasons })]);
    await open(list(KEPT, offer("merged")));
    expect(query("[data-drive]")!.getAttribute("data-drive")).toBe("low");
    // The kept one's 4 GB of build output is not counted: someone works there.
    await click(button("Free 6.0 GB safely"));
    expect(app.sweep).toHaveBeenCalledWith("C:/api", "", "button");
  });

  it("lists what went lately, a removed worktree with its way back, and what was made elsewhere, untouched", async () => {
    app.space.mockResolvedValue({
      ...SPACE,
      elsewhere: [sized("x", 2 * GB, 0)],
      gone: [
        { at: now() - 7200, trigger: "timer", project: "C:/api", name: "tab-menu", path: "C:/api.worktrees/tab-menu", branch: "fix/tab-menu", head: "abc", base: "main", what: "worktree", folders: [], bytes: 6 * GB },
        { at: now() - 86_400, trigger: "timer", project: "C:/api", name: "storybook", path: "C:/api.worktrees/storybook", branch: "feat/storybook", head: "abc", base: null, what: "build", folders: ["target"], bytes: 4 * GB },
      ],
    });
    app.back.mockResolvedValue("C:/api.worktrees/tab-menu");
    await open(list(offer("merged")));
    expect(query("[data-gone=tab-menu]")!.textContent).toContain("Removed 2 h ago by itself · branch kept · freed 6.0 GB");
    expect(button("Bring back", query("[data-gone=storybook]")!)).toBeUndefined();
    expect(query("[data-elsewhere=x]")!.querySelector("button")).toBeNull();
    await click(button("Bring back", query("[data-gone=tab-menu]")!));
    expect(app.back).toHaveBeenCalledWith("C:/api", "tab-menu", "fix/tab-menu");
  });

  it("says when the cleanup is off, and Clean up now still runs", async () => {
    cleanupRulesStore.setState({ rules: { ...DEFAULT_RULES, on: false }, unread: null });
    await open(list(offer("merged")));
    expect(query("[data-last-run]")!.textContent).toBe("Off · Clean up now still works");
    expect(document.body.textContent).toContain("Nothing is removed by itself");
    await click(button("Clean up now"));
    expect(app.sweep).toHaveBeenCalledWith("C:/api", "", "button");
  });

  it("counts toward Free safely only what is due now", async () => {
    app.space.mockResolvedValue({ ...SPACE, free: 14 * GB, worktrees: [sized("merged", 6 * GB, 5 * GB), sized("later", 5 * GB, 4 * GB)] });
    app.plans.mockResolvedValue([plan("merged", { worktreeAt: now() - 60 }), plan("later", { worktreeAt: now() + 3600 })]);
    await open(list(offer("merged"), offer("later")));
    expect(button("Free 6.0 GB safely")).toBeDefined();
  });

  it("asks Rust for one field to change, and shows the rules as Rust saved them", async () => {
    cleanupRulesStore.setState({ rules: { ...DEFAULT_RULES, on: false }, unread: null });
    app.change.mockResolvedValue({ ...DEFAULT_RULES, on: false, worktreeDays: 7 });
    const { changeCleanupRule } = await import("../cleanup/rules");
    await changeCleanupRule({ field: "worktreeDays", value: 7 });
    expect(app.change).toHaveBeenCalledExactlyOnceWith({ field: "worktreeDays", value: 7 });
    expect(cleanupRulesStore.getState().rules).toEqual({ ...DEFAULT_RULES, on: false, worktreeDays: 7 });
  });

  it("when the rules could not be read, shows no switch, changes nothing, and a refused change saves no defaults", async () => {
    cleanupRulesStore.setState({ rules: null, unread: "cannot be read" });
    await open(list(offer("merged")));
    expect(query("[data-rules-unread]")!.textContent).toContain("could not be read");
    expect(query("[data-cleanup-on]")).toBeNull();
    expect(button("Clean up now")).toBeUndefined();
    expect(document.body.textContent).toContain("Nothing is removed by itself");
    const { changeCleanupRule } = await import("../cleanup/rules");
    await changeCleanupRule({ field: "on", value: true });
    expect(app.change).not.toHaveBeenCalled();
    // Known, then refused by Rust: read again, nothing kept from the page.
    cleanupRulesStore.setState({ rules: DEFAULT_RULES, unread: null });
    app.change.mockRejectedValue("the cleanup's settings cannot be read: nothing was changed");
    app.rules.mockRejectedValue("the cleanup's settings cannot be read");
    await changeCleanupRule({ field: "on", value: true });
    expect(cleanupRulesStore.getState()).toEqual({ rules: null, unread: "the cleanup's settings cannot be read" });
  });

  it("when this build ships it off, says it is not available yet, with no switch and no button, the sizes and the warning kept", async () => {
    cleanupAvailableStore.setState({ available: false });
    app.space.mockResolvedValue({ ...SPACE, free: 14 * GB, worktrees: [sized("merged", 6 * GB, 5 * GB)] });
    app.plans.mockResolvedValue([plan("merged", { worktreeAt: now() - 60 })]);
    await open(list(offer("merged")));
    expect(query("[data-cleanup-unavailable]")!.textContent).toContain("Not available yet");
    expect(query("[data-cleanup-on]")).toBeNull();
    expect(button("Clean up now")).toBeUndefined();
    expect(button("Free 6.0 GB safely")).toBeUndefined();
    expect(query("[data-drive]")!.getAttribute("data-drive")).toBe("low");
    expect(document.body.textContent).toContain("Nothing is removed by itself");
  });

  it("says that links from outside the project cannot be seen, commits a reflog holds, and a removal with nothing committed", async () => {
    app.space.mockResolvedValue({
      ...SPACE,
      gone: [{ at: now() - 7200, trigger: "timer", project: "C:/api", name: "empty", path: "C:/api.worktrees/empty", branch: "empty", head: null, base: "main", what: "worktree", folders: [], bytes: GB, committed: false }],
    });
    app.plans.mockResolvedValue([plan("merged", { holds: [{ kind: "looseCommits", count: 2 }] })]);
    await open(list(offer("merged")));
    expect(query("[data-links-note]")!.textContent).toContain("A link from anywhere else cannot be seen");
    expect(row("merged").querySelector("[data-soon]")!.textContent).toBe("Stays: 2 commits left by an amend or a rebase are only in its history. Remove it by hand to keep them under a ref and let it go");
    expect(query("[data-gone=empty]")!.textContent).toContain("nothing was ever committed on it");
  });
});

describe("what a removal keeps", () => {
  it("says which commits only a worktree's history held were kept, and under which ref", async () => {
    await open(list(offer("safe")));
    await pick("safe");
    app.remove.mockResolvedValue({ removed: ["safe"], kept: [], moved: [], keptRefs: [["safe", ["refs/dummyplane/kept/safe/0123456789ab"]]] });
    await click(button("Remove 1 worktree"));
    await click(button("Remove 1 worktree", document.querySelector("[role=dialog]")!));
    expect(query('[data-removal="ended"]')!.textContent).toContain("A commit only safe's history held, kept under refs/dummyplane/kept/safe/0123456789ab");
    expect(query('[data-removal="ended"]')!.textContent).toContain("git branch rescued-safe-0123456789ab refs/dummyplane/kept/safe/0123456789ab");
  });

  it("says before the click that commits only a worktree's history holds will be kept", async () => {
    await open(list({ ...offer("safe"), keptCommits: 2 }));
    expect(document.body.textContent).toContain("2 commits only its history holds, kept under refs/dummyplane/kept");
  });

  it("names a commit no branch has, and a link into the worktree, as reasons to keep it", () => {
    expect(reasonWords({ kind: "lostCommits", commits: 2 }, "main")).toBe("2 commits that no branch or tag has");
    expect(reasonWords({ kind: "linkedFrom", link: "C:\\api\\node_modules\\x" }, "main")).toBe("A link points into it from C:/api/node_modules/x");
  });
});
