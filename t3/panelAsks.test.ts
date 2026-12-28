import { expect, it, vi } from "vitest";
import { panelAsks, type PanelOpener } from "./panelAsks";

const file = { environmentId: "env", threadId: "t1", path: "a.ts" };
const turn = { environmentId: "env", threadId: "t1", runId: "run-1" };

/** The page's side, whose answer on a turn the test gives. */
function page() {
  const answers: ((holds: boolean | null) => void)[] = [];
  const opener = { file: vi.fn(), turn: vi.fn(), holds: vi.fn(() => new Promise<boolean | null>((answer) => void answers.push(answer))) } satisfies PanelOpener;
  return { opener, answer: async (holds: boolean | null, at = 0) => (answers[at](holds), await Promise.resolve(), await Promise.resolve()) };
}

it("keeps the last thing asked for until the page can open it, and opens it once", () => {
  const { opener } = page();
  const asks = panelAsks(vi.fn());
  asks.ask({ ...file, path: "old.ts" });
  asks.ask(file);
  asks.opens(opener);
  asks.opens(opener);
  expect(opener.file.mock.calls).toEqual([[file]]);
});

it("opens a turn once the page holds it", async () => {
  const { opener, answer } = page();
  const gone = vi.fn();
  const asks = panelAsks(gone);
  asks.opens(opener);
  asks.ask(turn);
  expect(opener.turn).not.toHaveBeenCalled();
  await answer(true);
  expect(opener.turn.mock.calls).toEqual([[turn]]);
  expect(gone).not.toHaveBeenCalled();
});

it("says a turn is gone, never opening another; says nothing of a chat that did not load", async () => {
  const { opener, answer } = page();
  const gone = vi.fn();
  const asks = panelAsks(gone);
  asks.opens(opener);
  asks.ask(turn);
  await answer(null);
  expect(gone).not.toHaveBeenCalled();
  asks.ask(turn);
  await answer(false, 1);
  expect(gone).toHaveBeenCalledOnce();
  expect(opener.turn).not.toHaveBeenCalled();
});

it("lets what was asked for since win over a turn still awaited", async () => {
  const { opener, answer } = page();
  const gone = vi.fn();
  const asks = panelAsks(gone);
  asks.opens(opener);
  asks.ask(turn);
  asks.ask(file);
  await answer(true);
  expect(opener.file).toHaveBeenCalledOnce();
  expect(opener.turn).not.toHaveBeenCalled();
});
