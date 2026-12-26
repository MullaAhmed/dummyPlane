// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { guessed, isShowOutput, outputsOf, PLACE, type Row } from "./outputs";
import type { OutputDoors, OutputView } from "../src/outputPage/shown";

const call = (id: string, input: Record<string, unknown>, more: Partial<Row["item"]> = {}): Row => ({
  sourceThreadId: "thread",
  sourceItemId: id,
  item: { id, type: "dynamic_tool", status: "completed", toolName: "mcp__dummyplane__show_output", input: { title: "Test run", ui: "root = Stack([])", ...input }, ...more },
});
const other = (id: string): Row => ({ sourceThreadId: "thread", sourceItemId: id, item: { id, type: "dynamic_tool", status: "completed", toolName: "Read", input: {} } });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const shown = (title: string) => ({ title, ui: "root = Stack([])", sent: [], hears: true });

function page(remote = false) {
  const tell = vi.fn();
  const changed = vi.fn();
  const drawn: { host: HTMLElement; views: OutputView[]; doors: OutputDoors; ended: boolean }[] = [];
  const draw = (host: HTMLElement, view: OutputView, doors: OutputDoors) => {
    const one = { host, views: [view], doors, ended: false };
    drawn.push(one);
    return { show: (next: OutputView) => void one.views.push(next), end: () => void (one.ended = true) };
  };
  const load = vi.fn(async () => ({ draw, setLook: vi.fn() }));
  return { tell, changed, drawn, load, outputs: outputsOf({ win: window as never, tell, remote, changed, load }) };
}
afterEach(() => document.body.replaceChildren());

describe("which calls show an output", () => {
  it("knows the tool by each CLI's name for it, once it is done, and no other server's", () => {
    expect(isShowOutput(call("a", {}))).toBe(true);
    expect(isShowOutput(call("a", {}, { toolName: "dummyplane.show_output" }))).toBe(true);
    expect(isShowOutput(call("a", {}, { toolName: "show_output", toolSource: { key: "mcp:dummyplane" } }))).toBe(true);
    expect(isShowOutput(call("a", {}, { toolName: "mcp__other__show_output" }))).toBe(false);
    expect(isShowOutput(call("a", {}, { status: "failed" }))).toBe(false);
    expect(isShowOutput(call("a", {}, { status: "running" }))).toBe(false);
  });
});

describe("where outputs stand in the app's own frame", () => {
  it("asks the app once, when it is there, and puts a block at the first call of each output alone", async () => {
    const { outputs, tell, changed } = page();
    const rows = [other("r"), call("a", {}), call("b", {}), call("c", { new: true })];
    expect(outputs.placesIn("t", rows).size).toBe(0);
    await tick();
    expect(tell).not.toHaveBeenCalled();
    outputs.connected();
    expect(tell).toHaveBeenCalledExactlyOnceWith({ outputs: { threadId: "thread", items: ["a", "b", "c"] } });
    outputs.take({ items: { a: "one", b: "one", c: "two" }, outputs: { one: shown("Test run"), two: shown("Other") } });
    expect(changed).toHaveBeenCalledOnce();
    const places = outputs.placesIn("t", rows);
    expect([...places].map(([item, place]) => [item, place.attachmentId])).toEqual([
      ["a", `${PLACE}one`],
      ["c", `${PLACE}two`],
    ]);
    // Nothing moved: the same map, so the page reads nothing again.
    expect(outputs.placesIn("t", [...rows, other("s")])).toBe(places);
    await tick();
    expect(tell).toHaveBeenCalledOnce();
  });

  it("puts the block at a call further back once that part of the history is there", () => {
    const { outputs } = page();
    outputs.take({ items: { a: "one", b: "one" }, outputs: {} });
    expect([...outputs.placesIn("t", [call("b", {})]).keys()]).toEqual(["b"]);
    expect([...outputs.placesIn("t", [call("a", {}), call("b", {})]).keys()]).toEqual(["a"]);
  });

  it("leaves a refused call a grey line", () => {
    const { outputs } = page();
    outputs.take({ items: { a: null }, outputs: {} });
    expect(outputs.placesIn("t", [call("a", {})]).size).toBe(0);
  });

  it("draws once the app said the output, changes that block, and loads what draws with the first alone", async () => {
    const { outputs, drawn, load, tell } = page();
    outputs.connected();
    expect(load).not.toHaveBeenCalled();
    const row = document.createElement("div");
    document.body.append(row);
    const out = outputs.mount(`${PLACE}one`, "Test run", row);
    expect(row.textContent).toBe("Test run");
    await tick();
    expect(drawn).toHaveLength(0);
    outputs.take({ items: {}, outputs: { one: shown("Test run") } });
    expect(drawn).toHaveLength(1);
    outputs.take({ items: {}, outputs: { one: shown("Renamed") } });
    outputs.take({ items: {}, outputs: { one: { gone: true } } });
    expect(drawn[0]!.views.at(-1)).toMatchObject({ title: "Renamed", state: { gone: true } });
    // Scrolled away and back: the same block, as it was left.
    out();
    expect(row.childElementCount).toBe(0);
    const again = document.createElement("div");
    document.body.append(again);
    outputs.mount(`${PLACE}one`, "Test run", again);
    expect(again.firstElementChild).toBe(drawn[0]!.host);
    expect(drawn[0]!.ended).toBe(false);
    expect(load).toHaveBeenCalledOnce();
    drawn[0]!.doors.send!("Fix them", "Fix");
    expect(tell).toHaveBeenLastCalledWith({ output: { id: "one", press: "send", message: "Fix them", label: "Fix" } });
  });

  it("hands an image to the block that asked, or why not", async () => {
    const { outputs, drawn, tell } = page();
    outputs.take({ items: {}, outputs: { one: shown("Shots") } });
    outputs.mount(`${PLACE}one`, "Shots", document.body);
    await tick();
    const first = drawn[0]!.doors.image!("D:/a.png");
    const ask = (tell.mock.lastCall![0] as { output: { ask: number } }).output.ask;
    outputs.image({ ask, frame: [1, 2] });
    await expect(first).resolves.toEqual([1, 2]);
    const second = drawn[0]!.doors.image!("D:/b.png");
    outputs.image({ ask: ask + 1, refused: "notFound" });
    await expect(second).rejects.toMatchObject({ kind: "notFound" });
  });
});

describe("in a browser of web access", () => {
  it("draws from the thread's own calls, asks nothing, and offers no way back to the PC", async () => {
    const { outputs, drawn, tell } = page(true);
    const places = outputs.placesIn("t", [call("a", { ui: "one" }), call("b", { ui: "two" })]);
    expect([...places.keys()]).toEqual(["a"]);
    outputs.mount(`${PLACE}a`, "Test run", document.body);
    await tick();
    expect(drawn[0]!.views[0]).toMatchObject({ asShown: true, state: { ui: "two", hears: false } });
    expect(drawn[0]!.doors).toEqual({ link: expect.any(Function) });
    expect(tell).not.toHaveBeenCalled();
  });

  it("tells an update from another output by what the calls say", () => {
    const keys = (rows: Row[]) => [...guessed(rows).values()].map(({ key, title }) => [key, title]);
    expect(keys([call("a", {}), call("b", { title: "Later" })])).toEqual([["a", "Later"]]);
    expect(keys([call("a", {}), call("b", { new: true, title: "Two" }), call("c", { output: "id-1" }), call("d", { output: "dummyplane://output/id-1", title: "Renamed" })])).toEqual([
      ["a", "Renamed"],
      ["b", "Two"],
    ]);
  });
});
