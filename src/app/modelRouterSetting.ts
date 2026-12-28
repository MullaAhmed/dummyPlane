import { toastError } from "@/lib/errorToast";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, keepSettingAside, setSetting } from "@/ipc/db";
import { modelProxyLevels } from "@/ipc/modelProxy";
import { claudeLists, proxyModelsStore } from "@/modelProxy/models";
import { modelProxyStore } from "@/modelProxy/store";
import { LEVEL_KEYS, readLadders, readModelFor, withRung, writtenLadders, type Ladders, type LadderCli, type Level, type MappedCli, type Rung } from "@/mission/router";
import { appMessages } from "./messages";

const ON_KEY = "agents.modelRouter";
const LEVELS_KEY = "agents.modelRouterLevels";

/**
 * The ladders until the user sets a rung: Claude's levels are LEVELS' (`@/mission/router` ladderDefault), and every
 * other CLI follows them (`effectiveRung`). Empty: the only Codex id this codebase names (`gpt-5.6-luna`, in tests) is what Codex showed on its own
 * screen, its default, never a level's choice; prefilling it would pin every Codex sub-agent to it and route nothing.
 */
export const DEFAULT_CLI_LEVELS: Ladders = {};

interface ModelRouterSetting {
  /**
   * "Model router": on, every agent's sub-agents, hand_off tasks and mission team agents take the model of their
   * level, with no switch turned on anywhere; a terminal's or a Fleet's switch set off vetoes it for that node and
   * all it spawns (`@/mission/routerState`). Off, only a switch set on routes, as before the setting existed.
   */
  on: boolean;
  /** Each CLI's ladder: the agent and model each level picks for work on that CLI (`@/mission/router` routeLevel). */
  levels: Ladders;
}

export const modelRouterStore = createStore<ModelRouterSetting>()(() => ({ on: true, levels: DEFAULT_CLI_LEVELS }));
export const useModelRouter = <T,>(selector: (s: ModelRouterSetting) => T) => useStore(modelRouterStore, selector);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * How much of a saved map `readLadders` leaves out: nothing, some of its rungs (a model no command line would take, an
 * agent, a level or a CLI nobody knows), or all of them. What it leaves out is lost at the next save, unless its text
 * is kept. A map v0.7.0 saved (`{ codex: { faible: "gpt-mini" } }`) is read whole.
 */
export function levelsLeftOut(raw: unknown): "none" | "some" | "all" {
  if (raw === null || raw === undefined) return "none";
  if (typeof raw !== "object" || Array.isArray(raw)) return "all";
  const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  const held = Object.values(raw).reduce<number>((n, stored) => n + (isMap(stored) ? Object.keys(stored).length : 1), 0);
  const kept = Object.values(readLadders(raw)).reduce((n, rungs) => n + Object.keys(rungs ?? {}).length, 0);
  return kept === held ? "none" : kept === 0 ? "all" : "some";
}

/** At boot. An unreadable setting keeps the defaults: on, every ladder at its defaults. */
export async function loadModelRouter() {
  try {
    const [on, levels] = await Promise.all([getSetting<unknown>(ON_KEY), getSetting<unknown>(LEVELS_KEY)]);
    modelRouterStore.setState({ on: on !== false });
    // Before the map is read into the store, or saved: what is left out is lost at the next save. A failed keep stops
    // the read of the map, as a failed read does: the defaults stay.
    const leftOut = levelsLeftOut(levels);
    if (leftOut !== "none") await keepSettingAside(LEVELS_KEY, leftOut === "some");
    modelRouterStore.setState({ levels: levels === null || levels === undefined ? DEFAULT_CLI_LEVELS : readLadders(levels) });
  } catch (error) {
    console.warn(`model router settings: ${message(error)}`);
  }
}

const saved = (key: string, value: unknown) =>
  setSetting(key, value).catch((error: unknown) => toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow }));

export async function setModelRouterOn(on: boolean) {
  modelRouterStore.setState({ on });
  await saved(ON_KEY, on);
}

/** Saves `ladders` as the setting's text (`@/mission/router` writtenLadders: the v0.7.0 form where it holds). */
async function saveLadders(levels: Ladders) {
  modelRouterStore.setState({ levels });
  await saved(LEVELS_KEY, writtenLadders(levels));
  if (modelProxyStore.getState().proxy?.on) void modelProxyLevels().catch((error: unknown) => console.warn(`the model proxy does not follow the levels: ${message(error)}`));
}

/**
 * The rung of `level` on `ladder`: the agent the level sends work to and its model (none: that agent's default). None,
 * or a rung that only says Claude's default, clears it. A model the agent's command line would refuse is not kept, nor
 * another maker's for Claude while no model proxy has it: false, and nothing changes.
 */
export async function setRung(ladder: LadderCli, level: Level, rung: Rung | undefined): Promise<boolean> {
  const model = rung?.model === undefined ? undefined : readModelFor(rung.agent, rung.model);
  if (rung?.model !== undefined && rung.model.trim() !== "" && !model) return false;
  if (rung?.agent === "claude" && model && proxyModelsStore.getState().list.state === "off" && claudeLists(model) === false) return false;
  await saveLadders(withRung(modelRouterStore.getState().levels, ladder, level, rung && { agent: rung.agent, ...(model ? { model } : {}) }));
  return true;
}

/**
 * The model `level` picks on `cli`, as typed for that CLI on its own ladder: empty is that CLI's own default. A model its command line would refuse is not kept: false, and nothing changes.
 */
export async function setCliLevel(cli: MappedCli, level: Level, raw: string): Promise<boolean> {
  return setRung(cli, level, { agent: cli, model: raw });
}

/**
 * `cli`'s own models in place of the shared ones (on: each level its own default, to be changed), or the shared ones
 * again (off). Off answers the ladder it took away, for an Undo (`restoreLadder`).
 */
export async function setOwnLadder(cli: MappedCli, on: boolean): Promise<Ladders[MappedCli]> {
  const levels = { ...modelRouterStore.getState().levels };
  const old = levels[cli];
  if (on) levels[cli] = Object.fromEntries(LEVEL_KEYS.map((level) => [level, { agent: cli }]));
  else delete levels[cli];
  await saveLadders(levels);
  return old;
}

/** The Undo of `setOwnLadder(cli, false)`. */
export async function restoreLadder(cli: MappedCli, ladder: Ladders[MappedCli]) {
  if (ladder) await saveLadders({ ...modelRouterStore.getState().levels, [cli]: ladder });
}
