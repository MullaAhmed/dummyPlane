/**
 * The models Claude Code can be started on: dummyPlane's own four, or, while the person's model proxy is on, the ones it
 * lists (Rust `model_proxy::listing`), which may be of any maker. One list for the whole app, read at the start and when the
 * proxy changes: every place that offers or judges a Claude model reads it here.
 */
import { useEffect } from "react";
import { createStore, useStore } from "zustand";
import { agentModels } from "@/ipc/agentModels";
import type { AgentId } from "@/ipc/pty";
import { errorText } from "@/lib/format";
import { CLAUDE_MODEL_NAME, MODEL_CHOICES, modelLabel } from "@/mission/router";

/** `off`: no proxy, or one that does not serve Claude Code. `error`: it is on, and its list could not be read. */
export type ProxyList = { state: "unread" } | { state: "off" } | { state: "error"; message: string } | { state: "ready"; names: readonly string[]; levels?: Readonly<Record<string, readonly string[]>> };

interface State {
  list: ProxyList;
  /** One more at each read: what was read of another tool's models (Codex's) may be another list now. */
  revision: number;
}

export const proxyModelsStore = createStore<State>()(() => ({ list: { state: "unread" }, revision: 0 }));
export const useProxyModels = <T,>(pick: (state: State) => T): T => useStore(proxyModelsStore, pick);

/** A command's refusal arrives as `{ kind, message }`, not as an Error. */
const refusal = (error: unknown): string =>
  typeof error === "object" && error !== null && "message" in error ? String((error as { message: unknown }).message) : errorText(error);

let reading: Promise<void> | null = null;
let last = 0;

/** Reads the list again; of two reads under way, the later one's answer stands. Never throws. */
export function loadProxyModels(): Promise<void> {
  const turn = ++last;
  asked = Date.now();
  const settle = (list: ProxyList) => {
    if (turn === last) proxyModelsStore.setState((now) => ({ list, revision: now.revision + 1 }));
  };
  const read = agentModels("claude", "")
    .then(
      (models) => settle(Array.isArray(models) && models.length > 0 ? { state: "ready", names: models.map((model) => model.id), levels: Object.fromEntries(models.map((model) => [model.id, model.efforts ?? []])) } : { state: "off" }),
      (error: unknown) => settle({ state: "error", message: refusal(error) }),
    )
    .finally(() => {
      if (reading === read) reading = null;
    });
  reading = read;
  return read;
}

/** The read under way, `ms` at most: what starts just after the app does would not know the list otherwise. */
export async function proxyModelsRead(ms: number): Promise<void> {
  if (!reading) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([reading, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer));
}

/** How long a list that could not be read is left before a picker asks again. */
const AGAIN_MS = 15_000;
let asked = 0;

/** Asks again for a list that could not be read: the proxy may have started after dummyPlane did. */
function readAgain() {
  if (proxyModelsStore.getState().list.state !== "error" || reading || Date.now() - asked < AGAIN_MS) return;
  void loadProxyModels();
}

/**
 * The effort levels the proxy honours for another maker's model, with a `[1m]` after it or not: none of them for one that
 * takes none. Undefined for Claude's own, which go by what Claude takes, and while the list does not tell.
 */
export function proxyLevels(model: string, list: ProxyList = proxyModelsStore.getState().list): readonly string[] | undefined {
  if (list.state !== "ready" || CLAUDE_MODEL_NAME.test(model)) return undefined;
  return list.levels?.[model] ?? list.levels?.[model.replace(/\[[^\]]*\]$/, "")];
}

export interface ClaudeChoice {
  model: string;
  modelLabel: string;
}

/** What `list` offers for Claude Code: the current family first, as it is without a proxy, then the others by name. */
export function claudeChoices(list: ProxyList): readonly ClaudeChoice[] {
  if (list.state !== "ready") return MODEL_CHOICES;
  const known = MODEL_CHOICES.filter((choice) => list.names.includes(choice.model));
  const others = list.names.filter((name) => !known.some((choice) => choice.model === name));
  return [...known, ...others.sort((a, b) => a.localeCompare(b)).map((model) => ({ model, modelLabel: modelLabel(model) }))];
}

/** The same, with `held`, the model something has already, first when it is not offered: a list never shows blank. */
export function useClaudeChoices(held?: string | null): readonly ClaudeChoice[] {
  const choices = claudeChoices(useProxyModels((state) => state.list));
  useEffect(readAgain, []);
  return !held || choices.some((choice) => choice.model === held) ? choices : [{ model: held, modelLabel: modelLabel(held) }, ...choices];
}

/** The proxy's names no picker of `MODEL_CHOICES` has: what the engine is told of besides (`@/engine/engine`). */
export function othersOnProxy(): string[] {
  return claudeChoices(proxyModelsStore.getState().list)
    .map((choice) => choice.model)
    .filter((model) => !MODEL_CHOICES.some((choice) => choice.model === model));
}

/** "opus", "sonnet[1m]": Claude Code's own word, which it reads as a model by itself. */
const ALIAS = /^(haiku|sonnet|opus|fable)(\[[^\]]*\])?$/i;

/**
 * Whether Claude Code can be started on `model` as things stand: false for a model the proxy does not list, and, with no
 * proxy, for another maker's; undefined when it cannot be told.
 */
export function claudeLists(model: string, list: ProxyList = proxyModelsStore.getState().list): boolean | undefined {
  if (ALIAS.test(model)) return undefined;
  if (list.state === "off") return CLAUDE_MODEL_NAME.test(model) ? undefined : false;
  if (list.state !== "ready") return undefined;
  return list.names.includes(model) || list.names.includes(model.replace(/\[[^\]]*\]$/, ""));
}

/** `routeLevel`'s `listed` for work that has no folder to read a CLI's own list in: Claude's alone is known then. */
export const claudeListed = (agent: AgentId, model: string): boolean | undefined => (agent === "claude" ? claudeLists(model) : undefined);
