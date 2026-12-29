import { subagentSettingsStore } from "@/app/subagentSettings";
import { agentModels, type ModelChoice } from "@/ipc/agentModels";
import type { ClaudeLaunchDefaults } from "@/ipc/claudeExtensions";
import type { AgentId } from "@/ipc/pty";
import { ANY_EFFORT_LEVELS, CLAUDE_MODEL_NAME, EFFORT_LEVELS, MODEL_CHOICES, readEffort, type EffortLevel } from "@/mission/router";
import { proxyLevels } from "@/modelProxy/models";
import { engineModel } from "./engineModels";
import { errorText } from "@/lib/format";
import type { TerminalPayload } from "@/nodes/types";
import { claudeLists } from "@/modelProxy/models";
import { can } from "./capabilities";

/**
 * The models a CLI offers, as the edit panel reads them: on their way, refused with one line, here, or none listed (an
 * answer with no model in it names nothing to choose: the panel takes a typed name, as for a CLI that lists none).
 */
export type ModelsRead = { state: "loading" } | { state: "error"; message: string } | { state: "none" } | { state: "ready"; models: ModelChoice[] };

/** The effort levels of a CLI's model list, lightest first: the chosen model's, else the ones every model takes (its own pick is one of them). */
export function levelsOf(models: readonly ModelChoice[], model: string | undefined): EffortLevel[] {
  const known = (choice: ModelChoice) => choice.efforts.map(readEffort).filter((level): level is EffortLevel => level !== undefined);
  const chosen = model ? models.find((choice) => choice.id === model) : undefined;
  const sets = chosen ? [known(chosen)] : models.map(known);
  return sets.length === 0 ? [] : ANY_EFFORT_LEVELS.filter((level) => sets.every((set) => set.includes(level)));
}

/**
 * The levels the Effort row offers: Claude's five where the CLI lists no models (`read` null), and for one that does, the
 * chosen model's, none while the list is on its way, refused or empty (the row is then a line, or gone).
 */
export function effortLevelsShown(read: ModelsRead | null, model: string | undefined, withUltra: boolean = true): readonly EffortLevel[] {
  const levels = read === null ? (model ? claudeLevels(model) : EFFORT_LEVELS) : read.state === "ready" ? levelsOf(read.models, model) : [];
  return withUltra ? levels : levels.filter((level) => level !== "ultra");
}

/**
 * Whether a terminal's Codex has its own sub-agents off (`-c agents.enabled=false`): a Fleet's and a Manager's always
 * does, so that spawn_agent's terminals are the team, and any other session's does while sub-agents open as terminals
 * (Settings > Agents, on by default). Codex's `ultra` hands the work to those sub-agents, so it is never offered where
 * they are off nor sent: the Edit panel's slider leaves it out and the launch drops it (Rust refuses it as well).
 * `terminals`: that setting, as the caller reads it.
 */
export const ownAgentsOff = (payload: Pick<TerminalPayload, "agent" | "role">, terminals: boolean = subagentSettingsStore.getState().terminals): boolean =>
  payload.agent === "codex" && (payload.role !== undefined || terminals);

/** How long a read of a CLI's models is believed: as long as the CLI's own list is kept (`agents::models`). */
const KEPT_MS = 10 * 60 * 1000;
const seen = new Map<string, { at: number; read: ModelsRead }>();
/** A CLI that names its models from a list it reads (Codex's catalog): Claude's are built in, and its levels are fixed. */
export const listsModels = (agent: AgentId): boolean => agent !== "claude" && can(agent, "modelList");
const keyOf = (agent: AgentId, cwd: string) => `${agent}\n${cwd}`;

/** A read that has settled (the panel's, or a launch's): the launch tells from it which level the row shows. */
export function noteModels(agent: AgentId, cwd: string, read: ModelsRead) {
  if (read.state !== "loading") seen.set(keyOf(agent, cwd), { at: Date.now(), read });
}

/** Drops what was read: the person's model proxy was changed, and what a CLI offers with it. */
export const forgetModels = () => seen.clear();

const modelsSeen = (agent: AgentId, cwd: string): ModelsRead | undefined => {
  const kept = seen.get(keyOf(agent, cwd));
  return kept && Date.now() - kept.at < KEPT_MS ? kept.read : undefined;
};

const refusal = (error: unknown): string =>
  typeof error === "object" && error !== null && "message" in error ? String((error as { message: unknown }).message) : errorText(error);

/**
 * Whether `agent` still lists `model` in `cwd`, from the list last read there (`noteModels`): false only when a list was
 * read and leaves it out; undefined when none was, or the CLI lists none. Claude's are built in, or the person's model
 * proxy's (`@/modelProxy/models`), wherever it works. The model router
 * reads it (`@/mission/router` routeLevel listed), so a level whose model the CLI dropped falls back, and says so.
 */
export function listedNow(agent: AgentId, cwd: string, model: string): boolean | undefined {
  if (agent === "claude") return claudeLists(model);
  if (!listsModels(agent)) return undefined;
  const read = modelsSeen(agent, cwd);
  return read?.state === "ready" ? read.models.some((choice) => choice.id === model) : undefined;
}

/**
 * Reads the models of `agent` in `cwd` when no list was read there lately, within `ms`: what `listedNow` then answers.
 * A read that takes longer goes on and is kept when it comes; the caller goes on meanwhile, the model taken on trust.
 */
export async function warmModels(agent: AgentId, cwd: string, ms: number): Promise<void> {
  if (!listsModels(agent) || modelsSeen(agent, cwd) || ms <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = agentModels(agent, cwd).then(
    (models): ModelsRead => (Array.isArray(models) && models.length > 0 ? { state: "ready", models } : { state: "none" }),
    (error: unknown): ModelsRead => ({ state: "error", message: refusal(error) }),
  );
  const kept = read.then((settled) => noteModels(agent, cwd, settled));
  await Promise.race([kept, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer));
}

/** Reads the models of a terminal's CLI before a launch that carries an effort, so that `effortTaken` has what the row would show. */
export async function readModelsForLaunch(payload: TerminalPayload): Promise<void> {
  const { agent, cwd } = payload;
  if (!payload.effort || !listsModels(agent) || modelsSeen(agent, cwd)) return;
  const read = await agentModels(agent, cwd).then(
    (models): ModelsRead => (Array.isArray(models) && models.length > 0 ? { state: "ready", models } : { state: "none" }),
    (error: unknown): ModelsRead => ({ state: "error", message: refusal(error) }),
  );
  noteModels(agent, cwd, read);
}

/**
 * The effort a launch of `payload` takes: the stored one, only while the panel's Effort row would show it. A CLI that
 * lists its models shows the levels of the model chosen: a list that could not be read, or a model that takes no such level,
 * leaves the row hidden, and the level stored from before goes unsent (and stays stored). One that was never read this
 * run is the choice made while the row showed.
 */
export function effortTaken(payload: TerminalPayload): EffortLevel | undefined {
  const { agent, effort } = payload;
  if (!effort || !can(agent, "effort")) return undefined;
  if (effort === "ultra" && ownAgentsOff(payload)) return undefined;
  if (!listsModels(agent)) return agent === "claude" && payload.model ? fitEffort(payload.model, effort) : effort;
  const read = modelsSeen(agent, payload.cwd);
  return read === undefined || effortLevelsShown(read, payload.model, !ownAgentsOff(payload)).includes(effort) ? effort : undefined;
}

const CLAUDE_LEVELS: readonly EffortLevel[] = EFFORT_LEVELS;

/**
 * The levels that hold for `model` on Claude Code: those the engine's own list gives it, else Claude's five, but none for
 * Haiku 4.5, the one model of the engine's that drops what it is sent, and for another maker's what the person's proxy honours.
 */
function claudeLevels(model: string): readonly EffortLevel[] {
  if (/haiku-4/.test(model)) return [];
  const stated = proxyLevels(model) ?? engineModel(model)?.levels;
  return stated ? CLAUDE_LEVELS.filter((level) => stated.includes(level)) : CLAUDE_LEVELS;
}

export const takesEffort = (model: string): boolean => claudeLevels(model).length > 0;

/**
 * What `effort` comes to on `model`: itself where the model takes it, else the highest it takes below it (what the proxy
 * does with one above), else its lowest. Undefined for a model that takes none: none is shown, and none sent.
 */
export function fitEffort<T extends string>(model: string, effort: T): T | EffortLevel | undefined {
  const held = claudeLevels(model);
  if (held.length === 0) return undefined;
  const asked = readEffort(effort);
  // A word that is no level of dummyPlane's (`ultrathink`) is the engine's to read.
  if (!asked || held.includes(asked)) return effort;
  const below = held.filter((level) => ANY_EFFORT_LEVELS.indexOf(level) < ANY_EFFORT_LEVELS.indexOf(asked));
  return below.at(-1) ?? held[0];
}

/** A Claude model id's version, to tell the newer of two of one family: `claude-fable-5-2` is 5 then 2. */
const versionOf = (model: string): [number, number] => {
  const id = /-(\d+)-(\d+)$/.exec(model);
  return id ? [Number(id[1]), Number(id[2])] : [0, 0];
};

/** A model as Claude's settings name it, as the id its own settings are kept under: an id as it is, an alias ("opus", "opus[1m]") as its family's newest model. */
export function settingsModelId(name: string): string {
  const bare = name.replace(/\[[^\]]*\]$/, "");
  if (bare.startsWith("claude-")) return bare;
  const family = MODEL_CHOICES.map((choice) => choice.model).filter((model) => model.startsWith(`claude-${bare.toLowerCase()}-`));
  const newest = family.reduce<string | undefined>((best, model) => {
    if (!best) return model;
    const [a, b] = [versionOf(best), versionOf(model)];
    return b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? model : best;
  }, undefined);
  return newest ?? bare;
}

/** The models whose own default in the engine is not medium (t3's model manifest): every other one's is. */
const DEFAULTS_ABOVE_MEDIUM: Readonly<Record<string, EffortLevel>> = {
  "claude-sonnet-5-5": "high",
  "claude-opus-5": "high",
  "claude-opus-4-8": "high",
  "claude-opus-4-7": "xhigh",
  "claude-opus-4-6": "high",
  "claude-opus-4-5": "high",
  "claude-sonnet-5": "high",
  "claude-sonnet-4-6": "high",
};

/**
 * The level the engine itself runs `model` at when told none: what a chat gets when the person's settings name none, so
 * that saying it changes nobody's cost.
 */
export const engineEffort = (model: string): EffortLevel =>
  // Another maker's, through the proxy: told none, Claude Code itself says high.
  CLAUDE_MODEL_NAME.test(model) ? (DEFAULTS_ABOVE_MEDIUM[settingsModelId(model)] ?? "medium") : (fitEffort(model, "high") ?? "high");

/** The level Claude's settings give a session on `model` (none named: the model they give): that model's own, else the one for every model. */
export function settingsEffort(defaults: ClaudeLaunchDefaults | undefined, model: string | undefined): EffortLevel | undefined {
  const name = model ?? defaults?.model;
  const own = name ? (defaults?.modelEfforts?.[name] ?? defaults?.modelEfforts?.[settingsModelId(name)]) : undefined;
  return readEffort(own ?? defaults?.effort);
}
