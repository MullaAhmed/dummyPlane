/**
 * How a Table of the kit orders and aligns its cells (card B2 of the
 * output-nodes plan): the sort the old Table had, on the kit's column-oriented
 * data, with numbers that carry a unit ("48 s", "64%", "−6 s") counted as numbers.
 */

/** A cell is a string, a number, nothing, or a component (a Tag): `{ type: "element", props }`. */
export const isElement = (value: unknown): value is { type: "element"; typeName: string; props: Record<string, unknown> } =>
  typeof value === "object" && value !== null && (value as { type?: unknown }).type === "element";

/** The words of a cell: a component by the text it shows (a Tag by its text, a MetricIndicator by its value). */
export const cellText = (value: unknown): string =>
  value == null ? "" : typeof value === "number" ? value.toLocaleString("en-US") : isElement(value) ? cellText(value.props.text ?? value.props.label ?? value.props.value) : String(value);

/** "48 s", "64%", "+12", "−6 s", "$1,204.50", "1.2 MB": a number, perhaps signed, with at most a short unit around it. */
const MEASURE = /^\s*([+\-−–])?\s*[$€£]?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(%|[a-zA-Zµ°/]{0,6})?\s*$/;

/** The number a cell stands for: a number, or text that is a number with a unit; null for anything else. */
export function numberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const m = MEASURE.exec(value);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ""));
  return m[1] && m[1] !== "+" ? -n : n;
}

const blank = (value: unknown) => value == null || (typeof value === "string" && value.trim() === "");

/** Whether a column holds numbers only, blanks aside: it aligns right, in figures. A Col may say so itself (type "number"). */
export function isNumericColumn(cells: readonly unknown[], type?: unknown): boolean {
  if (type === "string" || type === "action") return false;
  const filled = cells.filter((cell) => !blank(cell));
  if (filled.length === 0) return false;
  return type === "number" || filled.every((cell) => numberOf(cell) !== null);
}

/** What a cell sorts by: a number as a number, anything else (a Tag too) by its words, blanks last. */
export const sortValue = (value: unknown): number | string | null => {
  const n = numberOf(value);
  if (n !== null) return n;
  const text = cellText(value).trim();
  return text ? text : null;
};

const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });

/** Numbers before words, numbers by value, words as people count (item 9 before item 10), blanks last. */
export function compareCells(a: unknown, b: unknown): number {
  const [x, y] = [sortValue(a), sortValue(b)];
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  if (typeof x === "number" && typeof y === "number") return x - y;
  if (typeof x === "number") return -1;
  if (typeof y === "number") return 1;
  return collator.compare(x, y);
}

export interface Sort {
  column: number;
  descending: boolean;
}

/** `rows` ordered by `sort`: blanks last either way, equal cells in the order written; as written when there is no sort. */
export function sortRows<T extends readonly unknown[]>(rows: readonly T[], sort: Sort | null): T[] {
  if (!sort) return [...rows];
  const order = rows.map((row, at) => ({ row, at }));
  order.sort((a, b) => {
    const gap = (sortValue(a.row[sort.column]) === null ? 1 : 0) - (sortValue(b.row[sort.column]) === null ? 1 : 0);
    if (gap) return gap;
    return (sort.descending ? -1 : 1) * compareCells(a.row[sort.column], b.row[sort.column]) || a.at - b.at;
  });
  return order.map(({ row }) => row);
}

/** Past FOLD_ROWS + FOLD_SLACK rows a Table shows FOLD_ROWS and a button for the rest; a row or two more show whole. */
export const FOLD_ROWS = 8;
export const FOLD_SLACK = 2;
