/**
 * Every agent is a chat (the user, 2026-12-21): what turns the launch of a Claude agent into a chat of the engine, for
 * every way the person starts one (the ＋ menu, the palette, a preset, a group, a copy). What stays a terminal: an
 * install or any command, a sign-in, Claude on Ollama and Remote Control. A chat on another account than the default
 * runs in that account's Claude folder (its kit's `home`, the engine instance's `homePath`: probed 2026-12-22).
 */
import { accountsStore, loadAccounts } from "@/accounts/store";
import type { AgentPreset } from "@/agentPresets/types";
import { withDefaultPreset } from "@/agentPresets/launch";
import { agentPresetsStore, findLoadedPreset } from "@/agentPresets/store";
import type { Switches } from "@/agents/engineModels";
import { engineEffort, settingsEffort, takesEffort } from "@/agents/modelEfforts";
import { claudeLaunchDefaults } from "@/ipc/claudeExtensions";
import type { AgentId, Permission } from "@/ipc/pty";
import { LEVELS, type EffortLevel } from "@/mission/router";
import { startable } from "@/modelProxy/startModel";
import type { ChatMode, TerminalPayload } from "@/nodes/types";
import { stricter } from "./modeOrder";

/** The model a chat starts on when nothing names one: no preset's, none in the person's Claude settings. */
export const CHAT_MODEL: string = LEVELS.moyen.model;

/** A terminal's permission as a chat's mode. Nothing a chat is given goes as far as full access: `work` is auto. */
export const MODE_OF_PERMISSION = { ask: "asks", edits: "edits", work: "auto" } as const satisfies Record<Permission, ChatMode>;

/** What decides whether a launch is a chat. */
export interface ChatLaunchFacts {
  oneShot?: boolean;
  ollama?: unknown;
  accountId?: string;
  /** This launch must be a terminal: a sign-in, Remote Control asked for by name. */
  asTerminal?: true;
  /** Remote Control is on (a copy of a terminal that has it): it is a terminal's, chosen explicitly (the user's decision 5). */
  remoteControl?: boolean;
}

/** Whether the person's launch of `agent` opens a chat: Claude, unless it is one of the terminals that stay (see above). */
export function launchesChat(agent: AgentId, facts: ChatLaunchFacts): boolean {
  return agent === "claude" && !facts.oneShot && !facts.ollama && !facts.asTerminal && !facts.remoteControl;
}

/**
 * Whether a Claude agent of `accountId` runs on another account than the default one: its own, or the profile new
 * agents start with (`accountsStore.active`). Read after `loadAccounts`; unread profiles count as the default. The
 * engine imports sessions of its default home only: a terminal on another account cannot go on as a chat.
 */
export function onOtherAccount(accountId?: string): boolean {
  return Boolean(accountId || accountsStore.getState().active);
}

/** The account a new agent starts on: `accountId` when it names one, else the profile new agents start with. */
export const launchAccount = (accountId?: string): string | undefined => accountId || accountsStore.getState().active || undefined;

/** The profiles, read once, so `onOtherAccount` knows the one new agents start with. Never throws. */
export const accountsKnown = (): Promise<void> => loadAccounts().catch(() => undefined);

/**
 * The model a chat the person starts in `cwd` runs on: the `model` of their Claude settings, as a terminal took it with
 * no `--model`, else CHAT_MODEL. On the person's model proxy, one it has (`startable`).
 */
export async function launchModel(cwd: string): Promise<string> {
  try {
    return startable((await claudeLaunchDefaults(cwd)).model ?? CHAT_MODEL);
  } catch {
    return startable(CHAT_MODEL);
  }
}

/**
 * The effort a chat on `model` runs at when nothing names one: the level the person's Claude settings give that model, in
 * its account's folder, else the engine's own for it. Always said to the engine: told none, it takes its own default
 * and never reads those settings (t3 0.1.16, `claudeModelOptions.ts`).
 */
export async function launchEffort(cwd: string, model: string, accountId?: string): Promise<EffortLevel | undefined> {
  // A model that takes none is given none: one kept on its card would be shown again on a model that does.
  if (!takesEffort(model)) return undefined;
  try {
    const configDir = accountId ? accountsStore.getState().profiles.find((profile) => profile.id === accountId)?.configDir : undefined;
    const level = settingsEffort(await claudeLaunchDefaults(cwd, configDir), model);
    return level && level !== "ultra" ? level : engineEffort(model);
  } catch {
    return engineEffort(model);
  }
}

/**
 * `payload`, a Claude terminal's, made a new chat: its own thread, its preset's model, effort and permission (as a
 * mode), else `model` and auto, as the person's terminals start. Its CLI's own session id and model go: the thread is
 * the conversation, `engine.model` what it runs on. Its preset stays: its kit applies it (`engine/engine.ts`).
 */
export function asChat(payload: TerminalPayload, model: string, preset?: AgentPreset): TerminalPayload {
  const chat: TerminalPayload = { ...payload, agent: "claude" };
  delete chat.sessionId;
  delete chat.model;
  delete chat.permission;
  delete chat.remoteControl;
  delete chat.ollama;
  const mode: ChatMode = preset?.permission ? MODE_OF_PERMISSION[preset.permission] : "auto";
  const effort = preset?.effort ?? payload.effort;
  delete chat.effort;
  chat.engine = { threadId: crypto.randomUUID(), model: preset?.model || model, mode, ...(effort ? { effort } : {}) };
  return chat;
}

/** What the person chose for a chat before it was there, in the Chat view's own fields: each wins over what a chat starts with. Fast, Ultracode and the context window among them. */
export interface Picked extends Switches {
  /** The thread the engine is about to make for it, which its card follows from the start. */
  threadId?: string;
  model?: string;
  effort?: EffortLevel;
  /** Never past what the chat would start in. */
  mode?: ChatMode;
}

/**
 * `asChat` for a launch of the person's: the preset the payload names (`withDefaultPreset` set it), the model and the
 * effort of their settings, `picked` over them. It keeps the account it starts on, as a terminal's first launch notes it:
 * its kit runs in that account's folder. A model picked alone keeps the level, as on a card.
 */
export async function asLaunchedChat(payload: TerminalPayload, picked: Picked = {}): Promise<TerminalPayload> {
  await accountsKnown();
  const accountId = launchAccount(payload.accountId);
  const preset = payload.presetId ? findLoadedPreset(payload.presetId) : undefined;
  const chat = asChat(accountId ? { ...payload, accountId } : payload, preset?.model || (await launchModel(payload.cwd)), preset);
  const starts = chat.engine!;
  const { threadId, model = starts.model, effort: level, mode, ...switches } = picked;
  const effort = level ?? starts.effort ?? (await launchEffort(chat.cwd, model, accountId));
  return {
    ...chat,
    engine: {
      ...starts,
      model,
      ...(effort ? { effort } : {}),
      ...switches,
      ...(mode ? { mode: stricter(mode, starts.mode ?? "asks") } : {}),
      ...(threadId ? { threadId, launched: true as const } : {}),
    },
  };
}

/** Whether the presets of project `projectId` could not be read: its Default one might be stricter than Auto. */
export const presetsUnread = (projectId: string | null): boolean => projectId !== null && agentPresetsStore.getState().status[projectId] === "error";

/**
 * The chat the person starts from `terminal` in project `projectId`: the one way in, from the canvas and from the Chat
 * view. From the preset they chose (`presetId`), else the project's Default one; it asks first where those cannot be read.
 */
export async function startedChat(terminal: TerminalPayload, projectId: string | null, { presetId, ...picked }: Picked & { presetId?: string } = {}): Promise<TerminalPayload> {
  const chat = await asLaunchedChat(await withDefaultPreset(terminal, projectId, presetId), picked);
  return presetsUnread(projectId) ? { ...chat, engine: { ...chat.engine!, mode: stricter("asks", chat.engine!.mode ?? "asks") } } : chat;
}
