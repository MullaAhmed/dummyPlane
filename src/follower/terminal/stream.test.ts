/** A terminal's frames both ways: what the PC sends is drawn whole and in order, and a key goes under the turn last heard or nowhere. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENDED, FROM_PAGE, HELD, TO_PAGE } from "@/host/wire";
import { linkStore } from "../link";
import { AGAIN_MS, createTerminals, LONGEST, MOST, type Held, type Terminals, type Viewer } from "./stream";

/** The PC's end of the connection. */
let sent: { watched: [number, string][]; left: number[]; frames: Uint8Array[] };
let hear: { bytes: (data: ArrayBuffer) => void; cut: () => void; arrive: () => void };
let terminals: Terminals;
let stop: () => void;

const open = (rights: ("chats" | "app" | "terminals")[]) => linkStore.setState({ state: "open", page: 1, version: "1", rights }, true);
beforeEach(() => {
  vi.useFakeTimers();
  sent = { watched: [], left: [], frames: [] };
  hear = { bytes: () => undefined, cut: () => undefined, arrive: () => undefined };
  open(["app", "terminals"]);
  const isOpen = () => linkStore.getState().state === "open";
  terminals = createTerminals({
    watch: (stream, nodeId) => isOpen() && sent.watched.push([stream, nodeId]) > 0,
    unwatch: (stream) => sent.left.push(stream) > 0,
    bytes: (frame) => isOpen() && sent.frames.push(frame) > 0,
    onBytes: (listener) => ((hear.bytes = listener), () => undefined),
    onCut: (listener) => ((hear.cut = listener), () => undefined),
    onArrival: (listener) => ((hear.arrive = listener), () => undefined),
  });
  stop = terminals.start();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

function frame(kind: number, stream: number, rest: number[]): ArrayBuffer {
  const bytes = new Uint8Array(5 + rest.length);
  bytes[0] = kind;
  new DataView(bytes.buffer).setUint32(1, stream, true);
  bytes.set(rest, 5);
  return bytes.buffer;
}
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
const standing = (stream: number, turn: number, held: number) => hear.bytes(frame(TO_PAGE.standing, stream, [...u32(turn), held]));

function viewer() {
  const seen: unknown[] = [];
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const made: Viewer & { seen: unknown[]; now: Held } = {
    seen,
    now: "unknown",
    replay: (cols, rows, bytes) => void seen.push(["replay", cols, rows, text(bytes)]),
    output: (bytes) => void seen.push(["output", text(bytes)]),
    size: (cols, rows) => void seen.push(["size", cols, rows]),
    held: (held) => void (made.now = held),
    dropped: () => void seen.push(["dropped"]),
    ended: () => void seen.push(["ended"]),
  };
  return made;
}
const key = new TextEncoder().encode("1");

it("shows the whole screen, then what follows, each terminal under its own number", () => {
  const [a, b] = [viewer(), viewer()];
  terminals.watch("a", a);
  terminals.watch("b", b);
  expect(sent.watched).toEqual([[1, "a"], [2, "b"]]);
  hear.bytes(frame(TO_PAGE.replay, 1, [120, 0, 0x2c, 1, 104, 105]));
  hear.bytes(frame(TO_PAGE.output, 2, [120]));
  hear.bytes(frame(TO_PAGE.size, 1, [80, 0, 24, 0]));
  hear.bytes(frame(TO_PAGE.output, 9, [120]));
  hear.bytes(new ArrayBuffer(3));
  expect(a.seen).toEqual([["replay", 120, 300, "hi"], ["size", 80, 24]]);
  expect(b.seen).toEqual([["output", "x"]]);
});

describe("a key", () => {
  it("goes under the turn last heard, and nowhere before the PC said that it may", () => {
    const watch = terminals.watch("a", viewer());
    expect(watch.keys(key)).toBe(false);
    standing(1, 70_000, HELD.no);
    expect(watch.keys(key)).toBe(true);
    expect(watch.interrupt()).toBe(true);
    expect(sent.frames.map((one) => [...one])).toEqual([[FROM_PAGE.keys, 1, 0, 0, 0, ...u32(70_000), 49], [FROM_PAGE.interrupt, 1, 0, 0, 0, ...u32(70_000)]]);
  });

  it("typed while the gate is shut is gone: nothing of it goes once it opens", () => {
    const watch = terminals.watch("a", viewer());
    for (const held of [HELD.viewOnly, HELD.starting, HELD.question, HELD.noRight, HELD.dialog, 99]) {
      standing(1, held, held);
      expect(watch.keys(key), String(held)).toBe(false);
      expect(watch.interrupt(), String(held)).toBe(false);
    }
    standing(1, 200, HELD.no);
    vi.runAllTimers();
    expect(sent.frames).toEqual([]);
  });

  it("is never sent by a browser that may only watch, which is told so from the start", () => {
    open(["app"]);
    const [a, codex] = [viewer(), viewer()];
    const watch = terminals.watch("a", a);
    terminals.watch("codex", codex);
    standing(1, 1, HELD.no);
    standing(2, 1, HELD.viewOnly);
    expect([a.now, codex.now]).toEqual([HELD.noRight, HELD.viewOnly]);
    expect(watch.keys(key)).toBe(false);
    expect(sent.frames).toEqual([]);
  });

  it("that the PC did not type is told, whichever of its two words comes first; a turn that only changed is not", () => {
    const a = viewer();
    const watch = terminals.watch("a", a);
    standing(1, 1, HELD.no);
    watch.keys(key);
    // The person's own answer: the turn is another, once.
    standing(1, 2, HELD.no);
    expect(a.seen).toEqual([]);
    watch.keys(key);
    standing(1, 3, HELD.question);
    standing(1, 3, HELD.question);
    expect(a.seen).toEqual([["dropped"]]);
  });

  it("longer than a frame is not sent in pieces", () => {
    const watch = terminals.watch("a", viewer());
    standing(1, 1, HELD.no);
    expect(watch.keys(new Uint8Array(LONGEST + 1))).toBe(false);
    expect(watch.keys(new Uint8Array(LONGEST))).toBe(true);
    expect(sent.frames[0].length).toBe(64 * 1024);
  });
});

it("after a cut types nothing, then shows all of them anew under other numbers", () => {
  const a = viewer();
  const watch = terminals.watch("a", a);
  standing(1, 4, HELD.no);
  linkStore.setState({ state: "away", since: 0, tries: 0, next: null }, true);
  hear.cut();
  expect(a.now).toBe("cut");
  expect(watch.keys(key)).toBe(false);
  open(["app", "terminals"]);
  hear.arrive();
  expect(a.now).toBe("unknown");
  expect(sent.watched).toEqual([[1, "a"], [2, "a"]]);
  // A word still on its way under the old number opens nothing.
  standing(1, 4, HELD.no);
  expect(watch.keys(key)).toBe(false);
  expect(sent.frames).toEqual([]);
});

it("asks again for one that does not run, and not once it is let go", () => {
  const a = viewer();
  const watch = terminals.watch("a", a);
  hear.bytes(frame(TO_PAGE.ended, 1, [ENDED.notRunning]));
  expect(a.seen).toEqual([["ended"]]);
  vi.advanceTimersByTime(AGAIN_MS);
  expect(sent.watched).toEqual([[1, "a"], [2, "a"]]);
  hear.bytes(frame(TO_PAGE.ended, 2, [ENDED.notRunning]));
  watch.stop();
  vi.advanceTimersByTime(AGAIN_MS * 3);
  expect(sent.watched).toHaveLength(2);
});

it("shows no more than the PC allows at once: the next one comes when one is let go", () => {
  const all = Array.from({ length: MOST + 2 }, (_, i) => terminals.watch(`n${i}`, viewer()));
  expect(sent.watched).toHaveLength(MOST);
  all[3].stop();
  expect(sent.left).toEqual([4]);
  expect(sent.watched.at(-1)).toEqual([MOST + 1, `n${MOST}`]);
  all[MOST + 1].stop();
  all[5].stop();
  expect(sent.watched).toHaveLength(MOST + 1);
});

it("takes the whole screen anew when it asks, and nothing more of the old one", () => {
  const a = viewer();
  const watch = terminals.watch("a", a);
  standing(1, 1, HELD.no);
  watch.again();
  expect([sent.left, sent.watched]).toEqual([[1], [[1, "a"], [2, "a"]]]);
  hear.bytes(frame(TO_PAGE.output, 1, [120]));
  expect(a.seen).toEqual([]);
  expect(watch.keys(key)).toBe(false);
});
