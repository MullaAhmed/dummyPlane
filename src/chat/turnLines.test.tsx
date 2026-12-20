// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { turnsOf } from "@/engine/code/changes";
import { feedOf } from "@/engine/feed";
import { emptyChat, type ChatEntry, type ChatState } from "@/engine/reducer";
import { blocksOf } from "./blocks";
import { ChatFeed } from "./ChatFeed";
import { actionsOf, shownOf } from "./testShape";
import { turnLines } from "./turnLines";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const message = (id: string, role: "user" | "assistant", run: number): ChatEntry => ({ kind: "message", id, role, text: id, streaming: false, run, at: 0 });
const step = (id: string, run: number): ChatEntry => ({ kind: "tool", id, type: "command_execution", title: null, input: "ls", status: "completed", run, at: 0 });
const checkpoint = (turn: number, files: number) => ({
  id: `cp-${turn}`,
  appRunOrdinal: turn,
  runId: `run-${turn}`,
  status: "ready",
  files: Array.from({ length: files }, (_, i) => ({ path: `f${i}`, kind: "modified", additions: 1, deletions: 0 })),
});
const run = (ordinal: number) => ({ id: `run-${ordinal}`, ordinal, status: "completed", begun: true });

/** Three turns: one that changed files after its answer had steps, one that changed nothing, one that ends on a step. */
const chat: ChatState = {
  ...emptyChat,
  launched: true,
  entries: [message("q1", "user", 1), step("s1", 1), message("a1", "assistant", 1), message("q2", "user", 2), message("a2", "assistant", 2), message("q3", "user", 3), step("s3", 3)],
  runs: { "run-1": run(1), "run-2": run(2), "run-3": run(3) },
  records: { ...emptyChat.records, checkpoints: { "cp-1": checkpoint(1, 3), "cp-2": checkpoint(2, 0), "cp-3": checkpoint(3, 1) } },
};

describe("the line of a turn that changed files", () => {
  const rows = feedOf({ state: chat });
  const lines = turnLines(rows, turnsOf(chat));

  it("stands under the last row of its run, and nowhere for a turn without files", () => {
    expect([...lines]).toEqual([
      ["a1", { turn: 1, files: 3 }],
      [rows.at(-1)!.id, { turn: 3, files: 1 }],
    ]);
  });

  it("is the same answer while it says the same, and another once it does not", () => {
    const reread = feedOf({ state: chat });
    expect(turnLines(reread, turnsOf(chat), lines)).toBe(lines);
    const more = { ...chat, records: { ...chat.records, checkpoints: { ...chat.records.checkpoints, "cp-2": checkpoint(2, 2) } } };
    expect(turnLines(rows, turnsOf(more), lines)).not.toBe(lines);
  });

  it("says how many files and opens that turn", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const openTurn = vi.fn();
    const shown = shownOf({ rows, turnLines: lines });
    await act(async () => root.render(<ChatFeed {...shown} {...actionsOf()} blocks={blocksOf(rows, new Map())} undrawn={0} openTurn={openTurn} />));
    const drawn = [...host.querySelectorAll<HTMLButtonElement>("[data-turn-line]")];
    expect(drawn.map((line) => line.textContent)).toEqual(["3 files changed", "1 file changed"]);
    await act(async () => drawn[0].click());
    expect(openTurn).toHaveBeenCalledWith(1);
    await act(async () => root.unmount());
    host.remove();
  });
});
