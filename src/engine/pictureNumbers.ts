/**
 * A message's pictures by their numbers, between the Chat view's page and the engine. The page writes a picture into its
 * words as a link to a record of it, and the engine would tell the agent of it by its file's name: every pasted picture is
 * called image.png. So what the page sends says `[Image 2]` (`./imageRefs`), as the card sends it, and what it shows of a
 * sent message has the page's own links again, by number, whichever view sent it.
 */
import { imageRef } from "./imageRefs";

interface Attached {
  type: string;
  id: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
  source?: unknown;
}
type Rec = { kind: string; contextId: string; attachmentId?: unknown; screenshotContextId?: unknown };
interface Context {
  version: 1;
  records: readonly Rec[];
}
/** What is read of a message, as the page and the engine have it (`OrchestrationMessage`). */
export interface NumberedMessage {
  text: string;
  context?: Context | undefined;
  attachments?: readonly Attached[] | undefined;
}
type Words = Pick<NumberedMessage, "text" | "context">;

/** A link of the page's to a picture, or a number: one a Markdown link of the person's starts with is their own words. */
const PICTURE = /!?\[[^[\]\n]{0,512}\]\(t3-context:\/\/v1\/image\/([A-Za-z0-9_-]{1,128})\)|\[Image ([1-9]\d{0,2})\](?!\((?:t3-context|https?):)/g;
/** Code, a fence never closed included: the page draws a link in it as its letters. */
const CODE = /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n {0,3}\1[^\n]*$|$(?![\s\S]))|$(?![\s\S]))|(`+)(?:[^`]|[^`][\s\S]*?[^`])\2(?!`)/gm;

const picturesOf = ({ attachments }: NumberedMessage) => attachments?.filter(({ type }) => type === "image") ?? [];
const nameOf = (number: number) => `Image ${number}`;
const linkOf = (number: number, contextId: string) => `![${nameOf(number)}](t3-context://v1/image/${contextId})`;

/** The place of the picture a record is of, from 1; 0 for any other record. */
const placer = (pictures: readonly Attached[], records: readonly Rec[]) => {
  const places = new Map(records.map((record) => [record.contextId, record.kind === "image" ? pictures.findIndex(({ id }) => id === record.attachmentId) + 1 : 0]));
  return (contextId: string) => places.get(contextId) ?? 0;
};

function outsideCode(text: string, change: (words: string) => string): string {
  if (!text.includes("`") && !text.includes("~~~")) return change(text);
  let out = "";
  let end = 0;
  for (const code of text.matchAll(CODE)) {
    out += change(text.slice(end, code.index)) + code[0];
    end = code.index + code[0].length;
  }
  return out + change(text.slice(end));
}

/**
 * What the page sends, as the card would send it (`toEngine`, `./picked`): each picture by its number, and no record of one
 * but of what was picked in the browser, whose own record names it.
 */
export function sentByNumber(message: NumberedMessage): Words {
  const { text, context } = message;
  const pictures = picturesOf(message);
  if (!context || pictures.length === 0) return { text, ...(context ? { context } : {}) };
  const placeOf = placer(pictures, context.records);
  const picked = new Set(context.records.map((record) => record.screenshotContextId));
  const records = context.records.filter(({ contextId }) => placeOf(contextId) === 0 || picked.has(contextId));
  return {
    text: text.replace(PICTURE, (whole, contextId?: string) => (contextId && placeOf(contextId) ? imageRef(placeOf(contextId)) : whole)),
    ...(records.length > 0 || Object.keys(context).length > 2 ? { context: { ...context, records } } : {}),
  };
}

/** A sent message as the page shows one: each number with a picture behind it is the page's link to it. */
export function shownByNumber(message: NumberedMessage): Words {
  const { text, context } = message;
  const pictures = picturesOf(message);
  const as = { text, ...(context ? { context } : {}) };
  if (pictures.length === 0) return as;
  const placeOf = placer(pictures, context?.records ?? []);
  const records: Rec[] = (context?.records ?? []).map((record) => (placeOf(record.contextId) ? { ...record, label: nameOf(placeOf(record.contextId)) } : record));
  const known = new Map(records.flatMap(({ contextId }) => (placeOf(contextId) ? [[placeOf(contextId), contextId] as const] : [])));
  const recordOf = (number: number) => {
    const { id, type: _, ...about } = pictures[number - 1]!;
    const had = known.get(number);
    if (had) return had;
    const contextId = `image_${id.replace(/[^A-Za-z0-9_-]/g, "-")}`.slice(0, 128);
    known.set(number, contextId);
    records.push({ version: 1, kind: "image", contextId, label: nameOf(number), attachmentId: id, ...about } as Rec);
    return contextId;
  };
  const words = outsideCode(text, (part) =>
    part.replace(PICTURE, (whole, contextId?: string, digits?: string) => {
      const number = contextId ? placeOf(contextId) : Number(digits);
      return number > 0 && number <= pictures.length ? linkOf(number, contextId ?? recordOf(number)) : whole;
    }),
  );
  return records.length > 0 ? { text: words, context: { ...(context ?? { version: 1 }), records } } : as;
}

/** Words copied out of a shown message, which say `[Image 1]` to any other program: here each is the link to its record again. */
export function linkedByNumber(text: string, records: readonly (Rec & { label?: unknown })[]): string {
  const known = new Map(records.flatMap(({ kind, label, contextId }) => (kind === "image" ? [[label, contextId] as const] : [])));
  return outsideCode(text, (part) =>
    part.replace(PICTURE, (whole, _contextId?: string, digits?: string) => {
      const contextId = digits ? known.get(nameOf(Number(digits))) : undefined;
      return contextId ? linkOf(Number(digits), contextId) : whole;
    }),
  );
}
