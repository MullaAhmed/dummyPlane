/**
 * The references to a message's pictures in its words: `[Image 1]` is the first picture that goes with it, `[Image 2]`
 * the second. The number is the picture's place among them and nothing else is kept, so the words read the same to the
 * agent (which gets them as they are, with the pictures in that order), in the queue, in a field put back after a restart
 * and in a chat opened again. A number with no picture behind it is plain words.
 */

const REF = /\[Image ([1-9]\d{0,2})\]/g;

export const imageRef = (number: number) => `[Image ${number}]`;

export interface Piece {
  text: string;
  /** Where it starts in the whole. */
  at: number;
  /** A reference: the number of its picture, from 1. */
  image?: number;
}

/** The words cut at their references; `images` is how many pictures go with them. */
export function piecesOf(text: string, images: number): Piece[] {
  const pieces: Piece[] = [];
  let end = 0;
  if (images > 0)
    for (const found of text.matchAll(REF)) {
      const image = Number(found[1]);
      if (image > images) continue;
      if (found.index > end) pieces.push({ text: text.slice(end, found.index), at: end });
      pieces.push({ text: found[0], at: found.index, image });
      end = found.index + found[0].length;
    }
  if (end < text.length) pieces.push({ text: text.slice(end), at: end });
  return pieces;
}

/** Picture `gone` of `images` is taken off: its references go, those of the pictures after it count one less. */
export function withoutImage(text: string, gone: number, images: number): string {
  if (gone < 1 || gone > images) return text;
  return text.replace(/( ?)\[Image ([1-9]\d{0,2})\]( ?)/g, (whole, before: string, digits: string, after: string) => {
    const number = Number(digits);
    if (number > images || number < gone) return whole;
    if (number > gone) return `${before}${imageRef(number - 1)}${after}`;
    return before && after ? " " : "";
  });
}

/** The words of a message whose `images` pictures now come after `by` others. */
export const shiftImages = (text: string, by: number, images: number): string =>
  piecesOf(text, images)
    .map((piece) => (piece.image ? imageRef(piece.image + by) : piece.text))
    .join("");

/** The words alone, for a message that comes back without its pictures. */
export function withoutImages(text: string, images: number): string {
  let left = text;
  for (let number = images; number > 0; number--) left = withoutImage(left, number, number);
  return left;
}

/** What goes in at the cursor for `added` pictures attached after the `have` there are, kept apart from the words around. */
export function refsToInsert(text: string, start: number, end: number, have: number, added: number): string {
  const refs = Array.from({ length: added }, (_, i) => imageRef(have + i + 1)).join(" ");
  return `${start > 0 && !/\s/.test(text[start - 1]!) ? " " : ""}${refs}${end < text.length && /\s/.test(text[end]!) ? "" : " "}`;
}

/** The reference a Backspace (`back`) or a Delete at `caret` would cut into: it goes whole, as the chip it is drawn as. */
export function refBeside(text: string, caret: number, images: number, back: boolean): { start: number; end: number } | null {
  for (const { at, text: words, image } of piecesOf(text, images)) {
    if (image === undefined) continue;
    const end = at + words.length;
    if (back ? caret > at && caret <= end : caret >= at && caret < end) return { start: at, end };
  }
  return null;
}
