import { modelRouterStore } from "@/app/modelRouterSetting";
import { effectiveRung, LEVEL_KEYS, LEVELS, type Ladders, type Level } from "@/mission/router";
import { claudeLists, proxyModelsStore, type ProxyList } from "./models";

/** Claude's model of a level as the person set it, or its default. Undefined where the level goes to another tool. */
const levelModel = (level: Level, ladders: Ladders): string | undefined => {
  const rung = effectiveRung("claude", level, ladders);
  return rung.agent === "claude" ? (rung.model ?? LEVELS[level].model) : undefined;
};

/**
 * The model a new chat starts on, where nobody chose one: `model`, or, where the person's proxy does not have it, the one
 * they set for the level it is the default of (else for medium work). As it is when that is none the proxy has: the proxy
 * says so, and the model is the person's to choose.
 */
export function startable(model: string): string {
  if (claudeLists(model) !== false) return model;
  const ladders = modelRouterStore.getState().levels;
  const level = LEVEL_KEYS.find((key) => LEVELS[key].model === model);
  const instead = [...(level ? [level] : []), "moyen" as const].map((key) => levelModel(key, ladders)).find((one) => one !== undefined && claudeLists(one) !== false);
  return instead ?? model;
}

/** The levels whose model, on Claude, the proxy does not have: what they start would be refused. None without a proxy's list. */
export function levelsMissing(ladders: Ladders, list: ProxyList = proxyModelsStore.getState().list): { level: Level; model: string }[] {
  if (list.state !== "ready") return [];
  return LEVEL_KEYS.flatMap((level) => {
    const model = levelModel(level, ladders);
    return model !== undefined && claudeLists(model, list) === false ? [{ level, model }] : [];
  });
}
