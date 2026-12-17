// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { CLAUDE, MCP_ONE, TRUST } from "@/agents/dialogFixtures";
import { statusOf, terminalStatusStore } from "@/store/terminalStatus";
import {
  BOOT_DIALOG_QUIET_MS,
  BOOT_TIMEOUT_MS,
  afterBoot,
  beginBoot,
  bootStore,
  endBoot,
  forgetBoot,
  heldPreview,
  heldWrites,
  holdInput,
  isBooting,
  isTerminalReport,
  watchBoot,
  type BootProbe,
} from "./boot";
import { hasUnsentInput } from "./draft";

let writes: string[];

beforeEach(() => {
  writes = [];
  bootStore.setState({ boots: {} });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  mockIPC((cmd, args) => {
    if (cmd === "pty_write") writes.push((args as { data: string }).data);
    return null;
  });
});
afterEach(() => clearMocks());

/** A watch's clock and waits, run at once: each wait moves the clock on. */
function clock() {
  let now = 0;
  return { now: () => now, wait: (ms: number) => Promise.resolve(void (now += ms)) };
}

/** A probe whose screen goes through `screens`, then stays on the last. */
function probe(screens: string[], over: Partial<BootProbe> = {}): BootProbe {
  let read = 0;
  return {
    agent: "claude",
    running: () => true,
    screen: () => screens[Math.min(read++, screens.length - 1)],
    quietMs: () => 0,
    ...over,
  };
}

describe("isTerminalReport", () => {
  it("knows xterm's answers to its program's and ConPTY's queries, one or several in a row", () => {
    for (const report of [
      "\x1b[1;1R", // ConPTY's cursor query, answered
      "\x1b[24;80R",
      "\x1b[?1;2c", // device attributes
      "\x1b[>0;276;0c",
      "\x1b[0n",
      "\x1b[?2026;2$y", // a mode's report
      "\x1b[8;24;80t",
      "\x1b[?0u",
      "\x1b[I", // focus in and out, asked by ConPTY
      "\x1b[O",
      "\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\", // the background colour
      "\x1b]10;rgb:ffff/ffff/ffff\x07",
      "\x1bP>|xterm.js(5.5.0)\x1b\\",
      "\x1b[1;1R\x1b[?1;2c",
    ])
      expect(isTerminalReport(report), JSON.stringify(report)).toBe(true);
  });

  it("leaves the user's keys, pastes and compositions to wait", () => {
    for (const input of ["a", "hello", "\r", "\x7f", "\x1b", "\x1b[A", "\x1b[1;5D", "\x1bOP", "\x1b[3~", "\x1b[200~text\x1b[201~", "é", "\x03"])
      expect(isTerminalReport(input), JSON.stringify(input)).toBe(false);
  });
});

describe("heldWrites", () => {
  it("types the text as one write and each Enter apart", () => {
    expect(heldWrites(["h", "i", "\r"])).toEqual(["hi", "\r"]);
    expect(heldWrites(["a", "\r", "b", "\r"])).toEqual(["a", "\r", "b", "\r"]);
    expect(heldWrites(["a", "\x1b[D", "b"])).toEqual(["a\x1b[Db"]);
  });

  it("sends nothing for the Enter that woke it, and keeps it out of the line that follows", () => {
    expect(heldWrites(["\r"])).toEqual([]);
    expect(heldWrites(["\r", "\r", "g", "o", "\r"])).toEqual(["go", "\r"]);
  });

  it("leaves every Enter out when told to", () => {
    expect(heldWrites(["a", "\r", "b", "\r"], false)).toEqual(["ab"]);
    expect(heldWrites(["\r"], false)).toEqual([]);
  });

  it("keeps a paste whole, its newlines inside it", () => {
    const paste = "\x1b[200~one\rtwo\x1b[201~";
    expect(heldWrites([paste, "\r"])).toEqual([paste, "\r"]);
  });
});

describe("heldPreview", () => {
  it("reads what was typed: Backspace applied, Enter shown, keys that edit nothing left out", () => {
    expect(heldPreview(["h", "e", "y", "\x7f", "l", "l", "o"])).toBe("hello");
    expect(heldPreview(["g", "o", "\r"])).toBe("go ↵");
    expect(heldPreview(["\x1b[A", "a", "\x1b"])).toBe("a");
    expect(heldPreview(["\x1b[200~line one\rline two\x1b[201~"])).toBe("line one line two");
  });

  it("shows the end of a long text", () => {
    const preview = heldPreview(["x".repeat(100), "end"]);
    expect(preview.startsWith("…")).toBe(true);
    expect(preview.endsWith("end")).toBe(true);
    expect([...preview]).toHaveLength(61);
  });
});

describe("a boot", () => {
  it("holds what is typed only while it boots", () => {
    expect(holdInput("t", "a")).toBe(false);
    beginBoot("t");
    expect(isBooting("t")).toBe(true);
    expect(holdInput("t", "a")).toBe(true);
    expect(bootStore.getState().boots.t.chunks).toEqual(["a"]);
  });

  it("types what it held once ready, text then Enter, counted as typed", async () => {
    const token = beginBoot("t");
    for (const key of ["s", "a", "y", " ", "h", "i"]) holdInput("t", key);
    await endBoot("t", token, "ready");
    expect(writes).toEqual(["say hi"]);
    expect(isBooting("t")).toBe(false);
    // A half-written line: dummyPlane's own lines wait for it (./draft.ts).
    expect(hasUnsentInput("t")).toBe(true);
    const next = beginBoot("t");
    for (const key of ["g", "o", "\r"]) holdInput("t", key);
    await endBoot("t", next, "ready");
    expect(writes).toEqual(["say hi", "go", "\r"]);
  });

  it("sends nothing when its CLI asks a question first, or its process is gone", async () => {
    const token = beginBoot("t");
    holdInput("t", "y");
    holdInput("t", "\r");
    await endBoot("t", token, "gone");
    expect(writes).toEqual([]);
    expect(isBooting("t")).toBe(false);
  });

  it("is ended only by its latest start: keys held by an earlier one stay, in order", async () => {
    const first = beginBoot("t");
    holdInput("t", "a");
    const second = beginBoot("t");
    holdInput("t", "b");
    await endBoot("t", first, "ready");
    expect(isBooting("t")).toBe(true);
    expect(writes).toEqual([]);
    await endBoot("t", second, "ready");
    expect(writes).toEqual(["ab"]);
  });

  it("says so on a running status, and no more once it ends; a status not running is left alone", async () => {
    terminalStatusStore.getState().set("t", { state: "running" });
    const token = beginBoot("t");
    expect(statusOf("t")).toEqual({ state: "running", booting: true });
    await endBoot("t", token, "ready");
    expect(statusOf("t")).toEqual({ state: "running" });
    terminalStatusStore.getState().set("s", { state: "exited", code: 1 });
    beginBoot("s");
    expect(statusOf("s")).toEqual({ state: "exited", code: 1 });
  });

  it("goes with its terminal, unsent", () => {
    beginBoot("t");
    holdInput("t", "a");
    forgetBoot("t");
    expect(isBooting("t")).toBe(false);
    expect(writes).toEqual([]);
  });
});

describe("watchBoot", () => {
  it("ends once the prompt shows twice in a row, and types what was held", async () => {
    const token = beginBoot("t");
    holdInput("t", "h");
    holdInput("t", "i");
    const { now, wait } = clock();
    // PowerShell's line, a frame of the prompt, its banner redrawn, then the prompt for good.
    await watchBoot("t", token, probe(["PS D:\\code> claude --resume x", CLAUDE, "▐▛███▜▌ Claude Code", CLAUDE, CLAUDE]), wait, now);
    expect(isBooting("t")).toBe(false);
    expect(writes).toEqual(["hi"]);
    expect(now()).toBe(400);
  });

  it("waits through a long start (a slow SessionStart hook) and ends when the prompt comes", async () => {
    const token = beginBoot("t");
    holdInput("t", "x");
    const { now, wait } = clock();
    const screens = [...Array<string>(90).fill(""), CLAUDE];
    await watchBoot("t", token, probe(screens), wait, now);
    expect(writes).toEqual(["x"]);
    expect(now()).toBeGreaterThanOrEqual(9000);
  });

  it("types nothing into a question its CLI asks first: the user answers it", async () => {
    for (const question of [TRUST, MCP_ONE]) {
      writes = [];
      const token = beginBoot("t");
      holdInput("t", "\r");
      holdInput("t", "1");
      const { now, wait } = clock();
      await watchBoot("t", token, probe([question], { quietMs: () => BOOT_DIALOG_QUIET_MS }), wait, now);
      expect(isBooting("t")).toBe(false);
      expect(writes).toEqual([]);
    }
  });

  it("reads no question on a screen still being drawn", async () => {
    const token = beginBoot("t");
    const { now, wait } = clock();
    await watchBoot("t", token, probe([TRUST], { quietMs: () => BOOT_DIALOG_QUIET_MS - 1 }), wait, now);
    // Never still long enough: no question was read, and the timeout ended it.
    expect(now()).toBe(BOOT_TIMEOUT_MS);
  });

  it("ends, sending nothing, when its process ends", async () => {
    const token = beginBoot("t");
    holdInput("t", "a");
    const { now, wait } = clock();
    let running = true;
    await watchBoot("t", token, probe([""], { running: () => running }), (ms) => wait(ms).then(() => void (running = false)), now);
    expect(isBooting("t")).toBe(false);
    expect(writes).toEqual([]);
  });

  it("lets the text typed go after the timeout when no prompt is read, but no Enter: it might answer a question not read", async () => {
    const token = beginBoot("t");
    for (const key of ["a", "\r", "b", "\r"]) holdInput("t", key);
    const { now, wait } = clock();
    await watchBoot("t", token, probe(["something dummyPlane cannot read"]), wait, now);
    expect(now()).toBe(BOOT_TIMEOUT_MS);
    expect(writes).toEqual(["ab"]);
  });

  it("takes a CLI whose prompt it does not read as up at once", async () => {
    const token = beginBoot("t");
    holdInput("t", "l");
    holdInput("t", "s");
    const { now, wait } = clock();
    await watchBoot("t", token, probe([""], { agent: "shell" }), wait, now);
    expect(now()).toBe(100);
    expect(writes).toEqual(["ls"]);
  });

  it("leaves a later start's boot alone", async () => {
    const token = beginBoot("t");
    beginBoot("t");
    const { now, wait } = clock();
    await watchBoot("t", token, probe([CLAUDE], { running: () => false }), wait, now);
    expect(isBooting("t")).toBe(true);
  });
});

it("ends, typing the text held without its Enter, when its screen cannot be read: nothing is held for good", async () => {
  const token = beginBoot("t");
  holdInput("t", "a");
  holdInput("t", "\r");
  const { now, wait } = clock();
  const unreadable = probe([""], {
    screen: () => {
      throw new TypeError("no buffer");
    },
  });
  await watchBoot("t", token, unreadable, wait, now);
  expect(isBooting("t")).toBe(false);
  expect(writes).toEqual(["a"]);
});

describe("afterBoot", () => {
  it("is null when the terminal does not boot", () => {
    expect(afterBoot("t")).toBeNull();
  });

  it("resolves with how the boot ended, once what it held was typed", async () => {
    const token = beginBoot("t");
    holdInput("t", "h");
    const order: string[] = [];
    const ended = afterBoot("t")!.then((outcome) => void order.push(`ended ${outcome} after ${writes.join("")}`));
    await endBoot("t", token, "ready");
    await ended;
    expect(order).toEqual(["ended ready after h"]);
  });

  it("tells a question, and a terminal that closed meanwhile", async () => {
    const token = beginBoot("t");
    const asked = afterBoot("t");
    await endBoot("t", token, "question");
    await expect(asked).resolves.toBe("question");
    beginBoot("u");
    const closed = afterBoot("u");
    forgetBoot("u");
    await expect(closed).resolves.toBe("gone");
  });
});
