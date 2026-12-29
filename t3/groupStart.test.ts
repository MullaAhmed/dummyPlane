// "New chat in group" in the Chat view's list (`./groupStart.ts`), and the patches that lead there: upstream's modules are not
// in this checkout, so the patches' own lines are read.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { groupStarts, HEARD_WITHIN_MS } from "./groupStart";

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const edits = (file: string) => patches[file]?.edits ?? [];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const page = (inWindow = true) => {
  const tell = vi.fn();
  return { tell, ...groupStarts({ inWindow, tell }) };
};
const done = (promise: Promise<void>) => {
  const state = { is: false };
  void promise.then(() => (state.is = true));
  return state;
};

it("tells the app the group, and goes on once it heard of that chat", async () => {
  const { tell, startsIn, heardStartsIn } = page();
  const start = done(startsIn("t1", "dp-g"));
  expect(tell).toHaveBeenCalledExactlyOnceWith({ startsIn: { threadId: "t1", group: "dp-g" } });
  heardStartsIn({ threadId: "t2" });
  await vi.advanceTimersByTimeAsync(10);
  expect(start.is).toBe(false);
  heardStartsIn({ threadId: "t1" });
  await vi.advanceTimersByTimeAsync(0);
  expect(start.is).toBe(true);
});

it("never holds a chat back for an app that says nothing", async () => {
  const start = done(page().startsIn("t1", "dp-g"));
  await vi.advanceTimersByTimeAsync(HEARD_WITHIN_MS);
  expect(start.is).toBe(true);
});

it("asks nothing in a browser of the person's, where the menu has no such entry", async () => {
  const { tell, startsIn } = page(false);
  const start = done(startsIn("t1", "dp-g"));
  await vi.advanceTimersByTimeAsync(0);
  expect(start.is).toBe(true);
  expect(tell).not.toHaveBeenCalled();
  const menu = edits("apps/web/src/components/sidebar/SidebarThreadGroup.tsx").find(([find]) => find.includes("destinations.length > 1 ? ("));
  expect(menu?.[1]).toMatch(/__dpBridge\?\.inWindow === false \? null : destinations\.length > 1 \? \(/);
});

it("is said before the launch, which names no group", () => {
  const launch = edits("packages/client-runtime/src/operations/commands.ts");
  const told = launch.find(([find]) => find.includes("launchThread, {"))?.[1] ?? "";
  expect(told).toMatch(/yield\* Effect\.promise\([\s\S]*startsIn\?\.\(input\.threadId, dpGroup\.id\)[\s\S]*const launch = request\(/);
  expect(launch.find(([find]) => find.includes("{ group: bootstrap.group }"))?.[1]).not.toMatch(/group/);
});
