/**
 * A chat has one draft, written in two fields: its card's here, and the page's in the Chat view (`./drafts.ts` is the app's
 * side, t3/drafts.ts the page's). What both sides need of it, plain data in and out: how it travels, and how two versions
 * become one when both fields changed, so that newer words never fall to older ones.
 *
 * The words name a picture by its place, `[Image 2]` (`@/engine/imageRefs`). A place moves when a picture goes, so two
 * versions are only compared with each reference held as one letter of its own that stands for the picture itself.
 */

import { readPicked, type Picked } from "../../engine/picked";

/** A file of the draft. The engine has it under `uploadedId`: both fields sent it to the same engine, so either may name it. */
export interface DraftFile {
  /** The same in both fields. */
  id: string;
  type: "image" | "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  uploadedId?: string;
  /** A picture is drawn from its bytes, and a file not up yet goes up from them. They pass between the two windows as they are, stored by neither. */
  bytes?: File;
  /** It did not go up, and why. */
  failed?: string;
  /** Something picked in the browser: what this picture is of (`@/engine/picked`). */
  pick?: Picked;
}

export interface SharedDraft {
  text: string;
  files: DraftFile[];
}

/** What the page's field can hold and the card's cannot: said on the card, as it stays in the page. */
export const ELSEWHERE = ["terminal", "review", "page", "chat", "machine", "reply"] as const;
export type Elsewhere = (typeof ELSEWHERE)[number];

const REF = /\[Image ([1-9]\d{0,2})\]/g;

/** One letter for each picture, none of them in the words given. */
export function lettersFor(...texts: string[]) {
  const taken = new Set(texts.flatMap((text) => [...text]));
  const byId = new Map<string, string>();
  const byLetter = new Map<string, string>();
  let next = 0xe000;
  return {
    of(id: string): string {
      const known = byId.get(id);
      if (known) return known;
      while (taken.has(String.fromCharCode(next))) next++;
      const letter = String.fromCharCode(next++);
      byId.set(id, letter);
      byLetter.set(letter, id);
      return letter;
    },
    idOf: (letter: string) => byLetter.get(letter),
  };
}
export type Letters = ReturnType<typeof lettersFor>;

const imagesOf = (files: readonly DraftFile[]) => files.filter((file) => file.type === "image").map((file) => file.id);

/** `[Image 2]` as the letter of the second picture. A number with no picture behind it is plain words. */
export function toLetters({ text, files }: SharedDraft, letters: Letters): string {
  const images = imagesOf(files);
  return text.replace(REF, (whole, number: string) => (images[Number(number) - 1] === undefined ? whole : letters.of(images[Number(number) - 1]!)));
}

/** And back, by the places the pictures have now. The reference of one that is gone goes with it. */
export function fromLetters(lettered: string, files: readonly DraftFile[], letters: Letters): string {
  const images = imagesOf(files);
  return Array.from(lettered, (letter) => {
    const id = letters.idOf(letter);
    if (id === undefined) return letter;
    const at = images.indexOf(id);
    return at < 0 ? "" : `[Image ${at + 1}]`;
  }).join("");
}

export interface Splice {
  start: number;
  end: number;
  text: string;
}

/** The one stretch of `from` that differs in `to`, and what stands there instead. */
export function spliceOf(from: string, to: string): Splice {
  const most = Math.min(from.length, to.length);
  let start = 0;
  while (start < most && from[start] === to[start]) start++;
  let same = 0;
  while (same < most - start && from[from.length - 1 - same] === to[to.length - 1 - same]) same++;
  return { start, end: from.length - same, text: to.slice(start, to.length - same) };
}

/** Both changes to `base`. Where they touch the same words both are kept, `theirs` first; words one side took out are not brought back by the other. */
export function mergeText(base: string, mine: string, theirs: string): string {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  const a = spliceOf(base, mine);
  const b = spliceOf(base, theirs);
  if (a.end <= b.start && !(a.start === b.start && a.end === b.end)) return base.slice(0, a.start) + a.text + base.slice(a.end, b.start) + b.text + base.slice(b.end);
  if (b.end <= a.start && !(a.start === b.start && a.end === b.end)) return base.slice(0, b.start) + b.text + base.slice(b.end, a.start) + a.text + base.slice(a.end);
  const [start, end] = [Math.min(a.start, b.start), Math.max(a.end, b.end)];
  const both = [b.text, a.text].filter((text, i, all) => text !== "" && all.indexOf(text) === i);
  return base.slice(0, start) + both.join(both.length > 1 && !/\s$/.test(b.text) ? "\n" : "") + base.slice(end);
}

/** `theirs`, with what this side added and took off since `base`. */
function mergeFiles(base: readonly DraftFile[], mine: readonly DraftFile[], theirs: readonly DraftFile[]): DraftFile[] {
  const has = (files: readonly DraftFile[], id: string) => files.some((file) => file.id === id);
  // The one that is up says so for both.
  const up = (file: DraftFile) => (file.uploadedId ? file : (mine.find(({ id, uploadedId }) => id === file.id && uploadedId) ?? file));
  return [...theirs.filter(({ id }) => has(mine, id) || !has(base, id)).map(up), ...mine.filter(({ id }) => !has(base, id) && !has(theirs, id))];
}

export function mergeDrafts(base: SharedDraft, mine: SharedDraft, theirs: SharedDraft): SharedDraft {
  const letters = lettersFor(base.text, mine.text, theirs.text);
  const files = mergeFiles(base.files, mine.files, theirs.files);
  return { files, text: fromLetters(mergeText(toLetters(base, letters), toLetters(mine, letters), toLetters(theirs, letters)), files, letters) };
}

const filesKey = (files: readonly DraftFile[]) => JSON.stringify(files.map(({ id, uploadedId, failed }) => [id, uploadedId ?? null, failed ?? null]));

/** Whether nothing is to be told: the same words, the same files, as far up. */
export const sameDraft = (a: SharedDraft, b: SharedDraft) => a.text === b.text && filesKey(a.files) === filesKey(b.files);

export const EMPTY: SharedDraft = { text: "", files: [] };
export const isEmpty = ({ text, files }: SharedDraft) => text === "" && files.length === 0;

const str = (value: unknown, most: number): value is string => typeof value === "string" && value.length <= most;

/** A file the page said, checked. */
export function readDraftFile(said: unknown): DraftFile | null {
  const { id, type, name, mimeType, sizeBytes, uploadedId, bytes, failed, pick: told } = (said ?? {}) as Record<string, unknown>;
  if (!str(id, 200) || !id || (type !== "image" && type !== "file") || !str(name, 1000) || !str(mimeType, 200) || typeof sizeBytes !== "number") return null;
  const pick = told === undefined ? null : readPicked(told);
  return {
    id,
    type,
    name,
    mimeType,
    sizeBytes,
    ...(str(uploadedId, 200) && uploadedId ? { uploadedId } : {}),
    ...(typeof File !== "undefined" && bytes instanceof File ? { bytes } : {}),
    ...(str(failed, 1000) ? { failed } : {}),
    ...(pick?.id === id && type === "image" ? { pick } : {}),
  };
}

/** A new chat's unsent page (it has no card yet), as it is kept over a restart. `session` is the page's own record of it. */
export interface NewDraft {
  draftId: string;
  session: Record<string, unknown>;
  /** The page's own words: they name their files by id. */
  prompt: string;
  files: DraftFile[];
}

export function readNewDrafts(said: unknown): NewDraft[] | null {
  if (!Array.isArray(said)) return null;
  return said.slice(-50).flatMap((one): NewDraft[] => {
    const { draftId, session, prompt, files } = (one ?? {}) as Record<string, unknown>;
    if (!str(draftId, 200) || !draftId || !session || typeof session !== "object" || typeof prompt !== "string" || !Array.isArray(files)) return [];
    return [{ draftId, session: session as Record<string, unknown>, prompt, files: files.flatMap((file) => readDraftFile(file) ?? []) }];
  });
}
