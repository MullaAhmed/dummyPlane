import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { commentOnDiff, followComment, type LineComment } from "@/engine/code/comments";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { DiffRow, MAX_LINES } from "@/review/DiffRow";
import { onGridKey, rove } from "@/review/gridKeys";
import { reviewMessages } from "@/review/messages";
import { rowKeys, type DiffLine } from "@/review/review";
import { changesMessages } from "./messages";
import type { KeptComment } from "./view";

const takesComment = (line: DiffLine) => line.kind === "add" || line.kind === "ctx" || line.kind === "del";
/** The three columns before a line's text: its numbers and its sign. A drag that starts there picks lines. */
const GUTTER = "[data-diff-line] > :nth-child(-n + 3)";

interface Range {
  from: number;
  to: number;
}
/** The field open over some rows; `id` when it changes a comment already kept. */
interface Writing extends Range {
  id?: string;
  note: string;
}

let written = 0;
const newId = () => `c${Date.now().toString(36)}-${(written += 1)}`;

interface Props {
  path: string;
  lines: readonly DiffLine[];
  /** The comments of this file; each stands under the last line it quotes, while that code is there. */
  comments: readonly KeptComment[];
  onKeep: (comment: LineComment) => void;
  onRemove: (id: string) => void;
  onWriting: (writing: boolean) => void;
}

/**
 * One file's diff, with comments: a press or Enter on a line writes on it; Shift with the arrows or a click, or a drag over
 * the numbers, on several.
 */
export function DiffGrid({ path, lines, comments, onKeep, onRemove, onWriting }: Props) {
  const t = useMessages(changesMessages);
  const shown = useMemo(() => lines.slice(0, MAX_LINES), [lines]);
  const keys = useMemo(() => rowKeys(shown), [shown]);
  const grid = useRef<HTMLDivElement>(null);
  const hint = useId();
  const [picked, setPicked] = useState<Range | null>(null);
  const [writing, setWriting] = useState<Writing | null>(null);
  /** The line a Shift pick starts from. */
  const anchor = useRef<number | null>(null);
  /** A drag over the numbers under way, from its first line. */
  const drag = useRef<{ from: number; to: number } | null>(null);

  const busy = writing !== null;
  useEffect(() => {
    if (!busy) return;
    onWriting(true);
    return () => onWriting(false);
  }, [busy, onWriting]);

  // Read latest inside the rows' one callback: the memoised rows are not drawn again when a pick moves.
  const latest = useRef({ picked, shown });
  latest.current = { picked, shown };
  const write = useCallback((line: DiffLine) => {
    const at = latest.current.shown.indexOf(line);
    const range = latest.current.picked;
    const over = range && at >= range.from && at <= range.to ? range : { from: at, to: at };
    setPicked(null);
    anchor.current = null;
    setWriting({ ...over, note: "" });
  }, []);

  useEffect(() => {
    const release = () => {
      const dragged = drag.current;
      drag.current = null;
      if (!dragged || dragged.from === dragged.to) return;
      setPicked(null);
      setWriting({ from: Math.min(dragged.from, dragged.to), to: Math.max(dragged.from, dragged.to), note: "" });
    };
    window.addEventListener("pointerup", release);
    return () => window.removeEventListener("pointerup", release);
  }, []);

  // A diff read again keeps the grid but not always its lines: one tab stop, on the line it was while that one is there.
  useEffect(() => {
    const root = grid.current;
    if (!root) return;
    const stops = [...root.querySelectorAll<HTMLElement>("[data-diff-cell]")];
    if (stops.length === 0) return;
    const kept = root.querySelector<HTMLElement>(`[data-diff-index="${root.dataset.stop}"] [data-diff-cell]`) ?? stops[0];
    for (const cell of stops) cell.tabIndex = cell === kept ? 0 : -1;
  }, [shown]);

  const cellOf = (row: number) => grid.current?.querySelector<HTMLElement>(`[data-diff-index="${row}"] [data-diff-cell]`) ?? null;
  const rowOf = (element: Element) => Number(element.closest<HTMLElement>("[data-diff-index]")?.dataset.diffIndex ?? -1);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const cell = event.target as HTMLElement;
    if (!cell.hasAttribute("data-diff-cell")) return;
    if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      anchor.current ??= rowOf(cell);
      const cells = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-diff-cell]")];
      const next = cells[cells.indexOf(cell) + (event.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      rove(event.currentTarget, next);
      const to = rowOf(next);
      setPicked({ from: Math.min(anchor.current, to), to: Math.max(anchor.current, to) });
      return;
    }
    if (event.key === "Escape" && picked) {
      // Ours: the pane stays open.
      event.preventDefault();
      setPicked(null);
      anchor.current = null;
      return;
    }
    if (event.key !== "Enter" && event.key !== "Shift") {
      setPicked(null);
      anchor.current = null;
    }
    onGridKey(event);
  };

  const onPointerDown = (row: number) => (event: PointerEvent) => {
    if (event.button !== 0 || !(event.target as Element).closest(GUTTER) || !takesComment(shown[row])) return;
    // Lines are picked, not their text.
    event.preventDefault();
    drag.current = { from: row, to: row };
  };
  const onPointerEnter = (row: number) => () => {
    const dragged = drag.current;
    if (!dragged || row === dragged.to) return;
    dragged.to = row;
    setPicked({ from: Math.min(dragged.from, row), to: Math.max(dragged.from, row) });
  };

  const places = new Map<number, KeptComment[]>();
  for (const kept of comments) {
    const place = followComment(shown, kept.comment);
    if (place) places.set(place.to, [...(places.get(place.to) ?? []), kept]);
  }
  const firstStop = shown.findIndex(takesComment);
  const inRange = (row: number) => {
    const range = writing ?? picked;
    return range !== null && row >= range.from && row <= range.to && takesComment(shown[row]);
  };
  const done = (note: string) => {
    if (!writing) return;
    const back = cellOf(writing.to);
    setWriting(null);
    // Kept or cancelled, the keyboard goes back to the line, not to the page.
    if (back && grid.current) rove(grid.current, back);
    if (!note) return;
    const comment = commentOnDiff({ id: writing.id ?? newId(), path, lines: shown, from: writing.from, to: writing.to, note });
    if (comment) onKeep(comment);
  };

  return (
    <>
      <span id={hint} className="sr-only">
        {t.diffKeys}
      </span>
      <div
        ref={grid}
        role="grid"
        aria-label={reviewMessages.diffLabel(path)}
        aria-describedby={hint}
        onKeyDown={onKeyDown}
        onFocus={(event) => event.target.hasAttribute("data-diff-cell") && rove(event.currentTarget, event.target)}
        className="@container min-w-0 flex-1 overflow-auto font-mono text-xs leading-normal"
      >
        {/* As wide as the longest line, so a line's tint and its comments reach the end of a sideways scroll. */}
        <div data-diff-sheet="" className="w-max min-w-full">
          {shown.map((line, row) => (
            <Fragment key={keys[row]}>
              <div
                role="row"
                data-diff-index={row}
                data-picked={inRange(row) || undefined}
                onPointerDown={onPointerDown(row)}
                onPointerEnter={onPointerEnter(row)}
                onClickCapture={(event) => {
                  const from = Number(grid.current?.dataset.stop ?? -1);
                  if (!event.shiftKey || from < 0 || !takesComment(line)) return;
                  event.stopPropagation();
                  setPicked(null);
                  setWriting({ from: Math.min(from, row), to: Math.max(from, row), note: "" });
                }}
                className="relative data-[picked]:after:pointer-events-none data-[picked]:after:absolute data-[picked]:after:inset-0 data-[picked]:after:border-l-2 data-[picked]:after:border-dp-accent data-[picked]:after:bg-dp-accent/10"
              >
                <DiffRow cell line={line} tabbable={row === firstStop} onRemark={takesComment(line) ? write : undefined} />
              </div>
              {(places.get(row) ?? []).map(({ comment }) =>
                writing?.id === comment.id ? null : (
                  <div key={comment.id} role="row">
                    <div role="gridcell" data-comment={comment.id} className="sticky left-0 my-1 ml-22 w-[min(36rem,calc(100cqi-6.25rem))] rounded-md bg-dp-accent-soft px-2 py-1 font-sans dp-on-soft">
                      <p className="text-(length:--text-ui) leading-5 break-words whitespace-pre-wrap text-dp-text">{comment.note}</p>
                      <div className="flex items-center gap-1">
                        <span className="mr-auto font-mono text-xs text-dp-text-2">{comment.range}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={writing !== null}
                          onClick={() => {
                            const place = followComment(shown, comment);
                            if (place) setWriting({ ...place, id: comment.id, note: comment.note });
                          }}
                        >
                          {t.edit}
                        </Button>
                        <Button type="button" variant="ghost" size="xs" aria-label={t.removeOf(comment.range)} onClick={() => onRemove(comment.id)}>
                          {t.remove}
                        </Button>
                      </div>
                    </div>
                  </div>
                ),
              )}
              {writing?.to === row && (
                <div role="row">
                  {/* As wide as what is in sight, not as the longest line. */}
                  <div role="gridcell" className="sticky left-0 w-[min(42rem,100cqi)] py-1 pr-3 pl-22 font-sans">
                    <CommentField
                      // The range as the comment will name it.
                      label={t.commentLabel(commentOnDiff({ id: "", path, lines: shown, from: writing.from, to: writing.to, note: "" })?.range ?? "")}
                      note={writing.note}
                      onDone={done}
                    />
                  </div>
                </div>
              )}
            </Fragment>
          ))}
          {lines.length > MAX_LINES && (
            <div role="row">
              <p role="gridcell" className="px-3 py-2 font-sans text-(length:--text-ui) leading-5 text-dp-text-2">
                {reviewMessages.moreLines(lines.length - MAX_LINES)}
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function CommentField({ label, note, onDone }: { label: string; note: string; onDone: (note: string) => void }) {
  const t = useMessages(changesMessages);
  const [text, setText] = useState(note);
  return (
    <Input
      autoFocus
      aria-label={label}
      placeholder={t.commentPlaceholder}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) onDone(text.trim());
        if (event.key === "Escape") {
          event.preventDefault();
          onDone("");
        }
      }}
      className={cn("h-8 rounded-md text-(length:--text-ui)")}
    />
  );
}
