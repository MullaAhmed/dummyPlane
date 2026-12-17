import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { readLevel } from "@/mission/router";
import {
  EMPTY_PROJECT_SUGGESTIONS,
  SUGGESTION_KINDS,
  type DecidedRecord,
  type Draft,
  type FactRef,
  type KitTally,
  type MemoryItem,
  type MemoryItemState,
  type PhaseDraft,
  type ProjectSuggestions,
  type RoleDraft,
  type Suggestion,
  type SuggestionKind,
  type SuggestionSource,
  type SuggestionStatus,
  type TeamTally,
} from "./types";

/**
 * A project's suggestions as saved (`suggestionsKey`), checked: what does not hold together is left out, and said
 * (`leftOut`), so the caller keeps the raw value aside before the next save, as the presets' reader does.
 */

type Raw = Record<string, unknown>;

const isObject = (raw: unknown): raw is Raw => typeof raw === "object" && raw !== null && !Array.isArray(raw);
const text = (raw: unknown): string => (typeof raw === "string" ? raw : "");
const texts = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
const count = (raw: unknown): number | null => (typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : null);
const time = (raw: unknown): number => (typeof raw === "number" && Number.isFinite(raw) ? raw : 0);
const agentOf = (raw: unknown): AgentId => ((AGENT_IDS as readonly unknown[]).includes(raw) ? (raw as AgentId) : "claude");

const STATUSES: readonly SuggestionStatus[] = ["new", "accepted", "dismissed"];
const SOURCES: readonly SuggestionSource[] = ["app", "memory", "agent"];

const kitOf = (r: Raw) => ({ skills: texts(r.skills), plugins: texts(r.plugins), mcpServers: texts(r.mcpServers) });

function readFact(raw: unknown): FactRef | undefined {
  if (!isObject(raw) || !text(raw.name)) return undefined;
  return { name: text(raw.name), version: text(raw.version) };
}

export function readRole(raw: unknown): RoleDraft | undefined {
  if (!isObject(raw) || !text(raw.name).trim()) return undefined;
  return { name: text(raw.name).trim(), description: text(raw.description), ...kitOf(raw), level: readLevel(raw.level) ?? null, maxAtOnce: count(raw.maxAtOnce) };
}

function readPhase(raw: unknown): PhaseDraft | undefined {
  if (!isObject(raw) || !text(raw.title).trim()) return undefined;
  return { title: text(raw.title).trim(), goal: text(raw.goal), roles: texts(raw.roles) };
}

export function readMemoryItem(raw: unknown): MemoryItem | undefined {
  if (!isObject(raw)) return undefined;
  switch (raw.op) {
    case "add":
      return text(raw.text).trim() ? { op: "add", text: text(raw.text), about: text(raw.about) } : undefined;
    case "merge": {
      const facts = Array.isArray(raw.facts) ? raw.facts.map(readFact).filter((f): f is FactRef => f !== undefined) : [];
      return facts.length >= 2 && text(raw.text).trim() ? { op: "merge", facts, text: text(raw.text), about: text(raw.about) } : undefined;
    }
    case "forget": {
      const fact = readFact(raw.fact);
      return fact ? { op: "forget", fact, why: text(raw.why) } : undefined;
    }
    case "instructions":
      return text(raw.text).trim() ? { op: "instructions", text: text(raw.text) } : undefined;
    default:
      return undefined;
  }
}

function readItemState(raw: unknown): MemoryItemState | undefined {
  if (!isObject(raw)) return undefined;
  const item = readMemoryItem(raw.item);
  if (!item || !text(raw.fingerprint)) return undefined;
  return { item, fingerprint: text(raw.fingerprint), status: STATUSES.includes(raw.status as SuggestionStatus) ? (raw.status as SuggestionStatus) : "new" };
}

function readDraft(kind: SuggestionKind, raw: unknown): Draft | undefined {
  if (!isObject(raw) || raw.kind !== kind) return undefined;
  switch (kind) {
    case "preset":
      return { kind, name: text(raw.name), agent: agentOf(raw.agent), ...kitOf(raw), instructions: text(raw.instructions) };
    case "fleetType": {
      const roles = Array.isArray(raw.roles) ? raw.roles.map(readRole).filter((r): r is RoleDraft => r !== undefined) : [];
      const phases = Array.isArray(raw.phases) ? raw.phases.map(readPhase).filter((p): p is PhaseDraft => p !== undefined) : [];
      return roles.length ? { kind, name: text(raw.name), description: text(raw.description), playbook: text(raw.playbook), roles, phases } : undefined;
    }
    case "skill": {
      const facts = Array.isArray(raw.facts) ? raw.facts.map(readFact).filter((f): f is FactRef => f !== undefined) : undefined;
      return text(raw.name) && text(raw.body).trim() ? { kind, name: text(raw.name), description: text(raw.description), body: text(raw.body), ...(facts?.length ? { facts } : {}) } : undefined;
    }
    case "plugin":
      return text(raw.plugin).trim() ? { kind, plugin: text(raw.plugin).trim() } : undefined;
    case "memory": {
      const items = Array.isArray(raw.items) ? raw.items.map(readItemState).filter((i): i is MemoryItemState => i !== undefined) : [];
      return items.length ? { kind, items } : undefined;
    }
  }
}

export function readSuggestion(raw: unknown): Suggestion | undefined {
  if (!isObject(raw)) return undefined;
  const kind = raw.kind as SuggestionKind;
  if (!SUGGESTION_KINDS.includes(kind) || !text(raw.id) || !text(raw.fingerprint)) return undefined;
  const draft = readDraft(kind, raw.draft);
  if (!draft) return undefined;
  return {
    id: text(raw.id),
    kind,
    title: text(raw.title),
    why: text(raw.why),
    evidence: texts(raw.evidence),
    draft,
    source: SOURCES.includes(raw.source as SuggestionSource) ? (raw.source as SuggestionSource) : "agent",
    ...(text(raw.by) ? { by: text(raw.by) } : {}),
    ...(text(raw.agentId) ? { agentId: text(raw.agentId) } : {}),
    fingerprint: text(raw.fingerprint),
    status: STATUSES.includes(raw.status as SuggestionStatus) ? (raw.status as SuggestionStatus) : "new",
    at: time(raw.at),
    ...(raw.followUp === "facts" ? { followUp: "facts" as const } : {}),
  };
}

function readDecided(raw: unknown): DecidedRecord | undefined {
  if (!isObject(raw) || !text(raw.fingerprint) || !SUGGESTION_KINDS.includes(raw.kind as SuggestionKind)) return undefined;
  return { fingerprint: text(raw.fingerprint), kind: raw.kind as SuggestionKind, title: text(raw.title), status: raw.status === "accepted" ? "accepted" : "dismissed", at: time(raw.at) };
}

function readKit(raw: unknown): KitTally | undefined {
  if (!isObject(raw)) return undefined;
  const n = count(raw.count);
  if (n === null) return undefined;
  return { agent: agentOf(raw.agent), ...kitOf(raw), count: n, titles: texts(raw.titles), first: time(raw.first), last: time(raw.last) };
}

function readTeam(raw: unknown): TeamTally | undefined {
  if (!isObject(raw)) return undefined;
  const roles = Array.isArray(raw.roles) ? raw.roles.map(readRole).filter((r): r is RoleDraft => r !== undefined) : [];
  if (!roles.length) return undefined;
  return { batches: texts(raw.batches), roles, order: texts(raw.order), leads: texts(raw.leads), last: time(raw.last) };
}

function readRecord<T>(raw: unknown, read: (value: unknown) => T | undefined): { value: Record<string, T>; dropped: number } {
  const value: Record<string, T> = {};
  let dropped = 0;
  if (!isObject(raw)) return { value, dropped: raw === undefined ? 0 : 1 };
  for (const [key, entry] of Object.entries(raw)) {
    const read1 = read(entry);
    if (read1) value[key] = read1;
    else dropped += 1;
  }
  return { value, dropped };
}

export function readProjectSuggestions(raw: unknown): { value: ProjectSuggestions; leftOut: "none" | "some" | "all" } {
  const empty = (): ProjectSuggestions => ({ ...EMPTY_PROJECT_SUGGESTIONS, items: [], decided: [], kits: {}, teams: {} });
  if (raw === null || raw === undefined) return { value: empty(), leftOut: "none" };
  if (!isObject(raw) || !Array.isArray(raw.items)) return { value: empty(), leftOut: "all" };
  const ids = new Set<string>();
  const items: Suggestion[] = [];
  let dropped = 0;
  for (const entry of raw.items) {
    const item = readSuggestion(entry);
    if (!item || ids.has(item.id)) dropped += 1;
    else {
      ids.add(item.id);
      items.push(item);
    }
  }
  const decided: DecidedRecord[] = [];
  for (const entry of Array.isArray(raw.decided) ? raw.decided : []) {
    const record = readDecided(entry);
    if (record) decided.push(record);
    else dropped += 1;
  }
  const kits = readRecord(raw.kits, readKit);
  const teams = readRecord(raw.teams, readTeam);
  dropped += kits.dropped + teams.dropped;
  return { value: { items, decided, kits: kits.value, teams: teams.value }, leftOut: dropped === 0 ? "none" : "some" };
}
