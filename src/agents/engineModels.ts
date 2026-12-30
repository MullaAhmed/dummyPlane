/**
 * What the chat engine says of Claude's models, from its own catalog: which it can run, the levels each takes, and which has
 * Fast, Ultracode, its thinking on or off, or a choice of context window. Followed once the engine is up (`@/engine/engine`): until then nothing is known, and nothing of it offered.
 */
import { createStore, useStore } from "zustand";
import type { EngineConnection } from "@/engine/connection";
import { ANY_EFFORT_LEVELS, CLAUDE_MODEL_NAME, modelLabel, readEffort, settingsModelId, type EffortLevel } from "@/mission/router";

/**
 * The engine's list gives these Fast, yet no fast request goes out for them, where one does for Fable 5.2, Opus 5.5, 5 and 4.8:
 * seen at the model's own call, engine 0.1.16 with Claude Code 2.1.358 (2026-12-30). A switch there would do nothing.
 */
const FAST_NEVER_SENT: ReadonlySet<string> = new Set(["claude-opus-4-7", "claude-opus-4-6", "claude-opus-4-5"]);

/** What a chat's model may be told besides its level, by the engine's own option: some on or off, and one of its context windows. */
const OPTIONS = { fast: "fastMode", ultracode: "ultracode", thinking: "thinking", contextWindow: "contextWindow" } as const;
/** `thinking`: of a model that takes no level (Haiku 4.5), where it stands in the levels' place. */
export const MODEL_SWITCHES = ["fast", "ultracode", "thinking"] as const;
export type ModelSwitch = (typeof MODEL_SWITCHES)[number];
export type Switches = { [name in ModelSwitch]?: boolean } & { contextWindow?: string };
export type SwitchName = keyof Switches;
export const SWITCH_NAMES = Object.keys(OPTIONS) as readonly SwitchName[];
/** One a model can hold, "200k" or "1M". `usual`: the one it has with none picked. */
export interface ContextWindow {
  id: string;
  name: string;
  usual?: true;
}

export interface EngineModel {
  model: string;
  /** What else the engine takes for it: "opus", for the newest Opus it knows. */
  aliases?: readonly string[];
  /** Lightest first; none for a model that takes no level. */
  levels: readonly EffortLevel[];
  switches: readonly ModelSwitch[];
  /** Only for a model with more than one. */
  windows?: readonly ContextWindow[];
}

export const engineModelsStore = createStore<{ models: readonly EngineModel[] }>()(() => ({ models: [] }));
export const useEngineModels = <T,>(pick: (state: { models: readonly EngineModel[] }) => T): T => useStore(engineModelsStore, pick);

type Descriptor = { id?: unknown; type?: unknown; options?: { id?: unknown; label?: unknown; isDefault?: unknown }[] };
type Said = { providers?: { driver?: unknown; checkedAt?: unknown; models?: { slug?: unknown; aliases?: unknown; capabilities?: { optionDescriptors?: Descriptor[]; optionProfileId?: string } }[] }[]; modelCapabilityProfiles?: Record<string, Descriptor[]> };

/**
 * The Claude models in `config`, what `server.getConfig` answered, in the engine's order. One it says nothing of is left out.
 * Each instance has the list of when the engine last looked at it, and the first was looked at before the engine had fetched
 * its newest: a model is what the instance looked at last says of it.
 */
export function modelsIn(config: unknown): EngineModel[] {
  const { providers = [], modelCapabilityProfiles: profiles = {} } = (config ?? {}) as Said;
  const found = new Map<string, EngineModel>();
  const checked = ({ checkedAt }: (typeof providers)[number]) => (typeof checkedAt === "string" ? checkedAt : "");
  for (const { driver, models = [] } of [...providers].sort((a, b) => checked(b).localeCompare(checked(a)))) {
    if (driver !== "claudeAgent") continue;
    for (const { slug, aliases, capabilities } of models) {
      const said = capabilities?.optionDescriptors ?? profiles[capabilities?.optionProfileId ?? ""];
      if (typeof slug !== "string" || !CLAUDE_MODEL_NAME.test(slug) || found.has(slug) || !said) continue;
      const offered = said.find(({ id }) => id === "effort")?.options?.map(({ id }) => readEffort(id)) ?? [];
      const windows = (said.find(({ id }) => id === OPTIONS.contextWindow)?.options ?? []).flatMap(({ id, label, isDefault }): ContextWindow[] =>
        typeof id === "string" ? [{ id, name: typeof label === "string" ? label : id, ...(isDefault === true ? { usual: true } : {}) }] : [],
      );
      found.set(slug, {
        model: slug,
        ...(Array.isArray(aliases) ? { aliases: aliases.filter((one): one is string => typeof one === "string") } : {}),
        levels: ANY_EFFORT_LEVELS.filter((level) => offered.includes(level)),
        switches: MODEL_SWITCHES.filter((name) => said.some(({ id, type }) => id === OPTIONS[name] && type === "boolean") && !(name === "fast" && FAST_NEVER_SENT.has(slug))),
        ...(windows.length > 1 ? { windows } : {}),
      });
    }
  }
  return [...found.values()];
}

/** A list read before stands where `config` has none. */
function take(config: unknown) {
  const models = modelsIn(config);
  if (models.length > 0 && JSON.stringify(models) !== JSON.stringify(engineModelsStore.getState().models)) engineModelsStore.setState({ models });
}

/** Follows them on `connection` until it closes: they change as the engine fetches its list, and with each new instance. Never throws. */
export function followEngineModels(connection: Pick<EngineConnection, "call" | "stream" | "closed">): void {
  const failed = (error: unknown) => void (connection.closed || console.warn("the engine's models were not read", error));
  const stream = connection.stream("subscribeServerConfig", { omitKeybindings: true }, (value) => {
    const { config, payload } = (value ?? {}) as { config?: unknown; payload?: { providers?: { models?: unknown }[] } };
    if (config) take(config);
    // A change comes with what changed alone: the whole is asked for, when models are part of it.
    else if (payload?.providers?.some(({ models }) => models)) connection.call("server.getConfig", {}).then(take).catch(failed);
  });
  stream.done.catch(failed);
}

/** The context window a model's name says itself, by the engine's id for it: "1m" for "opus[1m]". */
export const windowInName = (model: string): string | undefined => /\[(\d+[km])\]$/i.exec(model)?.[1].toLowerCase();

/**
 * The model that runs for `model`, by its id: for an alias ("opus", "opus[1m]") the one the engine's own list gives it to, as
 * the engine itself looks it up; before that list is read, the family's newest one the app knows.
 */
export function runsAs(model: string): string {
  const bare = model.replace(/\[[^\]]*\]$/, "");
  const { models } = engineModelsStore.getState();
  const found = models.find((one) => one.model === bare) ?? models.find(({ aliases }) => aliases?.some((alias) => alias.toLowerCase() === bare.toLowerCase()));
  return found?.model ?? settingsModelId(bare);
}

/**
 * The models that hold 1M whatever their name says: with "[1m]" after it or without, Claude Code 2.1.358 makes the same call and
 * reckons with the same window (each seen on 2026-12-30). Opus 4.5 and Haiku 4.5 are none of them: the name alone gives them 1M.
 */
const ALWAYS_1M: ReadonlySet<string> = new Set([
  ...["claude-opus-5-6", "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7"],
  ...["claude-sonnet-5-6", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5"],
  ...["claude-fable-5-2", "claude-fable-5-1", "claude-fable-5"],
]);

/**
 * `model` as the engine is told of it. Its list has no name with a window in it, so for "opus[1m]" it drops Fast, Ultracode and
 * a picked window before it calls the model (seen at the call, engine 0.1.16): it is told "opus", and of a model with a choice
 * of windows the one named besides. A name for which that would be another call, or that the list does not say, stays as it is.
 */
export function toldAs(model: string): { model: string; contextWindow?: string } {
  const size = windowInName(model);
  const id = size && runsAs(model);
  const known = engineModelsStore.getState().models.find((one) => one.model === id);
  if (!known) return { model };
  const bare = model.replace(/\[[^\]]*\]$/, "");
  if (known.windows?.some((one) => one.id === size)) return { model: bare, contextWindow: size };
  return size === "1m" && ALWAYS_1M.has(known.model) ? { model: bare } : { model };
}

/**
 * `model` as the engine has it, an alias too; undefined for one it did not name. A name whose window stays in it (`toldAs`) takes
 * a level and nothing else; one with a choice of windows has the one it names as its usual.
 */
export function engineModel(model: string): EngineModel | undefined {
  const { models } = engineModelsStore.getState();
  const named = models.find((one) => one.model === model);
  if (named) return named;
  const id = runsAs(model);
  const known = models.find((one) => one.model === id);
  if (!known || !windowInName(model)) return known;
  const told = toldAs(model);
  if (told.model === model) return { model: known.model, levels: known.levels, switches: [] };
  return told.contextWindow ? { ...known, windows: known.windows?.map(({ usual: _usual, ...one }) => (one.id === told.contextWindow ? { ...one, usual: true } : one)) } : known;
}

/** The window `model` names, where no row of windows says it. */
const sizeToSay = (model: string): string | undefined => (engineModel(model)?.windows ? undefined : windowInName(model));

/** `model` as every picker names it, by what runs: "Opus 5.6" for "opus", "Opus 5.6 · 1M" for "opus[1m]". */
export function runsLabel(model: string): string {
  const size = sizeToSay(model);
  return modelLabel(runsAs(model)) + (size ? ` · ${size.toUpperCase()}` : "");
}

/** The row of a picker's list that stands for `model`: an alias has none of its own. */
export const listedAs = (model: string): string => (sizeToSay(model) ? model : runsAs(model));

/** Those of a chat on `model`: none for one the engine did not name. */
export const switchesOf = (model: string): readonly ModelSwitch[] => engineModel(model)?.switches ?? [];

/** Whether `name` is on where `chosen` was picked, or nothing: a model that can think does, until it is told not to. */
export const switchOn = (name: ModelSwitch, chosen: boolean | undefined): boolean => chosen ?? name === "thinking";

/** The context windows a chat on `model` can be given; none where there is no choice. */
export const windowsOf = (model: string): readonly ContextWindow[] => engineModel(model)?.windows ?? [];

/** The one of `windows` a chat runs with: the one `chosen`, else the usual. */
export const windowNow = (windows: readonly ContextWindow[], chosen?: string): string | undefined =>
  (windows.find(({ id }) => id === chosen) ?? windows.find(({ usual }) => usual) ?? windows[0])?.id;

/** Whether `known` can be told `name` at all. */
export const takesSwitch = (known: EngineModel, name: SwitchName): boolean => (name === "contextWindow" ? Boolean(known.windows) : known.switches.includes(name));

/** `chosen` as the engine takes it for `model`, with the window its name says where none was picked: nothing it is known not to have. */
export function switchOptions(model: string, chosen: Switches): { id: string; value: boolean | string }[] {
  const known = engineModel(model);
  return SWITCH_NAMES.flatMap((name) => {
    const value = chosen[name] ?? (name === "contextWindow" ? toldAs(model).contextWindow : undefined);
    // Before the engine's list is read it decides, but for a Fast known to come to nothing.
    const has = known ? takesSwitch(known, name) && (name !== "contextWindow" || known.windows!.some(({ id }) => id === value)) : !(name === "fast" && FAST_NEVER_SENT.has(runsAs(model)));
    return value === undefined || !has ? [] : [{ id: OPTIONS[name], value }];
  });
}

/** What a selection's options say of them: only those it names. */
export function switchesIn(options: readonly { id?: unknown; value?: unknown }[]): Switches {
  return Object.fromEntries(
    SWITCH_NAMES.flatMap((name) => {
      const value = options.find(({ id }) => id === OPTIONS[name])?.value;
      return typeof value === (name === "contextWindow" ? "string" : "boolean") ? [[name, value]] : [];
    }),
  );
}
