import { isNoteName } from "@/notes/names";
import { MAX_ABOUT_CHARS, type Fact } from "./ipc";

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

export interface FactGroup {
  about: string;
  facts: Fact[];
}

/** The facts by subject. They come the newest first, and stay so: a subject stands where its newest fact does. */
export function groupFacts(facts: readonly Fact[]): FactGroup[] {
  const groups = new Map<string, Fact[]>();
  for (const fact of facts) {
    const about = aboutOf(fact.about);
    const group = groups.get(about);
    if (group) group.push(fact);
    else groups.set(about, [fact]);
  }
  return [...groups].map(([about, grouped]) => ({ about, facts: grouped }));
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

const DAY_MS = 86_400_000;

/** How many whole days old a fact is; null when its timestamp is no date. */
export function daysOld(at: string, now: number): number | null {
  const then = Date.parse(at);
  return Number.isNaN(then) ? null : Math.max(0, Math.floor((now - then) / DAY_MS));
}
