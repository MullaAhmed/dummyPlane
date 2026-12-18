import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { AppErrorKind } from "@/ipc/invoke";
import { AGENT_IDS } from "@/ipc/pty";

/*
 * The Tauri backend of the stories: every `invoke` the components make lands here, never in Rust. A table of answers
 * by command, rebuilt before each story from the defaults below, the story's fixtures (fixtures/index.ts) and its own
 * `ipc` answers. A command nobody answers returns null and is logged once per story: `window.__unmocked` lists them,
 * the console says each (filter it on "[ipc]").
 */

export type IpcArgs = Record<string, unknown>;
/** One command's answer: a value, or a function of its arguments (sync or async). Throw `ipcError(…)` to fail it. */
export type IpcAnswer = ((args: IpcArgs) => unknown) | string | number | boolean | object | null;
export type IpcAnswers = Record<string, IpcAnswer>;

/** A command's failure as Rust raises it (`AppError`, `{ kind, message }`): `call` turns it into the app's AppError. */
export function ipcError(kind: AppErrorKind, message: string) {
  return { kind, message };
}

/** Rejects the command as Rust would: `{ answer: () => { throw ipcError("io", "disk full") } }` is the same. */
export const fails =
  (kind: AppErrorKind, message: string): IpcAnswer =>
  () => {
    throw ipcError(kind, message);
  };

/** The settings Rust keeps (`get_setting` / `set_setting`), seeded per story; a story reads them back from here. */
export const settings = new Map<string, unknown>();

/** The defaults: enough for any component to mount quiet. A story's fixtures and `ipc` answers win over them. */
function defaults(): IpcAnswers {
  return {
    // Settings: one map, read and written.
    get_setting: ({ key }) => (settings.has(key as string) ? structuredClone(settings.get(key as string)) : null),
    set_setting: ({ key, value }) => (settings.set(key as string, structuredClone(value)), null),
    keep_setting: null,
    // Projects and workspaces: none until a fixture gives some.
    list_projects: [],
    open_project: null,
    list_workspaces: [],
    load_workspace: { elementsJson: null, appStateJson: null, files: [], nodes: [] },
    save_node: null,
    // What a rename, a folder change or a left-open rename field writes: nothing to answer.
    rename_workspace: null,
    rename_project: null,
    set_workspace_pantheon: null,
    set_workspace_folder: null,
    save_files: null,
    // Agents and terminals: every CLI found, no process running.
    list_agents: () => AGENT_IDS.map((id) => ({ id, available: true })),
    list_shells: [],
    pty_list: [],
    pty_attach: true,
    get_scrollback: [],
    agent_activity_snapshot: { activities: [], subagents: [], background: [], hooksAvailable: true },
    agent_processes: [],
    agent_process_stop: true,
    accounts_list: { profiles: [], active: null },
    agent_models: [],
    agent_preset_missing: [],
    subagent_extras: { skills: [], mcpServers: [{ name: "dummyplane", on: true, locked: "own" }], plugins: [] },
    claude_extensions: { skills: [], plugins: [], mcp: [], agents: [] },
    gemini_extension_linked: false,
    git_status: null,
    // Memory and notes: empty.
    memory_instructions: null,
    memory_instructions_version: null,
    memory_learned: { facts: [], skipped: 0 },
    notes_all: { notes: [], skipped: 0 },
    // A terminal's size and its worktree: nothing to answer.
    pty_resize: null,
    git_worktree: null,
    // A canvas saves its scene; Claude's launch defaults are its own.
    save_scene: null,
    claude_launch_defaults: { model: null, effort: null },
    // The window: not maximized, so the title bar shows Maximize.
    "plugin:window|is_maximized": false,
  };
}

let answers: IpcAnswers = defaults();
const unmocked = new Set<string>();

/** The message `releaseHeld` fails an answer with. */
export const LEFT = "The story was left.";

/** The answers not given yet, each by what fails it. */
const owed = new Set<(reason: unknown) => void>();

/** An answer that comes later, or never (a Loading story's), kept so that `releaseHeld` can fail it. */
function held(result: unknown): unknown {
  if (typeof (result as PromiseLike<unknown> | null | undefined)?.then !== "function") return result;
  return new Promise((resolve, reject) => {
    owed.add(reject);
    (result as PromiseLike<unknown>).then(
      (value) => (owed.delete(reject), resolve(value)),
      (error: unknown) => (owed.delete(reject), reject(error)),
    );
  });
}

/**
 * Fails every answer still owed, when a story is left (preview.tsx, before the next one). A store keeps the read under
 * way in its module (a promise, a Map), which no store reset empties: unanswered, the next story of the same page would
 * wait on it for good. The stores' own `catch` and `finally` run before this returns.
 */
export async function releaseHeld() {
  for (const reject of owed) reject(ipcError("io", LEFT));
  owed.clear();
  await new Promise((done) => setTimeout(done, 0));
}

declare global {
  interface Window {
    /** The commands no story answer covered, in the story on screen. */
    __unmocked?: string[];
  }
}

/** The workspaces whose scene the story read: the app keeps each in a module's cache (`forgetScene`, preview.tsx). */
const sceneReads = new Set<string>();

/** The workspaces read since the last call, forgotten by it. */
export function takeSceneReads(): string[] {
  const ids = [...sceneReads];
  sceneReads.clear();
  return ids;
}

function answer(command: string, args: IpcArgs): unknown {
  if (command === "load_workspace" && typeof args.id === "string") sceneReads.add(args.id);
  if (command in answers) {
    const found = answers[command];
    return typeof found === "function" ? found(args) : structuredClone(found);
  }
  if (!unmocked.has(command)) {
    unmocked.add(command);
    window.__unmocked = [...unmocked];
    console.info(`[ipc] no answer for "${command}": null. Give one with parameters.fixtures.ipc.`, args);
  }
  // The usual shapes of a command nobody answered: an empty list, a window that is not maximized, else nothing.
  if (command.startsWith("list_") || command.endsWith("_list") || command.endsWith("_snapshot")) return [];
  if (command.startsWith("plugin:window|is_")) return false;
  return null;
}

let installed = false;

/**
 * Before each story (preview.tsx): the defaults, then `extra` over them (the fixtures', then the story's own), the
 * settings map refilled, the log of unanswered commands emptied.
 */
export function resetIpc(extra: IpcAnswers = {}, seededSettings: Record<string, unknown> = {}) {
  answers = { ...defaults(), ...extra };
  settings.clear();
  for (const [key, value] of Object.entries(seededSettings)) settings.set(key, structuredClone(value));
  unmocked.clear();
  window.__unmocked = [];
  if (installed) return;
  installed = true;
  mockWindows("main");
  // Events (listen / emit) are mocked too: a component that listens for Rust's events mounts, and hears nothing.
  mockIPC((command, args) => held(answer(command, (args ?? {}) as IpcArgs)), { shouldMockEvents: true });
}

/** Adds or replaces answers in the story on screen (from a play function, or a fixture's `apply`). */
export function answerIpc(extra: IpcAnswers) {
  answers = { ...answers, ...extra };
}
