import { modelRouterStore } from "@/app/modelRouterSetting";
import { messages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { agentMessages } from "@/mcp/messages";
import { outLevel } from "@/mcp/protocol";
import { effectiveRung, hasOwnLadder, ladderDefault, LADDER_CLIS, LEVEL_KEYS, modelLabel, routeLevel, type Ladders, type LadderCli, type Level, type Routed, type RouteOptions } from "@/mission/router";
import { routerAt } from "@/mission/routerState";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { AGENTS } from "./catalog";
import { listedNow, warmModels } from "./modelEfforts";

/**
 * The model of a sub-agent spawn_agent opens, the model router's say included. spawn_agent once knew only a model
 * named: with a Fleet's router on, a sub-agent the Fleet opened ran the model the Fleet named or the user's own
 * default, whatever its task's difficulty. A router now routes every sub-agent opened under it, as a mission's
 * router routes a team agent, and it is on everywhere unless Settings or a switch turns it off.
 */

/**
 * What a sub-agent's work is, as spawn_agent's optional `kind` says it: `plan` (planning, design, hard debugging, a
 * decision) or routine work, `write` (writing files from a settled plan, mechanical edits, boilerplate) and `verify`
 * (running tests and reading them, lint and format, search sweeps, a verification pass). A router whose agents rated
 * the whole task put a costly model on all of it, the typing and the checking included: routine work is held to
 * `ROUTINE_MAX`, so the costly levels go to thinking.
 */
export const WORK_KINDS = ["plan", "write", "verify"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** A kind as spawn_agent sent it, case aside; undefined for anything else. */
export function readWorkKind(raw: unknown): WorkKind | undefined {
  const folded = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return WORK_KINDS.find((kind) => kind === folded);
}

/** The highest level routine work (`write`, `verify`) opens at. */
export const ROUTINE_MAX: Level = "moyen";

/** The levels whose models spend the most: what a router keeps for planning and the hard decisions. */
export const COSTLY_LEVELS: readonly Level[] = ["eleve", "extreme"];

/**
 * The level a sub-agent opens at once its kind is read: routine work (`write`, `verify`) given a costly level is lowered
 * to `ROUTINE_MAX`, and `lowered` says from which. `plan`, no kind, or a level already at or below medium keep the level
 * as given; no level stays none (the router's medium). Read before the router and the ad-hoc gate, so both see it.
 */
export function routineLevel(level: Level | undefined, kind: WorkKind | undefined): { level?: Level; lowered?: Level } {
  if (!level || (kind !== "write" && kind !== "verify") || !COSTLY_LEVELS.includes(level)) return { level };
  return { level: ROUTINE_MAX, lowered: level };
}

/** Why a level picked no model: the router is off (at a node's switch, or in Settings), or the CLI has none for it. */
export type Unrouted = { off: true; at?: string } | { off?: undefined; cli: AgentId };

/**
 * Why a level picked no model, as `callerId` reads it: its own switch, the switch of the node above it (or of the
 * Fleet its task goes to) by name, Settings, or a CLI with no model for the level.
 */
export function unroutedText(why: Unrouted, level: Level, callerId: string): string {
  const u = messages(agentMessages).unrouted;
  if (!why.off) return u.noModel(AGENTS[why.cli].label, outLevel(level));
  if (why.at === undefined) return u.settings;
  return why.at === callerId ? u.here : u.at(nodeNameOf(nodesStore.getState().nodes[why.at]) || "an agent above you");
}

/** What the sub-agent starts on, and what its spawner should hear about it. */
export interface SpawnModel {
  /** The CLI it opens on: its spawner's sub-agents' (`@/agents/spawn` childAgentFor), or another agent its level sends it to. */
  agent: AgentId;
  /** Its model; none: its CLI's own default. */
  model?: string;
  /** The level that chose the model, when a router did. */
  level?: Level;
  /** The router took medium for want of a level. */
  defaulted?: true;
  /** A model named beside a level, which the router set aside (and always one named for a sub-agent the level sent to another CLI). */
  dropped?: string;
  /** A level (given, or medium for want of one) that chose nothing, and why. */
  unused?: { level: Level; why: Unrouted };
  /** The rung its level names, not taken, and why (`@/mission/router` routeLevel): it opened on its spawner's CLI instead. */
  fell?: NonNullable<Routed["fell"]> & { level: Level };
  /** Refused: a model named with no level while a router is on, for a Claude sub-agent. Nothing opens. */
  needsLevel?: string;
}

/**
 * Under a router (`@/mission/routerState` routerAt: the nearest switch set at the spawner or above it, else
 * Settings), the level chooses the sub-agent's agent and model from the ladder of `child`, the CLI its spawner's
 * sub-agents run (`@/mission/router` routeLevel, the one resolver a mission's team reads too): a level may send it to
 * another agent the user set in Settings, unless `options` keeps it on `child` (a preset's kit is Claude's) or that agent
 * cannot run it here. The level wins over a model named beside it; medium with neither, as hand_off's task. A model named
 * is never carried to another CLI: a Claude name never reaches Codex. For a Claude sub-agent, a model named with no level
 * is refused: letting it stand keeps every sub-agent on the model its spawner is used to naming, which is what the
 * router is there to end, and dropping it for medium would open a terminal on a model nobody chose. Which models the
 * levels reach is the user's ladder; the way around it is the user's switch. Another CLI keeps a model named with no
 * level, and one named beside a level its ladder leaves to its own default. With no router: the model named, else none.
 */
export function spawnModel(parentId: string, child: AgentId, asked: { model?: string; level?: Level }, options: RouteOptions = {}): SpawnModel {
  const named = asked.model || undefined;
  const router = routerAt(nodesStore.getState().nodes, parentId);
  if (!router.on) return { agent: child, model: named, ...(asked.level ? { unused: { level: asked.level, why: { off: true, at: router.at } } } : {}) };
  if (!asked.level && named) return child === "claude" ? { agent: child, needsLevel: named } : { agent: child, model: named };
  const level = asked.level ?? "moyen";
  const defaulted = asked.level ? {} : { defaulted: true as const };
  const routed = routeLevel(child, level, modelRouterStore.getState().levels, options);
  const fell = routed.fell ? { fell: { ...routed.fell, level } } : {};
  if (routed.agent !== child) return { agent: routed.agent, model: routed.model, level, ...defaulted, ...(named ? { dropped: named } : {}) };
  // Fallen back to a CLI with no model of its own for the level: the rung's fall says it, not "no model for that level".
  if (!routed.model) return { agent: child, model: named, ...defaulted, ...(routed.fell ? fell : { unused: { level, why: { cli: child } } }) };
  return { agent: child, model: routed.model, level, ...defaulted, ...fell, ...(named ? { dropped: named } : {}) };
}

/**
 * Before `spawnModel`, for a spawn about to open in `cwd`: the list of models of the agent the level's rung names is
 * read, when not read lately and while the router is on, so a model that CLI no longer lists falls back
 * (`listedNow`). Within `ms`; past it, the model is taken on trust.
 */
export async function warmRoute(parentId: string, child: AgentId, level: Level | undefined, cwd: string, ms: number): Promise<void> {
  if (!routerAt(nodesStore.getState().nodes, parentId).on) return;
  // A CLI with no ladder takes no model: its list, if any, is read for nothing and changes nothing.
  await warmModels(effectiveRung(child as LadderCli, level ?? "moyen", modelRouterStore.getState().levels).agent, cwd, ms);
}

/** `routeLevel`'s `listed`, for work in `cwd`: from the lists read there (`listedNow`). */
export const listedIn =
  (cwd: string) =>
  (agent: AgentId, model: string): boolean | undefined =>
    listedNow(agent, cwd, model);

const r = () => messages(agentMessages).ladders;

/** What a model is called in a ladder's text: its label, or that agent's own default. */
const runsText = (agent: AgentId, model: string | undefined) => (model ? modelLabel(model) : messages(agentMessages).spawn.runsDefault(AGENTS[agent].label));

/**
 * A ladder as a sentence's tail, from the live setting: "low Haiku 5.5, medium Sonnet 5.6, high Opus 5.6, extreme
 * gpt-5.6-sol on Codex". Built each time it is read, never once at load: the user edits the ladders.
 */
export function ladderText(cli: LadderCli, ladders: Ladders = modelRouterStore.getState().levels): string {
  return LEVEL_KEYS.map((level) => {
    const rung = effectiveRung(cli, level, ladders);
    const agent = rung.agent;
    const model = rung.model ?? ladderDefault(agent, level);
    if (agent === cli) return `${outLevel(level)} ${model ? modelLabel(model) : r().ownDefault}`;
    return `${outLevel(level)} ${model ? r().onAgent(modelLabel(model), AGENTS[agent].label) : r().agentDefault(AGENTS[agent].label)}`;
  }).join(", ");
}

/**
 * What the tools say a level does, from the live setting: Claude's ladder, every other ladder the user set, and how the
 * other CLIs follow Claude's. Read when the tools are listed and when a refusal is written.
 */
export function routerLevels(ladders: Ladders = modelRouterStore.getState().levels): string {
  const set = LADDER_CLIS.filter((cli) => cli === "claude" || hasOwnLadder(cli, ladders));
  return [...set.map((cli) => r().ladder(AGENTS[cli].label, ladderText(cli, ladders))), r().otherCli].join("; ");
}

/**
 * Why a level's rung was not taken, in an answer: the rung's agent and model, why, and what the work runs instead.
 * `from`: the CLI it stays on; `model`: the model it runs there (none: that CLI's own); `team`: a mission's team agent
 * (it keeps its Fleet's CLI), else a sub-agent (a preset's keeps Claude).
 */
export function fellText(fell: NonNullable<Routed["fell"]>, level: Level, from: AgentId, model: string | undefined, team = false): string {
  const to = AGENTS[fell.rung.agent].label;
  const runs = runsText(from, model);
  if (fell.why === "fixed") return r().fixed(outLevel(level), to, AGENTS[from].label, runs, team);
  if (fell.why === "missing") return r().missing(outLevel(level), to, AGENTS[from].label, runs);
  return r().unlisted(outLevel(level), fell.rung.model ?? "", to, fell.rung.agent === from ? undefined : AGENTS[from].label, runs);
}

/**
 * The levels of `cli`'s ladder that open on another agent, live, as "extreme on Codex": what installed_extras says, since
 * a pick made for `cli` is checked against that agent's list instead. None with the router off at `parentId`.
 */
export function levelsAcross(parentId: string, cli: AgentId, canRun?: RouteOptions["canRun"]): string[] {
  if (!routerAt(nodesStore.getState().nodes, parentId).on) return [];
  const ladders = modelRouterStore.getState().levels;
  return LEVEL_KEYS.flatMap((level) => {
    const to = routeLevel(cli, level, ladders, { canRun }).agent;
    return to === cli ? [] : [r().across(outLevel(level), AGENTS[to].label)];
  });
}
