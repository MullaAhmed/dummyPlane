/**
 * What the chat engine says of Claude's models, from its own catalog: which it can run, the levels each takes, and which has
 * Fast or Ultracode. Read once the engine is up (`@/engine/engine`): until then nothing is known, and nothing of it offered.
 */
import { createStore, useStore } from "zustand";
import { ANY_EFFORT_LEVELS, CLAUDE_MODEL_NAME, readEffort, type EffortLevel } from "@/mission/router";

/** What a chat's model may be told besides its level, each on or off, by the engine's own option. */
const OPTIONS = { fast: "fastMode", ultracode: "ultracode" } as const;
export type ModelSwitch = keyof typeof OPTIONS;
export type Switches = { [name in ModelSwitch]?: boolean };
export const MODEL_SWITCHES = Object.keys(OPTIONS) as readonly ModelSwitch[];

export interface EngineModel {
  model: string;
  /** Lightest first; none for a model that takes no level. */
  levels: readonly EffortLevel[];
  switches: readonly ModelSwitch[];
}

export const engineModelsStore = createStore<{ models: readonly EngineModel[] }>()(() => ({ models: [] }));
export const useEngineModels = <T,>(pick: (state: { models: readonly EngineModel[] }) => T): T => useStore(engineModelsStore, pick);

type Descriptor = { id?: unknown; type?: unknown; options?: { id?: unknown }[] };
type Said = { providers?: { driver?: unknown; models?: { slug?: unknown; capabilities?: { optionDescriptors?: Descriptor[]; optionProfileId?: string } }[] }[]; modelCapabilityProfiles?: Record<string, Descriptor[]> };

/** The Claude models in `config`, what `server.getConfig` answered, in the engine's order. One it says nothing of is left out. */
export function modelsIn(config: unknown): EngineModel[] {
  const { providers = [], modelCapabilityProfiles: profiles = {} } = (config ?? {}) as Said;
  const found = new Map<string, EngineModel>();
  for (const { driver, models = [] } of providers) {
    if (driver !== "claudeAgent") continue;
    for (const { slug, capabilities } of models) {
      const said = capabilities?.optionDescriptors ?? profiles[capabilities?.optionProfileId ?? ""];
      if (typeof slug !== "string" || !CLAUDE_MODEL_NAME.test(slug) || found.has(slug) || !said) continue;
      const offered = said.find(({ id }) => id === "effort")?.options?.map(({ id }) => readEffort(id)) ?? [];
      found.set(slug, {
        model: slug,
        levels: ANY_EFFORT_LEVELS.filter((level) => offered.includes(level)),
        switches: MODEL_SWITCHES.filter((name) => said.some(({ id, type }) => id === OPTIONS[name] && type === "boolean")),
      });
    }
  }
  return [...found.values()];
}

/** Reads them on `connection`. Never throws: a list read before stands. */
export async function readEngineModels(connection: { call: <T>(tag: string, payload: unknown) => Promise<T> }): Promise<void> {
  try {
    const models = modelsIn(await connection.call("server.getConfig", {}));
    if (models.length > 0) engineModelsStore.setState({ models });
  } catch (error) {
    console.warn("the engine's models were not read", error);
  }
}

/** `model` as the engine has it, with a `[1m]` after it or not; undefined for one it did not name. */
export function engineModel(model: string): EngineModel | undefined {
  const { models } = engineModelsStore.getState();
  return models.find((one) => one.model === model) ?? models.find((one) => one.model === model.replace(/\[[^\]]*\]$/, ""));
}

/** Those of a chat on `model`: none for one the engine did not name. */
export const switchesOf = (model: string): readonly ModelSwitch[] => engineModel(model)?.switches ?? [];

/** `chosen` as the engine takes it for `model`: nothing it is known not to have. */
export function switchOptions(model: string, chosen: Switches): { id: string; value: boolean }[] {
  const known = engineModel(model);
  return MODEL_SWITCHES.flatMap((name) => {
    const value = chosen[name];
    return value === undefined || (known && !known.switches.includes(name)) ? [] : [{ id: OPTIONS[name], value }];
  });
}

/** What a selection's options say of them: only those it names. */
export function switchesIn(options: readonly { id?: unknown; value?: unknown }[]): Switches {
  return Object.fromEntries(
    MODEL_SWITCHES.flatMap((name) => {
      const value = options.find(({ id }) => id === OPTIONS[name])?.value;
      return typeof value === "boolean" ? [[name, value]] : [];
    }),
  );
}
