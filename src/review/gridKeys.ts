import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/*
 * The keys of a diff drawn as a grid (`DiffRow` with `cell`), for the review of a terminal and the changes of a chat:
 * one line is the tab stop, the arrows, Home, End and the pages move it, Enter presses it.
 */

/** How far Page Up and Page Down move in a diff. */
const PAGE = 20;

/**
 * Makes `cell` the grid's one tab stop and focuses it. Done on the DOM: the arrows move
 * through up to 4000 lines, and none of them is rendered again for it.
 */
export function rove(grid: HTMLElement, cell: HTMLElement) {
  for (const other of grid.querySelectorAll<HTMLElement>('[data-diff-cell][tabindex="0"]')) if (other !== cell) other.tabIndex = -1;
  cell.tabIndex = 0;
  // Its row, for a refresh to find it again.
  const row = cell.closest<HTMLElement>("[data-diff-index]")?.dataset.diffIndex;
  if (row !== undefined) grid.dataset.stop = row;
  if (document.activeElement !== cell) cell.focus();
}

/** The diff's keys, on its lines only (the remark field keeps its own): the arrows, Home, End, the pages, and Enter. */
export function onGridKey(e: ReactKeyboardEvent<HTMLDivElement>) {
  const cell = e.target as HTMLElement;
  if (!cell.hasAttribute("data-diff-cell")) return;
  if (e.key === "Enter") {
    e.preventDefault();
    cell.click();
    return;
  }
  const cells = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-diff-cell]")];
  const at = cells.indexOf(cell);
  const to = ({ ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: cells.length - 1, PageDown: at + PAGE, PageUp: at - PAGE } as Record<string, number>)[e.key];
  if (to === undefined) return;
  // The grid scrolls to the line it focuses: the container must not scroll a second time.
  e.preventDefault();
  rove(e.currentTarget, cells[Math.max(0, Math.min(to, cells.length - 1))]);
}
