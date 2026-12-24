import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { piecesOf, refBeside, refsToInsert } from "@/engine/imageRefs";
import type { SentFile } from "@/engine/sentMessages";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { PictureRef, REF_CHIP } from "./Picture";

/** Words that were sent, each reference to one of their pictures a chip that opens it. */
export function RefText({ text, pictures }: { text: string; pictures: readonly SentFile[] }) {
  const pieces = useMemo(() => piecesOf(text, pictures.length), [text, pictures.length]);
  return pieces.map((piece) => (piece.image ? <PictureRef key={piece.at} file={pictures[piece.image - 1]!} text={piece.text} /> : piece.text));
}

/**
 * The chips behind the message field. The field stays a plain textarea, so its typing, undo, spell check and input methods
 * are the browser's: this lays the same words, unseen, under it, and paints a chip where a reference stands. It must wrap
 * as the field does: the same text styles (`className`), the field's own width without its scrollbar, and its scroll.
 */
export function RefLayer({ draft, images, fieldRef, className }: { draft: string; images: number; fieldRef: RefObject<HTMLTextAreaElement | null>; className: string }) {
  const pieces = useMemo(() => piecesOf(draft, images), [draft, images]);
  const layer = useRef<HTMLDivElement>(null);
  const any = pieces.some((piece) => piece.image);
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!any || !field) return;
    const follow = () => {
      if (!layer.current) return;
      layer.current.style.width = `${field.clientWidth}px`;
      layer.current.scrollTop = field.scrollTop;
    };
    follow();
    field.addEventListener("scroll", follow);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(follow);
    watch?.observe(field);
    return () => {
      field.removeEventListener("scroll", follow);
      watch?.disconnect();
    };
  }, [any, draft, fieldRef]);
  if (!any) return null;
  return (
    <div ref={layer} aria-hidden data-chat-refs="" className={`pointer-events-none absolute inset-y-0 left-0 overflow-hidden break-words whitespace-pre-wrap text-transparent ${className}`}>
      {pieces.map((piece) =>
        piece.image ? (
          <mark key={piece.at} className={`${REF_CHIP} text-transparent`}>
            {piece.text}
          </mark>
        ) : (
          piece.text
        ),
      )}
      {/* A last line break draws no line by itself in a div; the field gives it one. */}
      {"\u200b"}
    </div>
  );
}

/** Puts words in at the field's cursor as typing would, so the browser's own undo takes them back; else through `setDraft`. */
function insert(field: HTMLTextAreaElement, words: string, setDraft: (text: string) => void) {
  const { selectionStart, selectionEnd, value } = field;
  field.focus();
  field.setSelectionRange(selectionStart, selectionEnd);
  if (typeof document.execCommand === "function" && document.execCommand("insertText", false, words)) return;
  setDraft(value.slice(0, selectionStart) + words + value.slice(selectionEnd));
}

/**
 * The references in the message field: `add` puts those of pictures just attached where the cursor is, and a Backspace or
 * a Delete beside one takes it whole. The picture stays: only its own Remove takes it off.
 */
export function useRefs(fieldRef: RefObject<HTMLTextAreaElement | null>, images: number, setDraft: (text: string) => void) {
  useNativeKeyDown(fieldRef, (event) => {
    const field = fieldRef.current;
    if (!field || event.isComposing || (event.key !== "Backspace" && event.key !== "Delete") || field.selectionStart !== field.selectionEnd) return;
    const beside = refBeside(field.value, field.selectionStart, images, event.key === "Backspace");
    // Selected, the key itself deletes it: one step for the browser's undo.
    if (beside) field.setSelectionRange(beside.start, beside.end);
  });
  return (added: number) => {
    const field = fieldRef.current;
    if (!field || added === 0) return;
    const words = refsToInsert(field.value, field.selectionStart, field.selectionEnd, images, added);
    insert(field, words, setDraft);
    // Before a space that was there, the cursor goes past it: the next word typed does not stick to the chip.
    if (!words.endsWith(" ")) field.setSelectionRange(field.selectionEnd + 1, field.selectionEnd + 1);
  };
}
