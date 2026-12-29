import { createChannel, type Channel, listen, type UnlistenFn } from "@/host";
import type { EffortLevel } from "@/mission/router";
import type { ExtensionChoice } from "./claudeExtensions";
import type { SubagentExtras } from "./subagentExtras";
import type { PresetLaunch } from "@/agentPresets/ipc";
import { call } from "./invoke";
import { notePasted } from "@/agents/typedWords";

export type ShellKind = "default" | "powershell" | "pwsh" | "cmd" | "gitbash" | "wsl";
export type ClaudeMode = "new" | "resume" | "continue";

/** What a mission lets its agents do unasked. */
export type Permission = "ask" | "edits" | "work";

/**
 * What a Claude launch may name: a permission, or a chat's own auto or plan mode, for a chat in terminal view only
 * (`@/nodes/terminalView`). Mirrors Rust's `Permission`.
 */
export type LaunchPermission = Permission | "auto" | "plan";

/**
 * Stored data and wire value: the `role` of a fleet's Claude session. It is saved in the node's JSON
 * (`TerminalPayload.role`) and sent in the launch spec (`ClaudeLaunch.role`), where the backend picks the
 * manager's tools and denies it Edit and Write. It dates from when the fleet was called the orchestrator:
 * saved nodes and older builds depend on it, so it never changes.
 */
export const STORED_FLEET_ROLE = "orchestrator";

/**
 * Stored data and wire value: the `role` of a mission's Manager, the terminal that runs a Fleet's board with
 * the team (`@/mission/manager`). The backend gives it the Manager's tools and the Fleet's read-only rails.
 */
export const MANAGER_ROLE = "manager";

/** The role a session is launched with: an agent (none stored), a Fleet, or a mission's Manager. */
export type SessionRole = "agent" | typeof STORED_FLEET_ROLE | typeof MANAGER_ROLE;

export interface ClaudeLaunch {
  mode: ClaudeMode;
  sessionId: string;
  title: string;
  role: SessionRole;
  /** Started with Remote Control, under this name. */
  remoteControl?: string;
  /** `--model`, chosen by a mission's router or in the edit panel. */
  model?: string;
  /** `--effort`, chosen in the edit panel. */
  effort?: EffortLevel;
  /** A mission's choice; on a fleet, its night: it waits for nobody, what would ask is refused. A chat's mode in terminal view. */
  permission?: LaunchPermission;
  /** A fleet whose night reads its tickets in Linear: Linear's read-only MCP server joins its tools. */
  linear?: boolean;
  /** The profile's folder: this terminal's `CLAUDE_CONFIG_DIR`. */
  configDir?: string;
  /** The skills, plugins, MCP servers and subagents this terminal turns off or on. */
  extensions?: ExtensionChoice;
  /** The output style the edit panel chose: `outputStyle` of its settings file, over Claude's own settings. An agent's only. */
  outputStyle?: string;
  /** A sub-agent's: the skills, MCP servers and plugins its spawner picked for it. */
  extras?: SubagentExtras;
  /** The agent preset it starts from (`@/agentPresets`): its fixed sets, the servers it carries, its instructions. An agent's only. */
  preset?: PresetLaunch;
  /** The repo has agent presets: its prompt says that a preset is spawn_agent's shortcut (Rust's `prompts::with_presets_hint`). */
  presetsHint?: boolean;
  /** Claude: in its settings; Codex: `--add-dir`, one per folder. What it may read and write beyond its folder (a typed mission's scratch folder). */
  addDirs?: string[];
  /** A typed fleet's block (`@/mission/fleetType`), after a Fleet's or a Manager's role prompt (Rust's `prompts::with_fleet_type`). */
  fleetType?: string;
  /** The Decider of autonomous mode (`@/autonomy`): it always asks (`--permission-mode default`), whatever mode the user's own settings start in. */
  decider?: boolean;
}

/** What a Codex terminal is for, as `ClaudeLaunch` says it for Claude. Mirrors Rust's `CodexLaunch`. */
export interface CodexLaunch {
  /** The thread Codex saved, to resume; none starts a new conversation. */
  sessionId?: string;
  role: SessionRole;
  permission?: Permission;
  linear?: boolean;
  /** `-m`, a model a parent agent asked for. */
  model?: string;
  /** A sub-agent's: the skills, MCP servers and plugins its spawner picked for it. */
  extras?: SubagentExtras;
  /** A typed fleet's block, after a Fleet's or a Manager's role in its profile (Rust's `prompts::with_fleet_type`). */
  fleetType?: string;
}

/** Agents of the launch menu, in menu order. */
export const AGENT_IDS = ["claude", "codex", "gemini", "qwen", "cursor", "grok", "opencode", "aider", "ollama", "shell", "custom"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export type OllamaMode = "chat" | "code";

export interface OllamaLaunch {
  model: string;
  mode: OllamaMode;
}

/**
 * The one launch block of every CLI: what its terminal is for and what it starts with, whichever CLI it is.
 * Mirrors Rust's `AgentLaunch` (`agents/cli/launch.rs`). Each CLI's adapter reads the fields its capability cells take
 * (`agents/capabilities.json`); the others are carried and left alone.
 */
export interface AgentLaunch {
  mode: ClaudeMode;
  /** The conversation: the id a CLI that sets it at start is given, or the one it saved, to resume. */
  sessionId?: string;
  title?: string;
  role: SessionRole;
  remoteControl?: string;
  model?: string;
  effort?: EffortLevel;
  /** Auto and plan are a chat's modes in terminal view: Claude's alone, the other CLIs take them as Edits and Ask. */
  permission?: LaunchPermission;
  linear?: boolean;
  /** The account's folder: the CLI's own config home for this terminal (`CLAUDE_CONFIG_DIR` for Claude). */
  configHome?: string;
  extensions?: ExtensionChoice;
  /** Claude's output style, chosen in the edit panel; an agent's only. */
  outputStyle?: string;
  extras?: SubagentExtras;
  preset?: PresetLaunch;
  presetsHint?: boolean;
  addDirs?: string[];
  fleetType?: string;
  /** Started by another agent, not by a person: a CLI's first-run question about the folder is skipped where it can be. */
  byAgent?: boolean;
  /** Opened under a chat of the engine (`TerminalPayload.underChat`): its Ask is written in full. */
  underChat?: boolean;
  /** The Decider of autonomous mode (`@/autonomy`): it always asks (`--permission-mode default`), whatever mode the user's own settings start in. */
  decider?: boolean;
}

/** Mirrors Rust's `SpawnSpec`. */
export interface SpawnSpec {
  cwd: string;
  shell: ShellKind;
  agent: AgentId;
  command: string;
  /** Every CLI that has an agent in it, but Ollama (`ollama`): what Rust reads. */
  launch?: AgentLaunch;
  /** The older shape of Claude's launch, still sent beside `launch` for one release; Rust reads `launch` first. */
  claude?: ClaudeLaunch;
  /** The older shape of Codex's launch, as `claude` is. */
  codex?: CodexLaunch;
  ollama?: OllamaLaunch;
}

/** The conversation a Codex terminal is in, once Codex saved it. */
export interface CodexSessionEvent {
  nodeId: string;
  sessionId: string;
}

export function onCodexSession(handler: (event: CodexSessionEvent) => void): Promise<UnlistenFn> {
  return listen<CodexSessionEvent>("codex-session", (event) => handler(event.payload));
}

/** Codex's sign-in to Linear's read-only server, in the browser; resolves once the user has signed in. */
export const codexLinearLogin = () => call<void>("codex_linear_login");

/**
 * An agent the user started by hand in a Shell terminal, found as a process under its shell (Rust's
 * `AgentProcessEvent`): that terminal is the agent's from then on (`@/nodes/terminal/shellAgent`).
 */
export interface AgentProcessEvent {
  nodeId: string;
  /** Never Shell, Custom or Ollama: none of them is found by its program. */
  agent: AgentId;
  pid: number;
  /** The conversation it runs, when it could be known for sure. */
  sessionId?: string;
  /** The folder it runs in, when it says: the shell may have changed folder before starting it. */
  cwd?: string;
}

export function onAgentProcess(handler: (event: AgentProcessEvent) => void): Promise<UnlistenFn> {
  return listen<AgentProcessEvent>("agent-process", (event) => handler(event.payload));
}

/** The agents started by hand in their Shell terminals that still run: what a page that reloads missed. */
export const agentProcessSnapshot = () => call<AgentProcessEvent[]>("agent_process_snapshot");

/** The terminal is a Shell again while its agent runs: that process is not reported again. */
export const dismissAgentProcess = (nodeId: string) => call<void>("agent_process_dismiss", { nodeId });

export interface AgentInfo {
  id: AgentId;
  available: boolean;
}

export interface PtyExitEvent {
  nodeId: string;
  exitCode: number | null;
  /**
   * The process that exited, the number `ptySpawn` resolved with. A terminal relaunched
   * since runs under another pid: an exit with a different pid is the old process's
   * and must be ignored.
   */
  pid: number | null;
}

/** Raw channel payloads arrive as ArrayBuffer; Tauri < 2.5.1 sent small ones as number[]. */
export function toBytes(message: ArrayBuffer | number[]): Uint8Array {
  return message instanceof ArrayBuffer ? new Uint8Array(message) : Uint8Array.from(message);
}

// Output stays as bytes end to end: decoding chunk by chunk would corrupt UTF-8
// sequences split across reads, while xterm's write(Uint8Array) decodes statefully.
function byteChannel(onData: (bytes: Uint8Array) => void): Channel<ArrayBuffer | number[]> {
  const channel = createChannel<ArrayBuffer | number[]>();
  channel.onmessage = (message) => onData(toBytes(message));
  return channel;
}

export function ptySpawn(
  nodeId: string,
  spec: SpawnSpec,
  cols: number,
  rows: number,
  onData: (bytes: Uint8Array) => void,
): Promise<number | null> {
  return call<number | null>("pty_spawn", { nodeId, spec, cols, rows, onData: byteChannel(onData) }).then((pid) => {
    if (pid !== null) spawnedPids.set(nodeId, pid);
    return pid;
  });
}

/** The process each terminal was last started with; a terminal re-attached after a reload has none. */
const spawnedPids = new Map<string, number>();

/** An exit of another process than the terminal's current one: a late event of an older run. */
export function isStaleExit(event: PtyExitEvent): boolean {
  const current = spawnedPids.get(event.nodeId);
  return event.pid !== null && event.pid !== undefined && current !== undefined && event.pid !== current;
}

/** Reconnects to a live session; the current scrollback is sent first. */
export function ptyAttach(nodeId: string, onData: (bytes: Uint8Array) => void): Promise<boolean> {
  return call("pty_attach", { nodeId, onData: byteChannel(onData) });
}

// Tauri runs async commands concurrently, so two writes sent back to back could
// reach the PTY swapped. Each terminal's writes are chained to keep their order.
const writeQueues = new Map<string, Promise<unknown>>();

function queued<T>(nodeId: string, run: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(nodeId) ?? Promise.resolve();
  const result = previous.then(run);
  const tail = result.catch(() => undefined);
  writeQueues.set(nodeId, tail);
  void tail.then(() => {
    if (writeQueues.get(nodeId) === tail) writeQueues.delete(nodeId);
  });
  return result;
}

export function ptyWrite(nodeId: string, data: string): Promise<void> {
  return queued(nodeId, () => call<void>("pty_write", { nodeId, data }));
}

const textListeners = new Set<(nodeId: string) => void>();

/** Hears every text typed into a node by `ptySendText`: a task, a message, the command bar's Send. */
export function onTextSent(listener: (nodeId: string) => void): () => void {
  textListeners.add(listener);
  return () => textListeners.delete(listener);
}

/**
 * Types a command into the terminal, then Enter. `images`, paths of images the agent
 * attaches (`[Image #N]`), are pasted first, each alone, each waited for until it shows attached.
 */
export function ptySendText(nodeId: string, text: string, images: readonly string[] = []): Promise<void> {
  // Not typed by the user: its prompt must not read as their words (`@/agents/typedWords`).
  notePasted(nodeId, text);
  for (const listener of textListeners) {
    try {
      listener(nodeId);
    } catch (error) {
      console.warn("text listener failed", error);
    }
  }
  return queued(nodeId, () => call<void>("pty_send_text", images.length > 0 ? { nodeId, text, images } : { nodeId, text }));
}

/** Interrupts the agent's turn; false for a plain shell. */
export function ptyInterrupt(nodeId: string): Promise<boolean> {
  return queued(nodeId, () => call<boolean>("pty_interrupt", { nodeId }));
}

export const ptyResize = (nodeId: string, cols: number, rows: number) => call<void>("pty_resize", { nodeId, cols, rows });
export const ptyKill = (nodeId: string) => call<void>("pty_kill", { nodeId });
/** "Run agents at low priority" (Rust's `set_agents_low_priority`). Resolves with whether the agents that run follow it at once, or only those that start from now on. */
export const setAgentsLowPriority = (on: boolean) => call<boolean>("set_agents_low_priority", { on });
export const ptyList = () => call<string[]>("pty_list");
export const listAgents = () => call<AgentInfo[]>("list_agents");
export const listOllamaModels = () => call<string[]>("list_ollama_models");
export const listShells = () => call<ShellKind[]>("list_shells");
export const npmAvailable = () => call<boolean>("npm_available");
/** Reads Windows' PATH again from the registry: an agent installed since the start is found. */
export const refreshPath = () => call<void>("refresh_path");

export async function getScrollback(nodeId: string): Promise<Uint8Array> {
  return toBytes(await call<ArrayBuffer | number[]>("get_scrollback", { nodeId }));
}

export function onPtyExit(handler: (event: PtyExitEvent) => void): Promise<UnlistenFn> {
  return listen<PtyExitEvent>("pty-exit", (event) => {
    // A late exit of an older process must not mark the relaunched terminal as ended.
    if (isStaleExit(event.payload)) return;
    spawnedPids.delete(event.payload.nodeId);
    handler(event.payload);
  });
}
