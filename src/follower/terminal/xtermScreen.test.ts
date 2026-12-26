// @vitest-environment happy-dom
/** A terminal drawn by a real xterm: the PC's size and screen, its own replies kept to itself, and each key once or never. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HELD } from "@/host/wire";
import type { Viewer } from "./stream";

const pc = vi.hoisted(() => ({ viewer: null as unknown, typed: [] as string[], takes: true, again: 0, stopped: 0 }));
vi.mock("./stream", async (original) => ({
  ...(await original<object>()),
  watchTerminal: (_nodeId: string, viewer: unknown) => {
    pc.viewer = viewer;
    return {
      keys: (bytes: Uint8Array) => pc.takes && pc.typed.push(new TextDecoder().decode(bytes)) > 0,
      interrupt: () => pc.takes,
      again: () => void pc.again++,
      stop: () => void pc.stopped++,
    };
  },
}));
const { createScreen, BEHIND, pressesIn } = await import("./xtermScreen");

const bytes = (text: string) => new TextEncoder().encode(text);
const said = () => pc.viewer as Viewer;
let screen: ReturnType<typeof createScreen>;
const states: string[] = [];
const lost: string[] = [];
const make = (types: boolean) => {
  screen = createScreen({ nodeId: "n", types, onState: (state) => states.push(state.shows), onNotTyped: (why) => lost.push(why) });
  screen.attach(true);
};
beforeEach(() => {
  Object.assign(pc, { viewer: null, typed: [], takes: true, again: 0, stopped: 0 });
  states.length = 0;
  lost.length = 0;
});
afterEach(() => screen.dispose());

const line = (y: number) => screen.term.buffer.active.getLine(y)?.translateToString(true);
const drawn = () => new Promise<void>((done) => screen.term.write("", done));

it("takes the PC's columns and rows, and a new screen in place of the old one, whatever was still to be drawn", async () => {
  make(false);
  said().replay(100, 30, bytes("first"));
  said().output(bytes(" more"));
  said().size(90, 20);
  said().output(bytes("!"));
  await vi.waitFor(() => expect([screen.term.cols, screen.term.rows, line(0)]).toEqual([90, 20, "first more!"]));
  said().output(bytes("lost"));
  said().replay(80, 24, bytes("second"));
  said().output(bytes(" goes on"));
  await vi.waitFor(() => expect(line(0)).toBe("second goes on"));
  expect([screen.term.cols, screen.term.rows]).toEqual([80, 24]);
  expect(states.at(-1)).toBe("live");
});

it("keeps to itself what xterm answers to a program, and sends what the person types", async () => {
  make(true);
  said().held(HELD.no, 1);
  // A cursor position, device attributes and the background's colour asked for: the PC answers those.
  said().replay(80, 24, bytes("\x1b[6n\x1b[c\x1b]11;?\x07"));
  await vi.waitFor(() => expect(states.at(-1)).toBe("live"));
  await drawn();
  expect(pc.typed).toEqual([]);
  screen.term.input("ls\r");
  screen.term.input("\x1b[A");
  expect(pc.typed).toEqual(["ls\r", "\x1b[A"]);
  expect(lost).toEqual([]);
});

it("says so when a key was not typed, but not for a mouse that moves", () => {
  make(true);
  pc.takes = false;
  screen.term.input("y");
  screen.term.input("\x1b[<35;10;5M");
  expect(lost).toEqual(["held"]);
});

it("a key held down through a question types no more after it, until it is pressed again", () => {
  let turn = 1;
  const counts = pressesIn(() => turn);
  expect([counts({ repeat: false }), counts({ repeat: true })]).toEqual([true, true]);
  turn = 2;
  expect(counts({ repeat: true })).toBe(false);
  turn = 3;
  expect([counts({ repeat: true }), counts({ repeat: false }), counts({ repeat: true })]).toEqual([false, true, true]);
});

it("watched on a card takes no key at all", () => {
  make(false);
  said().held(HELD.no, 1);
  screen.term.input("y");
  expect(pc.typed).toEqual([]);
});

it("too far behind drops what it cannot draw, and takes the screen anew once", async () => {
  make(false);
  const much = new Uint8Array(BEHIND / 4).fill(120);
  for (let i = 0; i < 8; i++) said().output(much);
  await vi.waitFor(() => expect(pc.again).toBe(1), { timeout: 10_000 });
  await drawn();
  expect(pc.again).toBe(1);
}, 15_000);

it("is let go and taken again", () => {
  make(false);
  screen.attach(true);
  screen.attach(false);
  screen.attach(false);
  expect(pc.stopped).toBe(1);
});
