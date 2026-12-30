import { mappedAgents } from "@/agents/capabilities";
import type { AgentId } from "@/ipc/pty";

/** How hard a sub-task is: with the router on, it chooses the agent's model. */
export type Level = "faible" | "moyen" | "eleve" | "extreme";

/**
 * The models dummyPlane names, the current family, lightest first: the only place their ids are written. The router's
 * levels and the edit panel's choices both read them, so a new version is one line here.
 */
const MODELS = {
  haiku: { model: "claude-haiku-5-5", modelLabel: "Haiku 5.5" },
  sonnet: { model: "claude-sonnet-5-6", modelLabel: "Sonnet 5.6" },
  opus: { model: "claude-opus-5-6", modelLabel: "Opus 5.6" },
  fable: { model: "claude-fable-5-2", modelLabel: "Fable 5.2" },
} as const;

export const LEVELS: Record<Level, { label: string; model: string; modelLabel: string }> = {
  faible: { label: "low", ...MODELS.haiku },
  moyen: { label: "medium", ...MODELS.sonnet },
  eleve: { label: "high", ...MODELS.opus },
  extreme: { label: "extreme", ...MODELS.fable },
};

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();

/** A level's key, accents and case aside. */
export function readLevel(raw: unknown): Level | undefined {
  if (typeof raw !== "string") return undefined;
  const folded = fold(raw);
  return (Object.keys(LEVELS) as Level[]).find((level) => level === folded);
}

/**
 * The CLIs besides Claude that dummyPlane passes a model to, from the capability table (`agents/capabilities.json`):
 * Codex and Gemini (`-m`). Ollama's model is what its terminal launches, never a sub-agent's or a team agent's, and the
 * other CLIs take no model from dummyPlane.
 */
export type MappedCli = "codex" | "gemini";
export const MAPPED_CLIS: readonly MappedCli[] = mappedAgents() as MappedCli[];
/** The CLIs with a ladder in Settings (Models by level): Claude's, whose defaults are LEVELS', then the mapped ones. */
export type LadderCli = "claude" | MappedCli;
export const LADDER_CLIS: readonly LadderCli[] = ["claude", ...MAPPED_CLIS];
/** The four levels, lightest first. */
export const LEVEL_KEYS = Object.keys(LEVELS) as Level[];

/**
 * Where a level of a ladder sends the work: the agent it opens on and that agent's model. No model: that agent's
 * default for the level (`ladderDefault`): LEVELS' on Claude, the CLI's own model on another.
 */
export interface Rung {
  agent: LadderCli;
  model?: string;
}

/**
 * The rungs the user set, ladder by ladder: the ladder is the CLI the work would run on (a sub-agent's spawner's, a
 * mission's team's), and each of its levels may name a model of that CLI or send the work to another agent.
 * Claude's ladder is the shared one (docs/design/one-setup.md): another CLI with no rung stored follows it
 * (`effectiveRung`). One with any rung stored keeps its own, and a level left out there is its own default.
 */
export type Ladders = Partial<Record<LadderCli, Partial<Record<Level, Rung>>>>;

/**
 * A model name or alias any CLI is started with (`--model`, `-m`): what Rust's `checked_model` lets into a command
 * line, 128 characters at most, a letter or digit first, then letters, digits and `-._[]`, and what a gateway's names
 * hold (`team/kimi-k3:free`, `claude-sonnet-4-5@20250929`). spawn_agent checks a model named with it, so one the launch
 * would refuse is refused up front.
 */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._[\]/:@-]{0,127}$/;
/** A Claude model or alias (opus, claude-sonnet-5-6…): never passed to another CLI. */
export const CLAUDE_MODEL_NAME = /^(claude|haiku|sonnet|opus|fable)/i;

/**
 * A model typed for a mapped CLI, trimmed, or undefined when empty or not one its command line would take; never a
 * Claude name, which a non-Claude terminal is never given (`@/nodes/terminal/launch`).
 */
export function readCliModel(raw: unknown): string | undefined {
  const model = typeof raw === "string" ? raw.trim() : "";
  return MODEL_ID.test(model) && !CLAUDE_MODEL_NAME.test(model) ? model : undefined;
}

/**
 * A model for `agent`, trimmed: never a Claude name for another CLI (`readCliModel`); undefined when no command line takes
 * it. Claude Code runs any maker's through the person's model proxy: whether it can now is `routeLevel`'s `listed` to say.
 */
export function readModelFor(agent: LadderCli, raw: unknown): string | undefined {
  if (agent !== "claude") return readCliModel(raw);
  const model = typeof raw === "string" ? raw.trim() : "";
  return MODEL_ID.test(model) ? model : undefined;
}

const isLadder = (cli: AgentId): cli is LadderCli => (LADDER_CLIS as readonly string[]).includes(cli);
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The model a level picks on `agent` when no rung names one: LEVELS' on Claude; none (the CLI's own) on another. */
export function ladderDefault(agent: AgentId, level: Level): string | undefined {
  return agent === "claude" ? LEVELS[level].model : undefined;
}

/**
 * Whether a rung says nothing a level does not already do. Only on Claude's ladder: on another, its own CLI with no
 * model says "its own default, not the shared model".
 */
const isDefault = (ladder: LadderCli, level: Level, rung: Rung) => ladder === "claude" && rung.agent === ladder && (rung.model === undefined || rung.model === ladderDefault(ladder, level));

/** Whether `cli` has models of its own instead of following Claude's ladder. Never Claude: its ladder is the shared one. */
export function hasOwnLadder(cli: AgentId, ladders: Ladders): boolean {
  return isLadder(cli) && cli !== "claude" && ladders[cli] !== undefined;
}

/** What `level` stands for on `cli`'s work: its own ladder's rung where it has one, else the shared ladder's. */
export function effectiveRung(cli: LadderCli, level: Level, ladders: Ladders): Rung {
  if (hasOwnLadder(cli, ladders)) return ladders[cli]?.[level] ?? { agent: cli };
  return ladders.claude?.[level] ?? { agent: "claude", model: LEVELS[level].model };
}

/**
 * One stored rung of `ladder`, checked. A text is a model of the ladder's own CLI (the only form v0.7.0 saved, for Codex
 * and Gemini); `{ agent, model? }` sends the level to another agent, on its model or its default. An unknown agent, a
 * model that agent's command line would not take, or a rung that says only the default is none. Whether the agent is
 * installed is not read here: a rung to a CLI uninstalled for a while is kept, and the router falls back meanwhile.
 */
function readRung(ladder: LadderCli, level: Level, raw: unknown): Rung | undefined {
  let rung: Rung | undefined;
  if (typeof raw === "string") {
    const model = readModelFor(ladder, raw);
    rung = model ? { agent: ladder, model } : undefined;
  } else if (isMap(raw)) {
    const agent = LADDER_CLIS.find((cli) => cli === raw.agent);
    const none = raw.model === undefined || raw.model === null || raw.model === "";
    const model = none ? undefined : agent && readModelFor(agent, raw.model);
    rung = agent && (none || model) ? { agent, ...(model ? { model } : {}) } : undefined;
  }
  return rung && !isDefault(ladder, level, rung) ? rung : undefined;
}

/**
 * A stored map of ladders, checked (`readRung`): an unknown ladder, an unknown level or a rung that cannot be read is
 * dropped. Reads the v0.7.0 shape, `{ codex: { faible: "gpt-mini" } }`, as it is: those are rungs of Codex's own ladder.
 */
export function readLadders(raw: unknown): Ladders {
  const ladders: Ladders = {};
  if (!isMap(raw)) return ladders;
  for (const ladder of LADDER_CLIS) {
    const stored = raw[ladder];
    if (!isMap(stored)) continue;
    const rungs: Partial<Record<Level, Rung>> = {};
    for (const level of LEVEL_KEYS) {
      const rung = readRung(ladder, level, stored[level]);
      if (rung) rungs[level] = rung;
    }
    if (Object.keys(rungs).length) ladders[ladder] = rungs;
  }
  return ladders;
}

/**
 * The ladders as Settings saves them: a rung on its own ladder's CLI as its model's name, the v0.7.0 form, so a map an
 * older version saved is saved back as it was; one on another agent as `{ agent, model? }`.
 */
export function writtenLadders(ladders: Ladders): Record<string, Record<string, string | { agent: LadderCli; model?: string }>> {
  const written: Record<string, Record<string, string | { agent: LadderCli; model?: string }>> = {};
  for (const ladder of LADDER_CLIS) {
    const rungs = ladders[ladder];
    if (!rungs) continue;
    const out: Record<string, string | { agent: LadderCli; model?: string }> = {};
    for (const level of LEVEL_KEYS) {
      const rung = rungs[level];
      if (!rung) continue;
      out[level] = rung.agent === ladder && rung.model ? rung.model : { agent: rung.agent, ...(rung.model ? { model: rung.model } : {}) };
    }
    if (Object.keys(out).length) written[ladder] = out;
  }
  return written;
}

/** `ladders` with `level` of `ladder` set to `rung`; none, or a rung that only says Claude's default, clears it. */
export function withRung(ladders: Ladders, ladder: LadderCli, level: Level, rung: Rung | undefined): Ladders {
  const rungs = { ...ladders[ladder] };
  if (rung && !isDefault(ladder, level, rung)) rungs[level] = rung;
  else delete rungs[level];
  const next: Ladders = { ...ladders, [ladder]: rungs };
  if (!Object.keys(rungs).length) delete next[ladder];
  return next;
}

/** Why a level's rung was not taken: the work keeps its CLI (`fixed`), the agent cannot take it here, or its model is no longer listed. */
export type FellWhy = "fixed" | "missing" | "unlisted";

/** What a level chose: the agent the work opens on and its model (none: that CLI's own), and the rung set aside, if any. */
export interface Routed {
  agent: AgentId;
  model?: string;
  /** The rung the user set for the level, not taken, and why: the work stays on its own CLI, on that CLI's default. */
  fell?: { rung: Rung; why: FellWhy };
}

export interface RouteOptions {
  /** The work cannot change CLI: a mission's team agent, a linked agent, a preset's sub-agent. */
  fixed?: boolean;
  /** Whether another agent can take the work here (installed, with dummyPlane's tools); left out: any. */
  canRun?: (agent: AgentId) => boolean;
  /** Whether `agent` still lists `model`: false only when its list is known and leaves it out. */
  listed?: (agent: AgentId, model: string) => boolean | undefined;
}

/**
 * The one resolver of the model router: the agent and model a `level` gives work that would run on `from`, from the
 * user's ladders. Every caller reads it (spawn_agent, hand_off, add_tasks, a mission's team), so none can disagree.
 * The level's rung is `effectiveRung`'s. A rung on another agent is taken unless the work keeps its CLI (`fixed`) or
 * that agent cannot take it here (`canRun`); a model its CLI no longer lists (`listed`) is not taken either. Each of
 * those falls back to `from` on its default for the level (LEVELS' on Claude, the CLI's own on another), and says why
 * (`fell`) when the user set that rung: a mere default set aside is nothing to tell. A CLI with no ladder takes no model.
 */
export function routeLevel(from: AgentId, level: Level, ladders: Ladders, options: RouteOptions = {}): Routed {
  if (!isLadder(from)) return { agent: from };
  const own: Routed = { agent: from, model: ladderDefault(from, level) };
  const rung = effectiveRung(from, level, ladders);
  const set = ladders[hasOwnLadder(from, ladders) ? from : "claude"]?.[level] !== undefined;
  const aside = (why: FellWhy): Routed => (set ? { ...own, fell: { rung, why } } : own);
  const crosses = rung.agent !== from;
  if (crosses && options.fixed) return aside("fixed");
  if (crosses && options.canRun && !options.canRun(rung.agent)) return aside("missing");
  const model = rung.model ?? ladderDefault(rung.agent, level);
  if (model && options.listed?.(rung.agent, model) === false) return aside("unlisted");
  return { agent: rung.agent, model };
}

/**
 * Whether any level picks a model for work that keeps `cli` (a mission's team): always on Claude, on another CLI once
 * its ladder, or the shared one it follows, names one of its own models.
 */
export function cliRouted(cli: AgentId, ladders: Ladders): boolean {
  return LEVEL_KEYS.some((level) => routeLevel(cli, level, ladders, { fixed: true }).model !== undefined);
}

/** The models a terminal's edit panel offers for its next launch (`--model`): the current family, lightest first. */
export const MODEL_CHOICES: readonly { model: string; modelLabel: string }[] = Object.values(MODELS);

/** A Claude model's id, family and version: `claude-fable-5-1`, `claude-fable-5`; never a date (`claude-sonnet-4-20250514`). */
const CLAUDE_ID = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?$/;

/**
 * "Haiku 5.5" for the models dummyPlane chooses; a Claude model of another version by its family and version (a
 * terminal a mission started on `claude-fable-5-1` says "Fable 5.1"); the name itself for any other.
 */
export function modelLabel(model: string): string {
  const known = MODEL_CHOICES.find((choice) => choice.model === model)?.modelLabel;
  if (known) return known;
  const id = CLAUDE_ID.exec(model);
  return id ? `${id[1].charAt(0).toUpperCase()}${id[1].slice(1)} ${id[2]}${id[3] ? `.${id[3]}` : ""}` : model;
}

/**
 * A model as a settings file names it: "Opus 5.6" for a model dummyPlane knows, an alias as written with its
 * first letter up ("opus" → "Opus", "sonnet[1m]" → "Sonnet[1m]"). Never a version an alias doesn't name.
 */
export function settingsModelLabel(model: string): string {
  const known = modelLabel(model);
  return known !== model ? known : model.charAt(0).toUpperCase() + model.slice(1);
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

/** Claude Code's effort levels, lightest first: what `claude --effort` takes (checked against Claude Code 2.1.322). */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Every level a CLI takes: Claude's, and Codex's `ultra` after them (`claude --effort` refuses it: the Rust launch leaves it off). */
export const ANY_EFFORT_LEVELS = [...EFFORT_LEVELS, "ultra"] as const;
export type EffortLevel = (typeof ANY_EFFORT_LEVELS)[number];

/** A stored effort level, checked: anything else (a level of another version, a typo) is no level. */
export const readEffort = (raw: unknown): EffortLevel | undefined => ((ANY_EFFORT_LEVELS as readonly unknown[]).includes(raw) ? (raw as EffortLevel) : undefined);
