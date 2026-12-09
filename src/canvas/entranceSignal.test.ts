import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import { ENTRANCE_MS, ENTRANCE_STAGGER_MS, entranceStore, forgetEntrances, signalEntrance } from "./entranceSignal";

describe("the entrance of what a go-ahead puts on the canvas", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    forgetEntrances();
  });
  afterEach(() => vi.useRealTimers());

  it("brings each node of a launch in a beat after the one before, in the order they come", () => {
    signalEntrance("board", 1000);
    signalEntrance("manager", 1100);
    signalEntrance("batman", 1200);
    expect(entranceStore.getState().entering).toEqual({ board: 0, manager: ENTRANCE_STAGGER_MS, batman: 2 * ENTRANCE_STAGGER_MS });
  });

  it("stops growing the beat after a few nodes: a team of ten does not take half a second to come in", () => {
    for (let i = 0; i < 10; i++) signalEntrance(`n${i}`, 1000 + i);
    const delays = Object.values(entranceStore.getState().entering);
    expect(Math.max(...delays)).toBe(6 * ENTRANCE_STAGGER_MS);
  });

  it("starts again for the next launch, once the last one is long over", () => {
    signalEntrance("board", 1000);
    signalEntrance("board2", 1000 + 60_000);
    expect(entranceStore.getState().entering.board2).toBe(0);
  });

  it("is one short fade-and-settle in --dp-dur on the ease-out, under reduced motion a fade alone (docs/design-system.md, Motion)", () => {
    const css = readSource("index.css");
    expect(css).toMatch(/\.dp-enter \{\s*animation: dp-enter var\(--dp-dur\) var\(--dp-ease-out\) backwards;/);
    expect(css).toMatch(/@keyframes dp-enter \{\s*from \{\s*opacity: 0;\s*transform: scale\(0\.98\);/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.dp-enter \{\s*animation-name: dp-enter-fade;/);
    // A node's root takes it while it enters: the board and the terminals of the team.
    expect(readSource("nodes/kanban/KanbanNode.tsx")).toContain('entering !== null && "dp-enter"');
    expect(readSource("nodes/terminal/TerminalNode.tsx")).toContain('entering !== null && "dp-enter"');
  });

  it("is one-shot: a node is forgotten once its entrance is over, so showing it again plays nothing", () => {
    signalEntrance("board", Date.now());
    expect(entranceStore.getState().entering).toHaveProperty("board");
    vi.advanceTimersByTime(ENTRANCE_MS + 2000);
    expect(entranceStore.getState().entering).toEqual({});
  });
});
