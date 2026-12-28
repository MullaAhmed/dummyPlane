import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { positionsKept } from "./place";

/* Where the person read in each chat, over a page loaded anew: the canvas shown in between ends the page. */

function box() {
  const held = new Map<string, string>();
  return { getItem: (key: string) => held.get(key) ?? null, setItem: vi.fn((key: string, value: string) => void held.set(key, value)) };
}
const position = (scrollOffset: number) => ({ rowId: "r", offsetWithinRow: 4, scrollOffset, atEnd: false, disclosures: { runs: new Set(["run-1"]), workGroupState: { scrollPositions: new Map([["g", { entryId: "e", offset: 2 }]]) } } });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("gives the next page what this one kept, what was unfolded included", () => {
  const storage = box();
  positionsKept(storage).keep(new Map([["a", position(300)]]));
  vi.advanceTimersByTime(1_000);
  expect(positionsKept(storage).read()).toEqual(new Map([["a", position(300)]]));
});

it("writes once for a scroll's many steps, the last of them, and at once when the page goes", () => {
  const storage = box();
  const kept = positionsKept(storage);
  for (let at = 0; at < 50; at += 1) kept.keep(new Map([["a", position(at)]]));
  expect(storage.setItem).not.toHaveBeenCalled();
  kept.flush();
  vi.advanceTimersByTime(1_000);
  expect(storage.setItem).toHaveBeenCalledTimes(1);
  expect(positionsKept(storage).read().get("a")).toEqual(position(49));
});

it("keeps the chats read last, and starts empty from anything it cannot read", () => {
  const storage = box();
  const kept = positionsKept(storage);
  kept.keep(new Map(Array.from({ length: 80 }, (_, n) => [`t${n}`, position(n)] as const)));
  kept.flush();
  const read = positionsKept(storage).read();
  expect([read.size <= 40, read.has("t79"), read.has("t0")]).toEqual([true, true, false]);
  storage.setItem("dp.positions", "{not json");
  expect(positionsKept(storage).read().size).toBe(0);
  expect(positionsKept(null).read().size).toBe(0);
  storage.setItem.mockImplementation(() => {
    throw new Error("full");
  });
  kept.keep(new Map([["a", position(1)]]));
  expect(() => kept.flush()).not.toThrow();
});

it("is where the page's timeline reads and writes its places", () => {
  const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
  const put = (patches["apps/web/src/components/chat/timelineScrollAnchoring.ts"]?.edits ?? []).map(([, to]) => to).join("\n");
  expect(put).toContain("positions?.read()");
  expect(put).toContain("positions?.keep(rememberedTimelinePositions)");
});
