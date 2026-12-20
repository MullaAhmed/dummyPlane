import { describe, expect, it } from "vitest";
import { EngineCallError, type EngineConnection } from "../connection";
import { readAllChanges, readPullChecks, readPullDetail, readPullStack, readRestoreList, readTurnChanges } from "./calls";

/** A connection that keeps what it is asked, and answers by tag. */
function engine(answers: Record<string, unknown> = {}) {
  const sent: [string, Record<string, unknown>][] = [];
  const connection = {
    call: async (tag: string, payload: Record<string, unknown>) => {
      sent.push([tag, payload]);
      const answer = answers[tag];
      if (answer instanceof Error) throw answer;
      return answer ?? {};
    },
  } as unknown as EngineConnection;
  return { connection, sent };
}

const ref = { projectId: "project-1", repository: "example-org/example-project", number: 7 };

describe("reading a chat's changes and pull requests", () => {
  it("asks for one turn from the one before it, and always says whether spaces count", async () => {
    const { connection, sent } = engine();
    await readTurnChanges(connection, { threadId: "t", turn: 3, ignoreWhitespace: false });
    await readAllChanges(connection, { threadId: "t", toTurn: 3, ignoreWhitespace: true });
    expect(sent).toEqual([
      ["orchestration.getTurnDiff", { threadId: "t", fromTurnCount: 2, toTurnCount: 3, ignoreWhitespace: false }],
      ["orchestration.getFullThreadDiff", { threadId: "t", toTurnCount: 3, ignoreWhitespace: true }],
    ]);
  });

  it("puts the restore list together from reads alone, whitespace counted", async () => {
    const { connection, sent } = engine({ "review.getDiffPreview": { sources: [{ kind: "working-tree", truncated: false, files: [] }] } });
    const list = await readRestoreList(connection, { threadId: "t", worktreePath: "D:/w", toTurn: 1, latestTurn: 3 });
    expect(list).toEqual({ ok: true, value: { changed: [], deleted: [], complete: true } });
    expect(sent).toEqual([
      ["orchestration.getFullThreadDiff", { threadId: "t", toTurnCount: 1, ignoreWhitespace: false }],
      ["orchestration.getTurnDiff", { threadId: "t", fromTurnCount: 1, toTurnCount: 3, ignoreWhitespace: false }],
      ["review.getDiffPreview", { cwd: "D:/w", sourceKind: "working-tree", metadataOnly: true, ignoreWhitespace: false }],
    ]);
  });

  it("asks no diff that is not there: none before the chat's start, none after the latest turn", async () => {
    const { connection, sent } = engine();
    await readRestoreList(connection, { threadId: "t", worktreePath: "D:/w", toTurn: 0, latestTurn: 0 });
    expect(sent.map(([tag]) => tag)).toEqual(["review.getDiffPreview"]);
  });

  it("offers no restore list for a chat without a worktree of its own, which the engine refuses to restore", async () => {
    const { connection, sent } = engine();
    expect(await readRestoreList(connection, { threadId: "t", worktreePath: null, toTurn: 1, latestTurn: 2 })).toMatchObject({ ok: false, reason: "no-worktree" });
    expect(sent).toEqual([]);
  });

  it("sends only reads for pull requests", async () => {
    const { connection, sent } = engine();
    await readPullDetail(connection, ref);
    await readPullChecks(connection, ref);
    await readPullStack(connection, ref);
    expect(sent).toEqual([
      ["pullRequests.detail", ref],
      ["pullRequests.checks", ref],
      ["pullRequests.stack", ref],
    ]);
  });

  it("answers a failed read with why, and does not throw", async () => {
    const refused = new EngineCallError("refused", [{ _tag: "Fail", error: { _tag: "PullRequestUnavailableError", reason: "provider-unsupported" } }]);
    const { connection } = engine({ "pullRequests.detail": refused });
    expect(await readPullDetail(connection, ref)).toEqual({ ok: false, message: "refused", reason: "provider-unsupported" });
    expect(await readTurnChanges(null, { threadId: "t", turn: 1, ignoreWhitespace: false })).toMatchObject({ ok: false, reason: "not-connected" });
  });
});
