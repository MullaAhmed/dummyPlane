/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadCheckpoints.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { turnsOf } from "../code/changes";
import { emptyChat, type ChatEntry, type Raw } from "../reducer";

const checkpoint = (run: string, extra: Raw = {}): Raw => ({ id: `checkpoint-${run}`, runId: run, appRunOrdinal: 1, status: "ready", files: [], capturedAt: "2026-10-26T09:30:00.123Z", ...extra });
const said = (id: string, run: number, role: "user" | "assistant" = "assistant"): ChatEntry => ({ kind: "message", id, role, text: "x", streaming: false, run, at: 0 });
const chat = (checkpoints: Raw[], entries: ChatEntry[] = []) => ({ entries, records: { ...emptyChat.records, checkpoints: Object.fromEntries(checkpoints.map((one) => [String(one.id), one])) } });

describe("a chat's turns", () => {
  it("keep their files, status and time, oldest first, without the rewound ones and those that close no turn", () => {
    const files = [{ path: "src/one.ts", kind: "modified", additions: 10, deletions: 2 }];
    const turns = turnsOf(
      chat([
        checkpoint("start", { appRunOrdinal: null, runId: null }),
        checkpoint("repository", { appRunOrdinal: null }),
        checkpoint("rewound", { appRunOrdinal: 5, status: "stale", files }),
        checkpoint("third", { appRunOrdinal: 3, status: "error", files }),
        checkpoint("first", { appRunOrdinal: 1, files }),
        checkpoint("second", { appRunOrdinal: 2, status: "missing" }),
      ]),
    );
    expect(turns).toEqual([
      { turn: 1, runId: "first", status: "ready", files, fileCount: 1, assistantMessageId: null, completedAt: "2026-10-26T09:30:00.123Z" },
      { turn: 2, runId: "second", status: "missing", files: [], fileCount: 0, assistantMessageId: null, completedAt: "2026-10-26T09:30:00.123Z" },
      { turn: 3, runId: "third", status: "error", files, fileCount: 1, assistantMessageId: null, completedAt: "2026-10-26T09:30:00.123Z" },
    ]);
  });

  it("each name the last reply of their run, whatever the person wrote after it", () => {
    const entries = [said("a-first", 1), said("a-last", 1), said("steer", 1, "user"), said("b-only", 2), said("ask", 3, "user")];
    const turns = turnsOf(chat([checkpoint("a"), checkpoint("b", { appRunOrdinal: 2 }), checkpoint("c", { appRunOrdinal: 3 })], entries));
    expect(turns.map((turn) => turn.assistantMessageId)).toEqual(["a-last", "b-only", null]);
  });

  it("say how many files changed when the engine sent only the first of them", () => {
    const [turn] = turnsOf(chat([checkpoint("a", { files: [{ path: "a.ts", kind: "modified", additions: 1, deletions: 0 }], filesTotal: { count: 40, additions: 100, deletions: 20 } })]));
    expect(turn.fileCount).toBe(40);
    expect(turn.files).toHaveLength(1);
  });
});
