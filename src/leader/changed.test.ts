// @vitest-environment happy-dom
/** What the window says and puts back of a browser's changes: who changed what, and an Undo that never goes over a later change. */
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { undoChange } from "@/agents/agentChanges";
import { setAutoArrange } from "@/app/autoArrangeSetting";
import { currentPalette, setThemeChoice } from "@/app/theme";
import { memoryStore } from "@/memory/memoryStore";
import { lookAtNotes, notesSession, forgetNotesSessions } from "@/notes/notesSession";
import { onRecord } from "@/notifications/capture";
import { projectsStore, type Project } from "@/store/projects";
import { openFile, openStudio, studioStore } from "@/studio/studioStore";
import { setting } from "./acts/setting";
import { Refused, type Asking } from "./acts/run";
import { browserChanged, type Changed } from "./changed";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" }, newElementWith: (element: object, change: object) => ({ ...element, ...change }) }));

const TABLET = { id: "d2", name: "Safari on iPad" };
let calls: [string, Record<string, unknown>][];
let answers: Record<string, unknown>;
let told: string[];
let keys: string[];
let unhear: () => void;

beforeEach(() => {
  calls = [];
  told = [];
  keys = [];
  answers = {};
  mockIPC((command, args) => {
    calls.push([command, (args ?? {}) as Record<string, unknown>]);
    return answers[command] ?? null;
  });
  unhear = onRecord((one) => {
    told.push(`${one.title}: ${one.description}`);
    if (one.key) keys.push(one.key);
  });
  projectsStore.setState({ projects: [{ id: "p", name: "example-project", path: "C:/p", missing: false, lastOpenedAt: 0 } as Project] });
  studioStore.setState({ project: null, tabsFor: null, tabs: [], active: null, parked: {} });
});
afterEach(() => {
  unhear();
  forgetNotesSessions();
  clearMocks();
  vi.restoreAllMocks();
});

const last = (command: string) => calls.filter(([name]) => name === command).at(-1)?.[1];

const FACT = { name: "f", by: "Hulk", at: "2026-12-01", about: "tests", text: "old", version: "1" };
const CHANGES: [Changed, string, string | null, Record<string, unknown> | null][] = [
  [{ did: "committed", projectId: "p", hash: "a1b2c3" }, "example-project: Safari on iPad · committed a1b2c3", null, null],
  [{ did: "pushed", projectId: "p", target: "origin/main" }, "example-project: Safari on iPad · pushed to origin/main", null, null],
  [{ did: "switched", projectId: "p", branch: "fix" }, "example-project: Safari on iPad · switched to fix", null, null],
  [{ did: "discarded", projectId: "p", path: "a.ts" }, "a.ts: Safari on iPad · discarded its changes", null, null],
  [{ did: "fileSaved", projectId: "p", path: "a.ts", before: "old", version: "2" }, "a.ts: Safari on iPad · saved the file", "studio_write", { path: "a.ts", content: "old", expected: "2" }],
  [{ did: "noteSaved", projectId: "p", name: "plan", before: "old", version: "2" }, "plan: Safari on iPad · wrote the note", "notes_write", { name: "plan", text: "old", expected: "2" }],
  // A new one goes again.
  [{ did: "noteSaved", projectId: "p", name: "plan", before: null, version: "2" }, "plan: Safari on iPad · wrote the note", "notes_remove", { name: "plan", expected: "2" }],
  [{ did: "noteRemoved", projectId: "p", name: "plan", text: "old" }, "plan: Safari on iPad · deleted the note from disk", "notes_write", { name: "plan", text: "old", expected: null }],
  [{ did: "factSaved", projectId: "p", before: FACT, version: "2" }, "f: Safari on iPad · rewrote the fact", "memory_write_fact", { name: "f", by: "Hulk", text: "old", expected: "2" }],
  [{ did: "factRemoved", projectId: "p", fact: FACT }, "f: Safari on iPad · deleted the fact", "memory_write_fact", { name: "f", text: "old", expected: null }],
  [{ did: "instructionsSaved", projectId: "p", before: null, version: "2" }, "example-project: Safari on iPad · changed the instructions", "memory_write_instructions", { text: "", expected: "2" }],
  [{ did: "skillSaved", projectId: "p", name: "ship", before: ["To ship", "old"], version: "2" }, "ship: Safari on iPad · changed the skill", "skills_write", { name: "ship", description: "To ship", body: "old", expected: "2" }],
  [{ did: "skillSaved", projectId: "p", name: "ship", before: null, version: "2" }, "ship: Safari on iPad · changed the skill", "skills_delete", { name: "ship", expected: "2", justMade: true }],
  [{ did: "skillDeleted", projectId: "p", name: "ship", kept: "k" }, "ship: Safari on iPad · deleted the skill", "skills_restore", { name: "ship", kept: "k" }],
  [{ did: "skillRestored", projectId: "p", name: "ship" }, "ship: Safari on iPad · brought the skill back", null, null],
  [{ did: "skillCopied", projectId: "p", name: "ship", to: "dummyplane" }, "ship: Safari on iPad · copied the skill to .dummyplane/skills", null, null],
  [{ did: "fullAutoOff" }, "Full auto: Safari on iPad · turned it off", null, null],
];

it.each(CHANGES)("says who did it, and puts it back from the version the browser made: %o", async (change, words, command, args) => {
  answers = { studio_write: { status: "saved", version: "3" }, notes_write: { status: "saved", version: "3" }, notes_remove: { status: "removed", text: "" }, memory_write_fact: { status: "saved", version: "3" }, memory_write_instructions: { status: "saved", version: "3" }, skills_write: { status: "saved", version: "3" }, skills_delete: { status: "deleted", kept: "k" }, skills_restore: { status: "restored" } };
  browserChanged(TABLET, change);
  expect(told).toEqual([words]);
  // Saying it changes nothing.
  expect(calls.filter(([name]) => /write|remove|delete|restore|set_/.test(name))).toEqual([]);
  if (command === null) return expect(await undoChange(keys[0] ?? "")).toBeNull();
  expect(await undoChange(keys[0])).toEqual({ done: true });
  expect(last(command)).toMatchObject({ projectId: "p", ...args });
});

it("leaves what was changed again since, and says why", async () => {
  answers = { studio_write: { status: "conflict", disk: "9" } };
  browserChanged(TABLET, { did: "fileSaved", projectId: "p", path: "a.ts", before: "old", version: "2" });
  expect(await undoChange(keys[0])).toEqual({ done: false, why: "It was changed again since" });
});

it("has the window's open editors look at the disk at once", async () => {
  answers = { studio_read: { text: "one", version: "1" }, studio_version: "1", notes_read: { text: "one", version: "1" }, notes_version: "1" };
  openStudio("p");
  await openFile("a.ts");
  const file = studioStore.getState().tabs[0].session;
  const note = notesSession("p");
  await note.getState().open("plan");
  // Words typed at the PC, over which the browser saved.
  file.getState().edit("mine");
  answers = { ...answers, studio_version: "2", notes_version: "2", notes_read: { text: "theirs", version: "2" } };
  browserChanged(TABLET, { did: "fileSaved", projectId: "p", path: "a.ts", before: "one", version: "2" });
  browserChanged(TABLET, { did: "noteSaved", projectId: "p", name: "plan", before: "one", version: "2" });
  await vi.waitFor(() => expect(file.getState().disk).toEqual({ version: "2" }));
  expect(file.getState().draft).toBe("mine");
  // Nothing was typed in the note: it just shows what is there.
  await vi.waitFor(() => expect(note.getState().draft).toBe("theirs"));
  const { revision } = memoryStore.getState();
  browserChanged(TABLET, { did: "factRemoved", projectId: "p", fact: FACT });
  expect(memoryStore.getState().revision).toBeGreaterThan(revision);
  expect(() => lookAtNotes("other")).not.toThrow();
});

it("sets a setting as its own row does, from the value the person saw", async () => {
  const asking = { browser: TABLET, id: "1", about: () => undefined, from: { name: TABLET.name, stays: () => Promise.resolve(true) } } satisfies Asking;
  await setThemeChoice("expressive");
  await setting({ key: "ui.theme", value: "calm", was: "expressive" }, asking);
  expect(currentPalette()).toBe("calm");
  expect(last("set_setting")).toEqual({ key: "ui.theme", value: "calm" });
  expect(told).toEqual(["Theme: Safari on iPad · set it to Calm and Playful"]);
  // Another browser still sees the old one.
  await expect(setting({ key: "ui.theme", value: "expressive", was: "expressive" }, asking)).rejects.toBeInstanceOf(Refused);
  expect(currentPalette()).toBe("calm");
  expect(await undoChange(keys[0])).toEqual({ done: true });
  expect(currentPalette()).toBe("expressive");

  await setting({ key: "canvas.autoArrange", value: true, was: false }, asking);
  await setAutoArrange(false);
  expect(await undoChange(keys[1])).toMatchObject({ done: false });
});
