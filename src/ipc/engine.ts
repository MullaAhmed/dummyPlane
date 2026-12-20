import { Channel } from "@tauri-apps/api/core";
import type { PresetLaunch } from "@/agentPresets/ipc";
import type { Getting } from "@/engine/getting";
import type { ExtensionChoice } from "./claudeExtensions";
import type { SubagentExtras } from "./subagentExtras";
import { call } from "./invoke";

/**
 * The engine's running process (`engine_start`): where it listens, the token its socket asks for, the stdio bridge that
 * carries a chat's calls to dummyPlane's own tools, and the settings file that lets those tools run unasked.
 */
export interface EngineInfo {
  url: string;
  token: string;
  bridge: { command: string; args: string[]; env: { name: string; value: string }[] };
  allowSettingsPath: string;
  /** What the chats of no kit are told. */
  defaultPromptPath: string;
  /** The kits there are: each is written and registered when a chat of it is opened. */
  kits: string[];
}

/** A chat's kit (`agents::chat_kit`): the files the launch arguments of its provider instance name. */
export interface KitFiles {
  instanceId: string;
  settings: string;
  prompt: string;
  plugins: string;
  /** With a choice of MCP servers: the file that holds them, read alone. */
  mcp: string | null;
  /** The chat's folder, when nothing of the project's setup is loaded there but its `CLAUDE.md` and rules. */
  aloneIn?: string | null;
  /** What of the project's setup its chats go without, not approved by the user; null when they have everything. */
  without?: string | null;
  /** The app's own add-on, loaded before the project's skills (`agents::guard_addon`). */
  guard?: string | null;
  /** One of them may refuse a call. */
  withoutRefuses?: boolean;
  /** The app could not read its own approvals. */
  withoutFault?: boolean;
  /** git did not say which subfolders have skills, so that one nobody looked at may be in use; with or without `without`. */
  unsearched?: boolean;
  /** What may refuse a call, is off, and the user neither approved nor started without: to ask about before the turn. */
  undecided?: string[];
}

/** What a chat's card chose for it (`agents::chat_kit::Choices`). */
export interface KitChoices {
  extensions?: ExtensionChoice;
  extras?: SubagentExtras;
  preset?: PresetLaunch;
  outputStyle?: string;
  /** What the person said to start without, `kind:name`. */
  skip?: string[];
}

/**
 * Starts the engine, or answers the running one's info: idempotent. Fails with a message starting with a code,
 * `engine-missing: <path looked at>`, `engine-absent: <MB to download>` (`engineGet` gets it), `engine-failed: <detail>` or
 * `engine-damaged: copy=<ms since 1970, or none>: <detail>` (the chats' database stops it: `src/engine/damaged.ts`).
 */
export const engineStart = () => call<EngineInfo>("engine_start");

/** The steps a chat ran that the guard was not asked about, and since when the app's server has taken its questions. */
export const engineMissedCalls = (steps: { call: string; tool: string }[]) => call<{ since: number; calls: string[] }>("engine_missed_calls", { steps });

/** Why no copy of the chats' database was made: no `room`, a database that does not read through (`damaged`), or `failed`. */
export interface CopyMissed {
  why: "room" | "damaged" | "failed";
  detail: string;
}

/** What the last start has to say of its copy, once: not again until a copy was made in between. */
export const engineCopyMissed = () => call<CopyMissed | null>("engine_copy_missed");

/**
 * The two answers to a refused database, each on the person's click only: the copy on offer takes its place, or the engine
 * begins with no chats. What was there is moved aside, and the engine started. No tool of an agent's reaches them.
 */
export const engineRestoreCopy = () => call<void>("engine_restore_copy");
export const engineBeginAnew = () => call<void>("engine_begin_anew");

/** Downloads the engine, checks it and puts it in place, once for each version. Fails with `engine-fetch: <why>`. */
export function engineGet(told: (progress: Getting) => void): Promise<void> {
  const channel = new Channel<Getting>();
  channel.onmessage = told;
  return call<void>("engine_get", { told: channel });
}

/**
 * From now on, a call of dummyPlane's tools from the engine's thread `threadId` acts as the node `nodeId`, and a delete
 * outside `folder`, the one it works in, is asked of the person, as in a terminal.
 */
export const engineBindChat = (nodeId: string, threadId: string, folder: string) => call<void>("engine_bind_chat", { nodeId, threadId, folder });

/** The kit of node `nodeId`'s chat, working in `cwd`, written now: the guard, what it is told, its project's skills. */
export const engineChatKit = (nodeId: string, cwd: string, manager: boolean, choices: KitChoices) => call<KitFiles>("engine_chat_kit", { nodeId, cwd, manager, choices });

/**
 * The kit the next turn of node `nodeId`'s chat runs on, which is on `instanceId` and works in `cwd`: the same choices, for
 * what its folder holds now. Another one when something there waits for the user that did not, or no longer does.
 */
export const engineTurnKit = (nodeId: string, instanceId: string, cwd: string) => call<KitFiles>("engine_turn_kit", { nodeId, instanceId, cwd });

/** The kit `instanceId` written again from its record. */
export const engineWriteKit = (instanceId: string) => call<KitFiles>("engine_write_kit", { instanceId });

/** Removes the kits not in `used`. */
export const engineSweepKits = (used: string[]) => call<string[]>("engine_sweep_kits", { used });

/** Holds the calls of the chat `threadId` to a stricter mode until the engine can be told of it; null lets them go. */
export const engineHoldChat = (threadId: string, mode: "plan" | "asks" | "edits" | null) => call<void>("engine_hold_chat", { threadId, mode });

/** The node no longer answers for its thread: closed, its calls are refused. */
export const engineUnbindChat = (nodeId: string) => call<void>("engine_unbind_chat", { nodeId });
