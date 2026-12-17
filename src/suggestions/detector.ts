import type { AgentId } from "@/ipc/pty";
import type { Fact } from "@/memory/ipc";
import { aboutOf, flat, NO_SUBJECT } from "@/memory/facts";
import type { Level } from "@/mission/router";
import { messages } from "@/i18n";
import { suggestMessages } from "@/mcp/suggestMessages";
import { isEmptyKit, memorySkillFingerprint, nameSet, presetFingerprint, roleKey, sameKit, slugOf, teamFingerprint } from "./fingerprint";
import { suggestionsMessages } from "./messages";
import type { SuggestionInput } from "./store";
import type { FactRef, Kit, KitTally, RoleDraft, TeamTally } from "./types";

/**
 * dummyPlane's own repeat detector (docs/design/suggestions.md): it counts, never calls a model. Pure functions here;
 * `./watch.ts` feeds them each spawn and each read of the memory, and files what they find.
 */

/** A kit spawned this many times is a preset. */
export const PRESET_AFTER = 3;
/** A team seen in this many batches is a fleet type. */
export const TEAM_AFTER = 2;
/** A batch holding this many distinct roles is a team; this many sub-agents of one role, a team of workers. */
export const TEAM_SIZE = 3;
/** A subject with this many facts is a skill. */
export const SKILL_AFTER = 5;
/** A parent's spawns no more than this apart are one batch. */
export const BATCH_GAP_MS = 15 * 60_000;
/** Titles kept per kit and per role: the evidence. */
const TITLES = 5;

/** One spawn_agent that opened, as the detector takes it. */
export interface SpawnNote {
  at: number;
  parentId: string;
  /** Its parent's name, for the evidence. */
  parentName: string;
  /** The sub-agent's CLI. */
  agent: AgentId;
  kit: Kit;
  kind: string | null;
  level: Level | null;
  title: string;
  /** Opened from a preset: its kit is the preset's, kept already. */
  fromPreset: boolean;
}

const d = () => messages(suggestionsMessages).detector;

const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

const STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "for", "in", "on", "with", "at", "by", "from", "it", "its", "this", "that", "is", "be", "as", "into"]);

/** The words of a title, lowercase, without the small ones. */
const words = (title: string) => flat(title).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w));

const capital = (word: string) => (word ? word[0].toUpperCase() + word.slice(1) : word);

/** The word most of `titles` share (at least two of them), else undefined. */
export function sharedWord(titles: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const title of titles) for (const word of new Set(words(title))) counts.set(word, (counts.get(word) ?? 0) + 1);
  let best: [string, number] | undefined;
  for (const [word, n] of counts) if (n >= 2 && (!best || n > best[1])) best = [word, n];
  return best?.[0];
}

/** The first word most of `titles` start with (at least two), else undefined. */
function sharedFirstWord(titles: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const title of titles) {
    const first = words(title)[0];
    if (first) counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  let best: [string, number] | undefined;
  for (const [word, n] of counts) if (n >= 2 && (!best || n > best[1])) best = [word, n];
  return best?.[0];
}

const kitNames = (kit: Kit) => [...nameSet(kit.skills), ...nameSet(kit.plugins), ...nameSet(kit.mcpServers)];

// ---------------------------------------------------------------- presets

/** The kits' tallies with one spawn more; unchanged (the same object) for an empty kit or a preset's spawn. */
export function withSpawnedKit(kits: Record<string, KitTally>, note: SpawnNote): Record<string, KitTally> {
  if (note.fromPreset || isEmptyKit(note.kit)) return kits;
  const key = presetFingerprint(note.agent, note.kit);
  const before = kits[key];
  const titles = [...(before?.titles ?? []), note.title].filter(Boolean).slice(-TITLES);
  const tally: KitTally = before
    ? { ...before, count: before.count + 1, titles, last: note.at }
    : { agent: note.agent, skills: [...note.kit.skills], plugins: [...note.kit.plugins], mcpServers: [...note.kit.mcpServers], count: 1, titles, first: note.at, last: note.at };
  return { ...kits, [key]: tally };
}

/** The preset a kit's tally makes, once spawned `PRESET_AFTER` times, unless a preset of its CLI already has that kit. */
export function presetSuggestion(tally: KitTally, presets: readonly (Kit & { agent: AgentId })[]): SuggestionInput | null {
  if (tally.count < PRESET_AFTER) return null;
  if (presets.some((p) => p.agent === tally.agent && sameKit(p, tally))) return null;
  const names = kitNames(tally);
  const word = sharedWord(tally.titles);
  const name = word ? d().presetName(capital(word)) : d().presetName(names[0] ?? "");
  return {
    kind: "preset",
    title: d().presetTitle(name),
    why: d().presetWhy(tally.count, day(tally.first), names.length),
    evidence: [d().kitLine(names), ...tally.titles.slice(-3).map((t) => d().spawnedLine(t))],
    draft: { kind: "preset", name, agent: tally.agent, skills: [...tally.skills], plugins: [...tally.plugins], mcpServers: [...tally.mcpServers], instructions: "" },
    source: "app",
    fingerprint: presetFingerprint(tally.agent, tally),
  };
}

// ---------------------------------------------------------------- teams

interface BatchRole {
  role: RoleDraft;
  kind: string | null;
  titles: string[];
  count: number;
}

/** A parent's spawns no more than `BATCH_GAP_MS` apart, held in memory. */
export interface Batch {
  id: string;
  parentId: string;
  parentName: string;
  last: number;
  roles: Map<string, BatchRole>;
  /** Role keys, in the order they were first opened. */
  order: string[];
}

/** The batch a spawn joins: its parent's open one, or a new one after a gap. Mutates `batches`. */
export function joinBatch(batches: Map<string, Batch>, note: SpawnNote, newId: () => string = () => crypto.randomUUID()): Batch {
  const open = batches.get(note.parentId);
  const batch = open && note.at - open.last <= BATCH_GAP_MS ? open : { id: newId(), parentId: note.parentId, parentName: note.parentName, last: note.at, roles: new Map<string, BatchRole>(), order: [] };
  const key = roleKey({ ...note.kit, kind: note.kind, level: note.level });
  const role = batch.roles.get(key);
  if (role) {
    role.count += 1;
    role.titles = [...role.titles, note.title].slice(-TITLES);
  } else {
    batch.roles.set(key, { role: { name: "", description: "", ...note.kit, level: note.level, maxAtOnce: null }, kind: note.kind, titles: [note.title], count: 1 });
    batch.order.push(key);
  }
  batch.last = note.at;
  batches.set(note.parentId, batch);
  return batch;
}

/** A role's name: the first word its titles share, else its kind's, else the first word of its title. */
function roleName(role: BatchRole, index: number): string {
  const first = sharedFirstWord(role.titles);
  if (first) return capital(first);
  const byKind = role.kind === "write" ? d().roleWriter : role.kind === "verify" ? d().roleVerifier : role.kind === "plan" ? d().rolePlanner : "";
  if (byKind) return byKind;
  const word = words(role.titles[0] ?? "")[0];
  return word ? capital(word) : d().roleN(index + 1);
}

/** Names unique whatever their case: a second "Review" becomes "Review 2". */
function unique(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), n);
    return n === 1 ? name : `${name} ${n}`;
  });
}

/** The team a batch is, once it holds `TEAM_SIZE` distinct roles or `TEAM_SIZE` sub-agents of one role; else null. */
export function teamOf(batch: Batch): { fingerprint: string; roles: RoleDraft[]; order: string[]; workers: boolean } | null {
  const keys = batch.order;
  const workersKey = keys.length === 1 ? keys[0] : undefined;
  const workers = workersKey !== undefined && (batch.roles.get(workersKey)?.count ?? 0) >= TEAM_SIZE;
  if (keys.length < TEAM_SIZE && !workers) return null;
  const names = unique(keys.map((key, i) => roleName(batch.roles.get(key)!, i)));
  const roles = keys.map((key, i) => {
    const r = batch.roles.get(key)!;
    return { ...r.role, name: names[i], description: d().roleDescription(r.titles.slice(-3)), maxAtOnce: r.count > 1 ? r.count : null };
  });
  return { fingerprint: workers ? `${teamFingerprint(keys)}:workers` : teamFingerprint(keys), roles, order: names, workers };
}

/**
 * The teams' tallies with this batch's team counted once: a batch that grows (a fourth role) moves from the team it was
 * to the one it is now, so it counts once, for what it ended as.
 */
export function withTeam(teams: Record<string, TeamTally>, batch: Batch, team: NonNullable<ReturnType<typeof teamOf>>): Record<string, TeamTally> {
  const next: Record<string, TeamTally> = {};
  for (const [key, tally] of Object.entries(teams)) {
    const batches = key === team.fingerprint ? tally.batches : tally.batches.filter((id) => id !== batch.id);
    if (batches.length) next[key] = batches === tally.batches ? tally : { ...tally, batches };
  }
  const before = next[team.fingerprint];
  const batches = before?.batches.includes(batch.id) ? before.batches : [...(before?.batches ?? []), batch.id].slice(-10);
  // The widest batch's sizes: a role's `maxAtOnce` is the most of it ever opened together.
  const roles = team.roles.map((role, i) => ({ ...role, maxAtOnce: Math.max(role.maxAtOnce ?? 0, before?.roles[i]?.maxAtOnce ?? 0) || null }));
  const leads = [...new Set([...(before?.leads ?? []), batch.parentName].filter(Boolean))].slice(-3);
  next[team.fingerprint] = { batches, roles, order: team.order, leads, last: batch.last };
  return next;
}

/** The fleet type a team's tally makes, once seen in `TEAM_AFTER` batches. A role's preset is one with its kit, else none. */
export function fleetSuggestion(fingerprint: string, tally: TeamTally): SuggestionInput | null {
  if (tally.batches.length < TEAM_AFTER) return null;
  const workers = fingerprint.endsWith(":workers");
  const names = tally.roles.map((r) => r.name);
  const name = workers ? d().workersName(names[0]) : d().teamName(names);
  const s = messages(suggestMessages).detector;
  return {
    kind: "fleetType",
    title: d().fleetTitle(name),
    why: workers ? d().workersWhy(tally.leads.join(", "), tally.roles[0]?.maxAtOnce ?? TEAM_SIZE, names[0], tally.batches.length) : d().teamWhy(names.length, tally.batches.length, tally.leads.join(", ")),
    evidence: tally.roles.map((r) => d().roleLine(r.name, kitNames(r), r.maxAtOnce)),
    draft: {
      kind: "fleetType",
      name,
      description: workers ? s.workersDescription(names[0]) : s.teamDescription(names),
      playbook: workers ? s.workersPlaybook(names[0]) : s.teamPlaybook(names),
      roles: tally.roles,
      phases: workers ? [] : tally.order.map((role) => ({ title: role, goal: "", roles: [role] })),
    },
    source: "app",
    fingerprint,
  };
}

// ---------------------------------------------------------------- memory

/** The words of a fact, for telling near-identical ones apart. */
const factWords = (text: string) => new Set(words(text));

/** Two texts sharing this much of their words are one fact said twice. */
const SAME_FACT = 0.8;

function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** The facts with near-identical ones dropped: the first (the newest) of each kept. */
export function deduplicated(facts: readonly Fact[]): Fact[] {
  const kept: { fact: Fact; words: Set<string> }[] = [];
  for (const fact of facts) {
    const w = factWords(fact.text);
    if (!kept.some((k) => similarity(k.words, w) >= SAME_FACT)) kept.push({ fact, words: w });
  }
  return kept.map((k) => k.fact);
}

const LABEL = /^([^:\n]{2,40}):\s+(.+)$/s;

/** The facts grouped by the label before a colon, when two or more share one; the rest under no label (""). */
export function groupedByLabel(facts: readonly Fact[]): { label: string; lines: string[] }[] {
  const labelled = facts.map((fact) => {
    const match = LABEL.exec(flat(fact.text));
    return { label: match ? capital(match[1].trim()) : "", line: match ? match[2].trim() : flat(fact.text), whole: flat(fact.text) };
  });
  const counts = new Map<string, number>();
  for (const l of labelled) if (l.label) counts.set(l.label.toLowerCase(), (counts.get(l.label.toLowerCase()) ?? 0) + 1);
  const groups = new Map<string, { label: string; lines: string[] }>();
  const rest: string[] = [];
  for (const l of labelled) {
    if (l.label && (counts.get(l.label.toLowerCase()) ?? 0) >= 2) {
      const key = l.label.toLowerCase();
      const group = groups.get(key) ?? { label: l.label, lines: [] };
      group.lines.push(l.line);
      groups.set(key, group);
    } else rest.push(l.whole);
  }
  return [...groups.values(), ...(rest.length ? [{ label: "", lines: rest }] : [])];
}

/** The skill suggestions the memory's facts make: one per subject with `SKILL_AFTER` facts or more, `general` aside. */
export function memorySkillSuggestions(facts: readonly Fact[]): SuggestionInput[] {
  const bySubject = new Map<string, Fact[]>();
  for (const fact of facts) {
    const about = aboutOf(fact.about);
    if (about === NO_SUBJECT) continue;
    bySubject.set(about, [...(bySubject.get(about) ?? []), fact]);
  }
  const out: SuggestionInput[] = [];
  const s = messages(suggestMessages).detector;
  for (const [about, all] of bySubject) {
    if (all.length < SKILL_AFTER) continue;
    const kept = deduplicated(all);
    const groups = groupedByLabel(kept);
    const name = slugOf(s.skillName(about)) || "project-notes";
    const refs: FactRef[] = all.map((f) => ({ name: f.name, version: f.version }));
    out.push({
      kind: "skill",
      title: d().skillTitle(about),
      why: d().skillWhy(all.length, about, all.length - kept.length),
      evidence: all.map((f) => f.name),
      draft: { kind: "skill", name, description: s.skillDescription(about), body: s.skillBody(about, all.length, groups), facts: refs },
      source: "memory",
      fingerprint: memorySkillFingerprint(about),
    });
  }
  return out;
}
