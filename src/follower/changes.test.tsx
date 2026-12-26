// @vitest-environment happy-dom
/** What a browser changes: each by its own door, from the version it saw, with both texts kept when another was first. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setHost } from "@/host";
import { actsStore, actWith, createActor } from "./acts";
import { ChangesView } from "./ChangesView";
import * as changes from "./changes";
import { dropDraft } from "./drafts";
import { followerHost } from "./host";
import { linkStore } from "./link";
import { MemoryView } from "./MemoryView";
import { READS } from "./reads";
import { SettingsView } from "./SettingsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let answers: Record<string, (args: Record<string, never>) => unknown>;
let sent: [string, Record<string, unknown>][];
/** The PC: what is not among its answers has none. */
const call = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
  sent.push([command, args]);
  const answer = answers[command]?.(args as Record<string, never>);
  if (answer instanceof Error) throw { kind: "outside", message: answer.message };
  return answer ?? null;
});
const made = (command: string) => sent.filter(([name]) => name === command).map(([, args]) => args);

let root: Root;
let box: HTMLElement;
const show = (page: ReactNode) => act(async () => root.render(<TooltipProvider>{page}</TooltipProvider>));
const button = (words: string, at: ParentNode = document) => {
  const found = [...at.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent === words || one.getAttribute("aria-label") === words);
  if (!found) throw new Error(`no button "${words}": ${[...at.querySelectorAll("button")].map((one) => one.textContent || one.getAttribute("aria-label")).join(", ")}`);
  return found;
};
const press = (words: string, at?: ParentNode) => act(async () => button(words, at).click());
const type = (label: string, text: string) =>
  act(async () => {
    const field = document.querySelector<HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  sent = [];
  answers = {};
  call.mockClear();
  linkStore.setState({ state: "open", page: 1, version: "1", rights: ["app"] }, true);
  setHost(followerHost({ call, onEvent: () => () => undefined }));
  changes.changeWith({ call });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  for (const key of ["instructions:p", "note:p:plan"]) dropDraft(key);
  changes.changeWith(null);
  vi.restoreAllMocks();
});

describe("the changes there are", () => {
  it("are those Rust makes, and none goes by the reads' door", async () => {
    const rust = readFileSync(resolve(__dirname, "../../src-tauri/src/chat_client/app_bridge/changes.rs"), "utf8");
    const body = rust.slice(rust.indexOf("pub enum Change {"), rust.indexOf("\n}", rust.indexOf("pub enum Change {")));
    const listed = [...body.matchAll(/^ {4}([A-Z]\w*) \{/gm)].map(([, name]) => name.replace(/(?!^)([A-Z])/g, "_$1").toLowerCase());
    const page = readFileSync(resolve(__dirname, "changes.ts"), "utf8");
    const asked = [...page.matchAll(/change<.*?>\("(\w+)"|change\("(\w+)"/g)].map(([, a, b]) => a ?? b);
    expect(asked.sort()).toEqual(listed.sort());
    expect(listed.length).toBe(15);
    const host = followerHost({ call, onEvent: () => () => undefined });
    for (const command of listed) {
      expect(READS.has(command)).toBe(false);
      await expect(host.invoke(command, {})).rejects.toMatchObject({ kind: "refused" });
    }
    expect(call).not.toHaveBeenCalled();
    // Full auto is turned off, and never on.
    expect(page + rust).not.toMatch(/full_auto_turn_on|FullAutoTurnOn/);
  });

  it("are not sent when they are too long, and say so when nobody knows whether they were made", async () => {
    await expect(changes.saveNote("p", "n", "é".repeat(600_000), null)).rejects.toMatchObject({ kind: "tooLarge" });
    expect(call).not.toHaveBeenCalled();
    changes.changeWith({ call: () => Promise.reject({ kind: "unanswered", message: "cut" }) });
    await expect(changes.push("p", { branch: "main", head: "a" } as never, "origin/main")).rejects.toMatchObject({ kind: "unanswered", message: expect.stringContaining("Look whether it was done") });
    changes.changeWith(null);
    await expect(changes.fullAutoOff()).rejects.toMatchObject({ message: expect.stringContaining("nothing was done") });
  });
});

const FILE = { path: "src/a.ts", oldPath: null, status: "modified", added: 1, removed: 0 };
const REPO = { branch: "main", upstream: "origin/main", ahead: 1, behind: 0, pushTo: "origin/main", head: "abc", noPush: null, files: [FILE, { ...FILE, path: "b.ts" }], stamps: { "src/a.ts": "s1", "b.ts": "s2" }, truncated: false, above: false };

describe("a repository", () => {
  beforeEach(() => void (answers = { repo_state: () => REPO, review_file_diff: () => "" }));

  it("is committed as it was seen, and pushed where the button says", async () => {
    answers.repo_commit = () => "f00";
    await show(<ChangesView projectId="p" folder="C:/p" />);
    await act(async () => document.querySelector<HTMLElement>('[aria-label="Include b.ts"]')!.click());
    await type("Commit message", "Fix it ");
    await press("Commit (1)");
    expect(made("repo_commit")).toEqual([{ projectId: "p", files: [FILE], message: "Fix it", branch: "main", stamps: { "src/a.ts": "s1" } }]);
    expect(box.textContent).toContain("Commit f00 created");
    await press("Push 1 → origin/main");
    expect(made("repo_push")).toEqual([{ projectId: "p", branch: "main", target: "origin/main", head: "abc" }]);
  });

  it("takes the next press only once it is read again: a push made from before the commit would be refused", async () => {
    answers.repo_commit = () => "f00";
    await show(<ChangesView projectId="p" folder="C:/p" />);
    await type("Commit message", "Fix it");
    let read = (_: unknown) => {};
    answers.repo_state = () => new Promise((done) => (read = done));
    await press("Commit (2)");
    expect(box.textContent).not.toContain("Commit f00 created");
    await press("Push 1 → origin/main");
    expect(made("repo_push")).toEqual([]);
    await act(async () => read({ ...REPO, head: "f00", files: [] }));
    expect(box.textContent).toContain("Commit f00 created");
    await press("Push 1 → origin/main");
    expect(made("repo_push")).toMatchObject([{ head: "f00" }]);
  });

  it("says what a commit and a push do on the PC, and asks before a switch under agents at work", async () => {
    answers.repo_branches = () => ["main", "fix"];
    await show(<ChangesView projectId="p" folder="C:/p" atWork={2} />);
    for (const words of ["hooks run on the PC", "pushed from the PC"]) expect(box.textContent).toContain(words);
    const pick = async () => {
      await act(async () => void document.querySelector('[aria-label="Switch branch"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((one) => one.textContent === "fix")!.click());
    };
    await pick();
    expect(document.body.textContent).toContain("2 agents are at work");
    await press("Cancel");
    expect(made("repo_switch")).toEqual([]);
    await pick();
    await press("Switch");
    expect(made("repo_switch")).toEqual([{ projectId: "p", branch: "fix" }]);
  });

  it("is asked about before a discard, whose answer is for the change it showed", async () => {
    await show(<ChangesView projectId="p" folder="C:/p" />);
    await press("Discard src/a.ts");
    expect(made("repo_discard")).toEqual([]);
    expect(document.body.textContent).toContain("Discard these changes?");
    answers.repo_state = () => ({ ...REPO, stamps: { "src/a.ts": "later", "b.ts": "s2" } });
    await press("Discard this file");
    expect(made("repo_discard")).toEqual([{ projectId: "p", file: FILE, stamp: "s1" }]);
  });

  it("larger than the project has no button here", async () => {
    answers.repo_state = () => ({ ...REPO, above: true });
    await show(<ChangesView projectId="p" folder="C:/p" />);
    expect(box.textContent).toContain("commit, push and switch on the PC");
    expect(box.textContent).not.toContain("Push");
    expect(box.querySelector("textarea, [role=checkbox]")).toBeNull();
  });

  it("says why a refused push was, with what is typed kept", async () => {
    answers.repo_push = () => new Error(" ! [rejected] main -> main (fetch first)");
    await show(<ChangesView projectId="p" folder="C:/p" />);
    await type("Commit message", "Half a thought");
    await press("Push 1 → origin/main");
    expect(box.textContent).toContain("Push refused");
    expect(document.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Half a thought");
  });
});

describe("the memory", () => {
  const fact = { name: "f", by: "Hulk", at: "2026-12-01", about: "tests", text: "old", version: "1" };
  beforeEach(() => {
    answers = {
      memory_instructions: () => ({ text: "Be brief", version: "1" }),
      memory_instructions_version: () => "1",
      memory_learned: () => ({ facts: [fact], skipped: 0 }),
      notes_all: () => ({ notes: [{ name: "plan", text: "one", version: "1" }], skipped: 0 }),
      notes_read: () => ({ text: "one", version: "1" }),
      notes_version: () => "1",
      skills_list: () => ({ skills: [], skipped: 0 }),
    };
  });

  it("keeps the words typed here and shows the PC's when it moved, then writes over that one alone", async () => {
    await show(<MemoryView projectId="p" />);
    await press("Edit", box.querySelector("[data-fact=f]")!);
    await type("The fact", "mine");
    answers.memory_write_fact = () => ({ status: "conflict", disk: "2" });
    answers.memory_learned = () => ({ facts: [{ ...fact, text: "theirs", version: "2" }], skipped: 0 });
    await press("Save");
    expect(made("memory_write_fact")).toEqual([{ projectId: "p", name: "f", about: "tests", text: "mine", expected: "1" }]);
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="The fact"]')!.value).toBe("mine");
    expect(box.querySelector("[data-moved]")!.textContent).toContain("theirs");
    answers.memory_write_fact = () => ({ status: "saved", version: "3" });
    await press("Save mine instead");
    expect(made("memory_write_fact")[1]).toMatchObject({ text: "mine", expected: "2" });
  });

  it("saves a note from the version it read, and keeps it through another page", async () => {
    await show(<MemoryView projectId="p" />);
    await press("plan");
    await press("Edit");
    await type("plan", "two");
    await press("Instructions");
    await press("planUnsaved changes");
    expect(document.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("two");
    answers.notes_write = () => ({ status: "conflict", disk: "2" });
    await press("Save");
    expect(made("notes_write")).toEqual([{ projectId: "p", name: "plan", text: "two", expected: "1" }]);
    expect(document.querySelector("[data-decision-bar]")!.textContent).toContain("changed on disk");
    expect(document.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("two");
  });

  it("asks before a note goes", async () => {
    await show(<MemoryView projectId="p" />);
    await press("plan");
    await press("Delete");
    expect(made("notes_remove")).toEqual([]);
    answers.notes_remove = () => ({ status: "removed", text: "one" });
    await press("Delete", document.querySelector("[role=dialog]")!);
    expect(made("notes_remove")).toEqual([{ projectId: "p", name: "plan", expected: "1" }]);
  });
});

describe("the settings", () => {
  const act_ = vi.fn(() => true);
  let stop: () => void;
  beforeEach(() => {
    act_.mockClear();
    const none = () => () => undefined;
    const actor = createActor({ act: act_, onDoc: none, onArrival: none, onRefusal: none, onCut: none });
    actWith(actor);
    stop = actor.start();
  });
  afterEach(() => {
    stop();
    actWith(null);
    actsStore.setState({ acts: [] });
  });

  it("are set by the window, from the value shown", async () => {
    answers = { get_setting: ({ key }) => (key === "notifications.finish" ? false : null), full_auto_state: () => ({ on: false, since: null, passed: [] }) };
    await show(<SettingsView />);
    expect(box.textContent).toContain("turned on at the PC only");
    expect([...box.querySelectorAll("button")].map((one) => one.textContent)).not.toContain("Turn off");
    await act(async () => box.querySelector<HTMLElement>('[data-setting="notifications.finish"] [role=switch]')!.click());
    expect(act_).toHaveBeenCalledWith(expect.any(String), "setting", { key: "notifications.finish", value: true, was: false });
    // Nothing is written by the browser itself.
    expect(sent.map(([command]) => command).filter((command) => !READS.has(command))).toEqual([]);
  });

  it("turn Full auto off, there too when nobody could say whether it is on", async () => {
    answers = { full_auto_state: () => ({ on: true, since: 1, passed: [] }) };
    await show(<SettingsView />);
    answers.full_auto_state = () => ({ on: false, since: null, passed: [] });
    await press("Turn off Full auto");
    expect(made("full_auto_turn_off")).toEqual([{}]);
    expect(box.querySelector('[data-setting="full-auto"]')!.textContent).toContain("Off.");
    await show(null);
    answers.full_auto_state = () => new Error("no");
    await show(<SettingsView />);
    expect(button("Turn off Full auto")).toBeTruthy();
  });
});
