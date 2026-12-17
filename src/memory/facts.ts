import { isNoteName } from "@/notes/names";
import { LAUNCH_FACT_LINES, LAUNCH_FACTS_CHARS, LAUNCH_INSTRUCTIONS_CHARS, MAX_ABOUT_CHARS, type Fact } from "./ipc";

/** What a fact with no subject is filed under. */
export const NO_SUBJECT = "general";

/** On one line: control characters and line breaks become spaces, a run of spaces one. */
export const flat = (text: string) => text.replace(/[\p{Cc}\s]+/gu, " ").trim();

/** The same fact, whatever its case and spacing: what saving "the same text again" means. */
export const sameText = (a: string, b: string) => flat(a).toLowerCase() === flat(b).toLowerCase();

/** A fact's subject as it is filed: a word or two, lowercase, on one line; "general" when none is given. */
export function aboutOf(raw: string): string {
  const about = [...flat(raw).toLowerCase()].slice(0, MAX_ABOUT_CHARS).join("").trim();
  return about || NO_SUBJECT;
}

/** The day of a fact's timestamp, as written; the timestamp itself when it is no date. */
export const dayOf = (at: string) => (/^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : at);

const WORDS = 6;
const MAX_NAME = 48;

/**
 * A new fact's file name, from its first words: lowercase letters, digits and hyphens, which make a file name on
 * every system and a name an agent can type back. `taken`: the names in use, whatever their case (Windows would open
 * the same file); a second "pnpm-shim-is-broken" becomes "pnpm-shim-is-broken-2".
 */
export function nameFrom(text: string, taken: readonly string[]): string {
  const words = flat(text)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, WORDS);
  let base = words.join("-").slice(0, MAX_NAME).replace(/-+$/, "") || "fact";
  // A device name of Windows ("con", "nul") is no file name.
  if (!isNoteName(base)) base = `fact-${base}`;
  const used = new Set(taken.map((name) => name.toLowerCase()));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The fact of that name, whatever its case. */
export const factNamed = (facts: readonly Fact[], name: string) => facts.find((fact) => fact.name.toLowerCase() === name.trim().toLowerCase());

export interface Subject {
  about: string;
  count: number;
}

/** The subjects the facts are filed under, the fullest first, then by name: where most is known comes first. */
export function subjectsOf(facts: readonly Fact[]): Subject[] {
  const counts = new Map<string, number>();
  for (const fact of facts) {
    const about = aboutOf(fact.about);
    counts.set(about, (counts.get(about) ?? 0) + 1);
  }
  return [...counts].map(([about, count]) => ({ about, count })).sort((a, b) => b.count - a.count || a.about.localeCompare(b.about));
}

/** The facts a search keeps: every word of it is in the fact's text, subject, author or name. */
export function searchFacts(facts: readonly Fact[], query: string): Fact[] {
  const words = flat(query).toLowerCase().split(" ").filter(Boolean);
  if (words.length === 0) return [...facts];
  return facts.filter((fact) => {
    const hay = `${fact.text} ${fact.about} ${fact.by} ${fact.name}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}

export type FactOrder = "newest" | "oldest";

/**
 * The facts in the order asked for. They come the newest first, as the backend sorts them (a fact with no date last);
 * the oldest first turns the dated ones round and leaves the undated last still.
 */
export function orderFacts(facts: readonly Fact[], order: FactOrder): Fact[] {
  if (order === "newest") return [...facts];
  const dated = facts.filter((fact) => fact.at !== "");
  return [...dated.reverse(), ...facts.filter((fact) => fact.at === "")];
}

/** One fact as a launch lists it (`memory::fact_line`): `- about: text (by, day)`, each part on one line. */
export function factLine(fact: Fact): string {
  const about = flat(fact.about);
  const at = flat(fact.at);
  const who = [flat(fact.by), dayOf(at)].filter(Boolean);
  return `- ${about ? `${about}: ` : ""}${flat(fact.text)}${who.length > 0 ? ` (${who.join(", ")})` : ""}`;
}

/**
 * The facts a new session reads at launch (`memory::launch_block`): from the newest, one line each, until 20 lines or
 * 6,000 characters; the first line that would pass the budget stops the list, as the backend's does. `facts` is the
 * list as the backend answers it, the newest first, never a filtered or re-sorted view.
 */
export function launchNames(facts: readonly Fact[]): Set<string> {
  const names = new Set<string>();
  let used = 0;
  for (const fact of facts) {
    const size = [...factLine(fact)].length;
    if (names.size >= LAUNCH_FACT_LINES || used + size > LAUNCH_FACTS_CHARS) break;
    used += size;
    names.add(fact.name);
  }
  return names;
}

/**
 * How many characters of each scope's instructions a launch reads (`memory::launch_block`): every project's first,
 * then this project's, within one budget. Lengths in characters of the trimmed texts; past the budget the backend
 * cuts at a paragraph, so a cut text gives up to this many.
 */
export function launchReads(global: number, project: number, cap = LAUNCH_INSTRUCTIONS_CHARS) {
  const first = Math.min(global, cap);
  return { global: first, project: Math.min(project, cap - first) };
}

/** A lead-in this long at most ends at its colon ("Example-Frontend canvas: …"); a first sentence this long, at its stop. */
const LEAD_MAX = 100;
const SENTENCE_MAX = 140;
const ABBREVIATIONS = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|incl)$/i;

/**
 * What a fact's row leads with, in its text's own words: a short lead-in up to its colon (kept), else a short first
 * line or sentence; `rest` is all that follows, its spaces too. Nothing when the text gives none, or when it would be
 * the whole fact. Colons and stops inside brackets or
 * code (`{"allow":[…]}`, `(verified: …)`) do not count.
 */
export function factHead(text: string): { head: string; rest: string } | null {
  const source = text.trim();
  let depth = 0;
  let code = false;
  for (let i = 0; i < source.length && i <= SENTENCE_MAX; i++) {
    const c = source[i];
    if (c === "`") code = !code;
    if (code) continue;
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    if (depth > 0) continue;
    const next = source[i + 1];
    const ends = next === undefined || /\s/.test(next);
    if (c === "\n") return split(source, i);
    if (c === ":" && ends && i >= 2 && i <= LEAD_MAX) return split(source, i + 1);
    if (".!?".includes(c) && ends && !ABBREVIATIONS.test(source.slice(0, i))) return split(source, i + 1);
  }
  return null;
}

/** The two parts, which make the trimmed text again, character for character. */
function split(source: string, end: number) {
  const head = source.slice(0, end);
  const rest = source.slice(end);
  return head.trim() && rest.trim() ? { head, rest } : null;
}

export type FactSpan = { kind: "text" | "code"; text: string };

const EXTENSIONS = /\.(?:tsx?|jsx?|mjs|cjs|py|rs|json|md|sh|ps1|toml|ya?ml|sql|css|html|lock|txt|env|exe|dll)$/i;

/** A word that is code or a path, read in the mono face: a drive or home path, two slashes, a file, a constant, a call. */
function isCode(word: string): boolean {
  if (/^(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|%\w+%)/.test(word)) return true;
  if ((word.match(/[\\/]/g) ?? []).length >= 2) return true;
  if (EXTENSIONS.test(word) && /^[\w./\\@%+-]+$/.test(word)) return true;
  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?:=\S*)?$/.test(word) || /^[A-Z][A-Z0-9_]+=\S+$/.test(word)) return true;
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?:\(\))?$/.test(word)) return true;
  return /^\w+(?:\.\w+)+(?:\(\))?$/.test(word) && /[a-z][A-Z]/.test(word);
}

/**
 * A fact's text cut into prose and code: what is between backticks, and the words that are paths, files, constants or
 * identifiers, so the row can set them in the mono face. The backticks themselves go; nothing else changes.
 */
export function factSpans(text: string): FactSpan[] {
  const spans: FactSpan[] = [];
  const push = (kind: FactSpan["kind"], part: string) => {
    if (!part) return;
    const last = spans[spans.length - 1];
    if (last && last.kind === kind) last.text += part;
    else spans.push({ kind, text: part });
  };
  text.split(/(`[^`\n]+`)/).forEach((part, index) => {
    if (index % 2 === 1) return push("code", part.slice(1, -1));
    // Words keep the spaces between them; a word's closing punctuation stays prose.
    for (const piece of part.split(/(\s+)/)) {
      const [, lead = "", word = "", tail = ""] = /^([("'[{]*)(.*?)([)"'\]},;:.!?]*)$/s.exec(piece) ?? [];
      if (word && isCode(word)) {
        push("text", lead);
        push("code", word);
        push("text", tail);
      } else push("text", piece);
    }
  });
  return spans;
}

const DAY_MS = 86_400_000;

/** How many whole days old a fact is; null when its timestamp is no date. */
export function daysOld(at: string, now: number): number | null {
  const then = Date.parse(at);
  return Number.isNaN(then) ? null : Math.max(0, Math.floor((now - then) / DAY_MS));
}
