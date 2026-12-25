import { defineComponent } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { Table as KitTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@openuidev/react-ui/Table";
import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { z } from "zod/v4";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { openuiMessages } from "../../messages";
import { Inline } from "./Inline";
import { planColumns } from "./tableLayout";
import { cellText, FOLD_ROWS, FOLD_SLACK, isElement, isNumericColumn, sortRows, type Sort } from "./tableSort";

/**
 * `Table([Col(label, data, type?)])`, the kit's own signature, drawn with the
 * kit's table parts (card B2 of the output-nodes plan). What the kit does not
 * do is what dummyPlane's own table always did, and the kit's ten-row pager
 * (grey on grey, 1.88:1) is gone with it:
 *
 * - a click on a header sorts by that column, again the other way, a third
 *   time as written; blanks stay last;
 * - past ten rows the table shows eight and a button for the rest ("Show all
 *   N rows"); a row or two more than eight show whole;
 * - a column of numbers, with or without a unit ("48 s", "64%"), aligns right
 *   in mono tabular figures, its header too;
 * - a cell that is a component (a Tag) keeps its own width;
 * - its columns share the width by what they hold (`./tableLayout.ts`): figures, Tags and short cells never wrap, the first
 *   column of names is the row's lead, and when the columns do not fit, the columns of prose fold under the first of them as lines of
 *   their own, each with its column's name;
 * - the head stays at the top of the output while its rows scroll under it (`.dp-table-container`, kit.css): the kit's own
 *   container is a scroller, and a sticky head sticks to the nearest one, which here would be a box that never scrolls.
 */

/** The kit's Col, as the parser hands it over: `{ props: { label, data, type } }`. */
interface ColElement {
  props?: { label?: unknown; data?: unknown; type?: unknown };
}

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value]);
const blank = (value: unknown) => value == null || (typeof value === "string" && value.trim() === "");

/** The width the table is given, in pixels: 0 until it is laid out (and where nothing lays out, as in a test). */
function useWidth(box: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const read = () => setWidth(Math.round(element.clientWidth));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box]);
  return width;
}

export function TableView({ columns, renderNode }: { columns: unknown; renderNode: (value: unknown) => ReactNode }) {
  const t = useMessages(openuiMessages);
  const cols = useMemo(
    () =>
      (Array.isArray(columns) ? (columns as ColElement[]) : [])
        .filter((col) => col != null && col.props)
        .map((col) => ({ label: String(col.props?.label ?? ""), data: asArray(col.props?.data), type: col.props?.type })),
    [columns],
  );
  const rows = useMemo(() => {
    const count = Math.max(0, ...cols.map((col) => col.data.length));
    return Array.from({ length: count }, (_, r) => cols.map((col) => col.data[r]));
  }, [cols]);
  const numeric = useMemo(() => cols.map((col) => isNumericColumn(col.data, col.type)), [cols]);
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const plan = useMemo(() => planColumns(cols, numeric, width), [cols, numeric, width]);
  const shownCols = cols.map((_, i) => i).filter((i) => !plan.folded.includes(i));
  const [sort, setSort] = useState<Sort | null>(null);
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const folds = rows.length > FOLD_ROWS + FOLD_SLACK;
  const shown = folds && !all ? sorted.slice(0, FOLD_ROWS) : sorted;
  const cycle = (column: number) => setSort((now) => (now?.column !== column ? { column, descending: false } : now.descending ? null : { column, descending: true }));
  if (cols.length === 0) return null;
  const kind = (i: number) => cn(numeric[i] && "dp-table-number", i === plan.lead && "dp-table-lead", i === plan.host ? "dp-table-host" : plan.fit[i] && "dp-table-fit");
  const cell = (value: unknown) => (isElement(value) ? renderNode(value) : typeof value === "string" ? <Inline text={value} /> : cellText(value));
  return (
    <div ref={box} className="flex min-w-0 flex-col" data-dp-table data-folded={plan.folded.length || undefined} data-tight={plan.tight || undefined}>
      <KitTable containerClassName="dp-table-container">
        <TableHeader>
          <TableRow>
            {shownCols.map((i) => {
              const col = cols[i];
              const by = sort?.column === i ? sort : null;
              const Arrow = by?.descending ? ArrowDown : ArrowUp;
              return (
                <TableHead key={i} scope="col" align={numeric[i] ? "right" : undefined} className={kind(i) || undefined} aria-sort={by ? (by.descending ? "descending" : "ascending") : undefined}>
                  <Hint label={t.sortBy(col.label)}>
                    <button
                      type="button"
                      onClick={() => cycle(i)}
                      className={cn("inline-flex max-w-full items-center gap-1 rounded-sm hover:text-dp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70", numeric[i] && "flex-row-reverse", by && "text-dp-text")}
                    >
                      <span className="truncate">{col.label}</span>
                      {by && <Arrow aria-hidden className="size-3 shrink-0" />}
                    </button>
                  </Hint>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row, r) => (
            <TableRow key={r}>
              {shownCols.map((i) => (
                <TableCell key={i} align={numeric[i] ? "right" : undefined} className={kind(i) || undefined}>
                  {cell(row[i])}
                  {/* The columns that did not fit, as lines of this row: each with its column's name, since its header is gone. */}
                  {i === plan.host &&
                    plan.folded.map((f) =>
                      blank(row[f]) ? null : (
                        <span key={f} className="dp-table-sub">
                          <span className="dp-table-sub-label">{cols[f].label}</span>
                          {cell(row[f])}
                        </span>
                      ),
                    )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </KitTable>
      {rows.length === 0 && <p className="py-2 text-xs text-dp-text-3">{t.tableEmpty}</p>}
      {folds && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="flex w-full items-center justify-center gap-1.5 rounded-sm py-1.5 text-xs font-medium text-dp-text-2 hover:bg-dp-hover hover:text-dp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70"
        >
          <ChevronDown aria-hidden className={cn("size-3.5 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", all && "rotate-180")} />
          {all ? t.fewerRows : t.allRows(rows.length)}
        </button>
      )}
    </div>
  );
}

/** The kit's Col, as it is: a label and its column of cells. */
export const Table = defineComponent({
  name: "Table",
  description: 'A table, column by column: Table([Col("Test", ["login", "cart"]), Col("Status", [Tag("Passed", "success"), Tag("Failed", "danger")]), Col("ms", [412, 88], "number")]). The user sorts it by a click on a header; past ten rows it shows eight behind "Show all".',
  props: z.object({ columns: z.array(openuiLibrary.components.Col.ref) }),
  component: ({ props, renderNode }) => <TableView columns={props.columns} renderNode={renderNode} />,
});
