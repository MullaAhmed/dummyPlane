import type { AgentId } from "@/ipc/pty";
import type { Level } from "@/mission/router";

/**
 * Suggestions (docs/design/suggestions.md): "this should be an agent preset / a fleet type / a skill / a plugin / a
 * memory edit", from dummyPlane's own repeat detector, from the project's memory, or from an agent's `suggest`. One
 * inbox per project, Accept or Dismiss: nothing is created before the user's Accept. Kept in dummyPlane's database
 * (`suggestionsKey`), never in the repo.
 */

export type SuggestionKind = "preset" | "fleetType" | "skill" | "plugin" | "memory";
export const SUGGESTION_KINDS: readonly SuggestionKind[] = ["preset", "fleetType", "skill", "plugin", "memory"];

/** app: the spawn detector; memory: the memory's facts; agent: an agent's `suggest` (the analyst's too). */
export type SuggestionSource = "app" | "memory" | "agent";

export type SuggestionStatus = "new" | "accepted" | "dismissed";

/** A kit, as a preset and spawn_agent name it: names, in no particular order. */
export interface Kit {
  skills: string[];
  plugins: string[];
  mcpServers: string[];
}

export interface PresetDraft extends Kit {
  kind: "preset";
  /** The preset's name, free to change in the proposal. */
  name: string;
  /** The CLI it runs on. */
  agent: AgentId;
  instructions: string;
}

export interface RoleDraft extends Kit {
  name: string;
  description: string;
  level: Level | null;
  maxAtOnce: number | null;
}

export interface PhaseDraft {
  title: string;
  goal: string;
  roles: string[];
}

export interface FleetTypeDraft {
  kind: "fleetType";
  name: string;
  description: string;
  playbook: string;
  roles: RoleDraft[];
  phases: PhaseDraft[];
}

export interface SkillDraftOf {
  kind: "skill";
  /** A skill's folder name: lowercase letters, digits and single hyphens. */
  name: string;
  /** When an agent should use it: its front matter's description. */
  description: string;
  /** The SKILL.md's body, Markdown. */
  body: string;
  /** From the memory: the facts it was made from, offered to keep or forget once it is accepted. */
  facts?: FactRef[];
}

export interface PluginDraft {
  kind: "plugin";
  /** `name@marketplace`, shown verbatim and installed only through `canInstallPlugin`. */
  plugin: string;
}

/** A fact as it stood when it was suggested: an edit applies only while the disk still holds this version. */
export interface FactRef {
  name: string;
  version: string;
}

export type MemoryItem =
  | { op: "add"; text: string; about: string }
  | { op: "merge"; facts: FactRef[]; text: string; about: string }
  | { op: "forget"; fact: FactRef; why: string }
  | { op: "instructions"; text: string };

/** One memory edit, decided on its own. */
export interface MemoryItemState {
  item: MemoryItem;
  fingerprint: string;
  status: SuggestionStatus;
}

export interface MemoryDraft {
  kind: "memory";
  items: MemoryItemState[];
}

export type Draft = PresetDraft | FleetTypeDraft | SkillDraftOf | PluginDraft | MemoryDraft;

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  /** What, in a few words: "A preset for the review kit". */
  title: string;
  /** Why, in one sentence with the evidence. */
  why: string;
  /** Short lines: facts used, sub-agents' titles, sessions read. */
  evidence: string[];
  draft: Draft;
  source: SuggestionSource;
  /** The agent's name when it suggested (its node may be gone by the time the user looks). */
  by?: string;
  /** The agent's node: it hears the answer while it runs. */
  agentId?: string;
  /** Names what is suggested, never its evidence: once dismissed or accepted it is never suggested again. */
  fingerprint: string;
  /** "new" while it waits; "accepted" only while a follow-up waits (a memory skill's facts, to keep or forget). */
  status: SuggestionStatus;
  at: number;
  /** Accepted, it still asks this: whether to forget the facts a skill was made from. */
  followUp?: "facts";
}

/** What is kept of a decided suggestion, or of one memory edit: enough never to suggest it again. */
export interface DecidedRecord {
  fingerprint: string;
  kind: SuggestionKind;
  title: string;
  status: "accepted" | "dismissed";
  at: number;
}

/** A kit's spawns, as the detector counts them. */
export interface KitTally extends Kit {
  agent: AgentId;
  count: number;
  /** The last few sub-agents' titles: the evidence, and the preset's name. */
  titles: string[];
  first: number;
  last: number;
}

/** A team's batches, as the detector counts them. */
export interface TeamTally {
  /** The batches it was seen in (ids): two make a fleet type. */
  batches: string[];
  roles: RoleDraft[];
  /** The phases' order: its roles in the order they were first opened. */
  order: string[];
  /** The batches' parents' titles or names: evidence. */
  leads: string[];
  last: number;
}

export interface ProjectSuggestions {
  /** Waiting suggestions (and accepted ones with a follow-up), oldest first. */
  items: Suggestion[];
  /** Decided suggestions and memory edits, oldest first. */
  decided: DecidedRecord[];
  kits: Record<string, KitTally>;
  teams: Record<string, TeamTally>;
}

export const EMPTY_PROJECT_SUGGESTIONS: ProjectSuggestions = { items: [], decided: [], kits: {}, teams: {} };

/** The settings key of a project's suggestions, as `agentPresets.<projectId>` and `fleetTypes.<projectId>` are. */
export const suggestionsKey = (projectId: string) => `suggestions.${projectId}`;

/** The most waiting suggestions a project keeps: past it a new one is refused until the user answers some. */
export const MAX_WAITING = 40;
/** The most decided ones kept (their fingerprints): the oldest go first. */
export const MAX_DECIDED = 500;
export const MAX_KITS = 200;
export const MAX_TEAMS = 100;
