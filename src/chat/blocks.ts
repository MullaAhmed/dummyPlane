import { useEffect, useMemo, useRef, useState } from "react";
import type { FeedRow } from "@/engine/feed";

/** Rows side by side, skipped together while they are out of sight (`ChatFeed`). */
export interface Block {
  id: number;
  rows: FeedRow[];
}

/** A block is full at this many rows: a screen of them or so, and few enough blocks that watching each is nothing. */
export const BLOCK_ROWS = 8;

/**
 * The rows in blocks. A row stays in the block it first came in, since React would make it anew in another, and what the
 * person opened in it would shut: a row that comes between two others joins the one before it, even a full one. `home`
 * says each row's block, and is told of the new ones. Blocks whose rows changed order are all made again.
 */
export function blocksOf(rows: readonly FeedRow[], home: Map<string, number>): Block[] {
  const blocks: Block[] = [];
  const met = new Set<number>();
  let next = Math.max(-1, ...home.values()) + 1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const last = blocks.at(-1);
    let id = home.get(row.id);
    if (id === undefined) {
      const joins = last && (last.rows.length < BLOCK_ROWS || rows.slice(i + 1).some((later) => home.get(later.id) === last.id));
      home.set(row.id, (id = joins ? last.id : next++));
    }
    if (last?.id === id) last.rows.push(row);
    else {
      if (met.has(id)) {
        home.clear();
        return blocksOf(rows, home);
      }
      met.add(id);
      blocks.push({ id, rows: [row] });
    }
  }
  return blocks;
}

export function useBlocks(rows: readonly FeedRow[]): Block[] {
  const home = useRef(new Map<string, number>());
  return useMemo(() => blocksOf(rows, home.current), [rows]);
}

/** What is drawn at once of a long conversation, from its end: more than any window shows. */
const FIRST_BLOCKS = 6;
/** How many more of its blocks come at a time, upwards, whenever the page has a moment. */
const MORE_BLOCKS = 10;

/** Runs `what` once the page is at rest; returns what calls it off. WebKit has no word for rest: there, right after a frame. */
function whenIdle(what: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(what, { timeout: 200 });
    return () => cancelIdleCallback(id);
  }
  const timer = setTimeout(what, 20);
  return () => clearTimeout(timer);
}

/**
 * How many blocks at the start of a conversation are not drawn yet. One that opens with hundreds of rows shows its end at
 * once and the rest comes by itself within a second or so: the whole conversation is in the page, as a screen reader and
 * a search need it, without a wait before its first words. Once drawn, nothing is ever taken away.
 */
export function useUndrawn(count: number): number {
  const before = (blocks: number) => Math.max(0, blocks - FIRST_BLOCKS);
  const [left, setLeft] = useState(() => before(count));
  // A chat opened on the canvas is empty until the engine said what it holds, all at once.
  const [empty, setEmpty] = useState(count === 0);
  if (empty && count > 0) {
    setEmpty(false);
    setLeft(before(count));
  }
  useEffect(() => (left > 0 ? whenIdle(() => setLeft((some) => Math.max(0, some - MORE_BLOCKS))) : undefined), [left]);
  return Math.min(left, count);
}
