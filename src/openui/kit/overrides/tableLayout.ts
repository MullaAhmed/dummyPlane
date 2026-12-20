import { cellText, isElement } from "./tableSort";

/**
 * How a Table's columns share the width it is given. The kit's table lets the
 * browser size every column by its content, so five columns in a 528 px node
 * each got a fifth of it and every cell wrapped to three or four lines of two
 * words: nothing scanned. A table reads when its rows are short, so:
 *
 * - a column that never needs to wrap (figures, Tags, ids, sizes: every cell
 *   `SHORT_CELL` characters or fewer) is **fit**: as wide as its longest cell,
 *   never wrapped;
 * - the first column of names is the **lead**: what a row is called, in the
 *   text ink at weight 500. A column of codes ("COPY-01", "#3") is an index,
 *   not a name: the lead is the column after it;
 * - the first column of prose is the **host** (the lead itself, when no column
 *   is prose): it takes the room that is left. When the columns do not fit the
 *   width, the other columns of prose **fold** under it, from the last one
 *   back: each becomes a line of the host's cell, with its column's name. Then
 *   the short text columns, the same way. A row stays one thing to read
 *   across, and a column of Tags or figures is never folded: those are what
 *   the eye runs down.
 *
 * When even that does not fit, the table is **tight**: the host gives up its
 * floor and wraps down to its longest word, and the cells stand closer, so the
 * last column stays inside the output.
 *
 * The widths are estimates (a character is about 6.8 px at 13 px in the UI
 * sans), which is enough to decide what folds; the browser still lays the
 * columns out. With no width yet (before the first layout, or in a test), no
 * column folds.
 */

/** A cell this long or shorter never needs to wrap. */
export const SHORT_CELL = 18;
/** What a column of prose needs to read, and the lead a little more, in pixels. */
export const PROSE_WIDTH = 150;
export const LEAD_WIDTH = 180;
/** A character of the cell text, a cell's side padding, and a Tag's own, in pixels. */
const CHAR = 6.8;
const PAD = 24;
const TAG_PAD = 16;

export interface TableColumn {
  label: string;
  data: readonly unknown[];
}

export interface TablePlan {
  /** The column a row is called by, or -1 when every column is figures or Tags. */
  lead: number;
  /** The column that takes the room left and holds the folded ones: the first of prose, else the lead. */
  host: number;
  /** Per column: it never wraps, and is as wide as its content. */
  fit: boolean[];
  /** The columns drawn as lines of the host's cell, in the order written. */
  folded: number[];
  /** With every column folded that may, the rest still asks for more than the width given. */
  tight: boolean;
}

const blank = (value: unknown) => value == null || (typeof value === "string" && value.trim() === "");
/** "COPY-01", "NAV-2", "#3", "A": an index, not a name. */
const CODE = /^[#A-Z0-9][A-Z0-9#._/-]*$/;

export function planColumns(cols: readonly TableColumn[], numeric: readonly boolean[], available: number): TablePlan {
  const filled = cols.map((col) => col.data.filter((cell) => !blank(cell)));
  const longest = filled.map((cells) => Math.max(0, ...cells.map((cell) => cellText(cell).length)));
  const parts = filled.map((cells) => cells.length > 0 && cells.every(isElement));
  const fit = cols.map((_, i) => numeric[i] || parts[i] || longest[i] <= SHORT_CELL);
  const words = (i: number) => !numeric[i] && !parts[i];
  const codes = filled.map((cells) => cells.length > 0 && cells.every((cell) => typeof cell === "string" && CODE.test(cell.trim())));
  let lead = cols.findIndex((_, i) => words(i) && !codes[i]);
  if (lead < 0) lead = cols.findIndex((_, i) => words(i));
  const prose = cols.findIndex((_, i) => !fit[i]);
  const host = prose < 0 ? lead : prose;
  const width = cols.map((col, i) => (i === host ? LEAD_WIDTH + PAD : fit[i] ? Math.max(col.label.length, longest[i]) * CHAR + PAD + (parts[i] ? TAG_PAD : 0) : PROSE_WIDTH + PAD));
  const folded: number[] = [];
  let need = width.reduce((sum, w) => sum + w, 0);
  if (available > 0 && host >= 0) {
    const fold = (keep: (i: number) => boolean) => {
      for (let i = cols.length - 1; i >= 0 && need > available; i--) {
        if (i === host || i === lead || folded.includes(i) || !keep(i)) continue;
        folded.push(i);
        need -= width[i];
      }
    };
    fold((i) => !fit[i]);
    fold((i) => fit[i] && words(i));
  }
  return { lead, host, fit, folded: folded.sort((a, b) => a - b), tight: available > 0 && need > available };
}
