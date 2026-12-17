import { createStore, useStore } from "zustand";
import { dialogOf } from "@/agents/dialogScreen";
import { ptyWrite, type AgentId } from "@/ipc/pty";
import { promptUp } from "@/mission/ready";
import { statusOf, terminalStatusStore } from "@/store/terminalStatus";
import { trackInput } from "./draft";

/**
 * A terminal boots from the moment its start is asked (a new agent, a restart, a wake, a key typed into a stopped
 * one) until its CLI's prompt is up: its shell, then its CLI, then (a resumed one) its conversation read back. Claude's
 * prompt takes typing while its SessionStart hooks still run (checked on 2.1.351: prompt at 1.2 s, typing shown at once,
 * an 8 s hook over at 9.7 s); its first answer waits for them. Meanwhile its pill reads Starting (`booting` on its running
 * status), a card over it says so, and what the user types is held here: sent before the process is spawned it was
 * refused, and sent to a shell or a CLI still starting it was lost (checked on ConPTY: keys written while PowerShell and
 * Node start never reach the program). Once the prompt shows it goes in, as typed. A question its CLI asks first (trust,
 * new MCP servers, a login) is the user's to answer: held keys are not typed into it, nor sent to a process that ended
 * or never started. xterm's own answers to the queries of its program or of ConPTY are never held (`isTerminalReport`):
 * ConPTY shows nothing until its cursor query is answered.
 */

/** How often a booting terminal's screen is read. */
export const BOOT_TICK_MS = 100;
/** How long a screen with a question on it stays still before it counts as one: a frame drawing is no question. */
export const BOOT_DIALOG_QUIET_MS = 500;
/** Past this with no prompt read, the boot ends and what was typed goes in, its Enters left out (`unsure`). */
export const BOOT_TIMEOUT_MS = 60_000;
/** Before an Enter that was typed: a CLI that reads text and Enter at once takes the Enter for a pasted newline. */
export const ENTER_GAP_MS = 50;

/**
 * How a boot ended: "ready", its prompt is up, what was held goes in as typed; "unsure", no prompt was read (the
 * timeout, a screen that could not be read), the text goes in without its Enters, which might answer a question not
 * read or run a line in a shell; "question", its CLI asks first, the user's to answer; "gone", its process ended or
 * never started, or the terminal closed. Nothing is sent on the last two.
 */
export type BootOutcome = "ready" | "unsure" | "question" | "gone";

interface Boot {
  /** Which start the boot belongs to: a later start's boot is not ended by an earlier start's watch. */
  token: number;
  /** What xterm gave for the user's keys, pastes and compositions, in order. */
  chunks: string[];
}

interface BootState {
  boots: Record<string, Boot>;
}

export const bootStore = createStore<BootState>()(() => ({ boots: {} }));

let tokens = 0;
/** Who waits for a terminal's boot to end (`afterBoot`). */
const waiters = new Map<string, ((outcome: BootOutcome) => void)[]>();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const bootOf = (nodeId: string): Boot | undefined => bootStore.getState().boots[nodeId];

function put(nodeId: string, boot: Boot | undefined) {
  bootStore.setState((s) => {
    const boots = { ...s.boots };
    if (boot) boots[nodeId] = boot;
    else delete boots[nodeId];
    return { boots };
  });
}

/** Its running status says it boots, or no more: every pill reads it (`pillOf`). A status not running has nothing to say. */
function markStatus(nodeId: string, booting: boolean) {
  const status = statusOf(nodeId);
  if (status.state !== "running" || (status.booting === true) === booting) return;
  terminalStatusStore.getState().set(nodeId, booting ? { state: "running", booting: true } : { state: "running" });
}

/** Whether the terminal boots: what the user types waits for its prompt. */
export function isBooting(nodeId: string): boolean {
  return bootOf(nodeId) !== undefined;
}

/**
 * A start of `nodeId` is asked: from now on, what the user types waits. Keys held by a start before it (a restart
 * asked while one boots) stay, in their order. The token names this start for `watchBoot` and `endBoot`.
 */
export function beginBoot(nodeId: string): number {
  const token = ++tokens;
  put(nodeId, { token, chunks: bootOf(nodeId)?.chunks ?? [] });
  markStatus(nodeId, true);
  return token;
}

/** Holds what xterm gave for the user's input while the terminal boots; false when it does not, and the data goes on. */
export function holdInput(nodeId: string, data: string): boolean {
  const boot = bootOf(nodeId);
  if (!boot) return false;
  put(nodeId, { ...boot, chunks: [...boot.chunks, data] });
  return true;
}

/** Tells those waiting for the boot of `nodeId` how it ended. */
function settle(nodeId: string, outcome: BootOutcome) {
  const waiting = waiters.get(nodeId) ?? [];
  waiters.delete(nodeId);
  for (const resolve of waiting) resolve(outcome);
}

/**
 * The start `token` is over (`BootOutcome`): what was held goes in or not, then those waiting hear how it ended. A
 * later start's boot is left as it is.
 */
export async function endBoot(nodeId: string, token: number, outcome: BootOutcome): Promise<void> {
  const boot = bootOf(nodeId);
  if (!boot || boot.token !== token) return;
  put(nodeId, undefined);
  markStatus(nodeId, false);
  if (outcome === "ready" || outcome === "unsure") await sendHeld(nodeId, boot.chunks, outcome === "ready");
  settle(nodeId, outcome);
}

/** The terminal is gone: its boot and what it held go with it, unsent. */
export function forgetBoot(nodeId: string) {
  if (bootOf(nodeId)) put(nodeId, undefined);
  settle(nodeId, "gone");
}

/**
 * Resolves once the boot of `nodeId` ended, and what it held was typed, with how it ended; null when it does not boot.
 * A line dummyPlane types for the user (a foot's field, the command bar) waits for it: typed into a CLI still starting,
 * it would be lost.
 */
export function afterBoot(nodeId: string): Promise<BootOutcome> | null {
  if (!isBooting(nodeId)) return null;
  return new Promise((resolve) => waiters.set(nodeId, [...(waiters.get(nodeId) ?? []), resolve]));
}

/**
 * The writes that type `chunks` again: the text as one write, each Enter apart. An Enter (or several) before any
 * text is dropped: the key that woke a sleeping agent asked it to start, not to send an empty line. `enters` false:
 * the text alone, every typed Enter left out.
 */
export function heldWrites(chunks: readonly string[], enters = true): string[] {
  if (!enters) return heldWrites(chunks.filter((chunk) => chunk !== "\r"));
  const writes: string[] = [];
  let text = "";
  for (const chunk of chunks) {
    if (chunk !== "\r") {
      text += chunk;
      continue;
    }
    if (text) writes.push(text);
    text = "";
    if (writes.length > 0) writes.push("\r");
  }
  if (text) writes.push(text);
  return writes;
}

/** Types what was held into the prompt now up, as the user typed it (`enters` false: without its Enters); a process gone meanwhile ends it. */
async function sendHeld(nodeId: string, chunks: readonly string[], enters: boolean, wait = sleep) {
  const writes = heldWrites(chunks, enters);
  if (writes.length === 0) return;
  // Counted as typed: a half-written line holds dummyPlane's own lines back (./draft.ts).
  for (const chunk of chunks) if (enters || chunk !== "\r") trackInput(nodeId, chunk);
  try {
    for (const data of writes) {
      if (data === "\r") await wait(ENTER_GAP_MS);
      await ptyWrite(nodeId, data);
    }
  } catch (error) {
    console.warn(`terminal ${nodeId}: what was typed while it started was not sent`, error);
  }
}

/** What a booting terminal's watch reads of it. */
export interface BootProbe {
  /** The CLI it runs: each draws its prompt its own way (`promptUp`); one not read is taken as up. */
  agent: AgentId;
  running(): boolean;
  /** The current session's screen, as text. */
  screen(): string;
  /** How long it has written nothing. */
  quietMs(): number;
}

/**
 * Watches the start `token` of `nodeId` once its process is spawned, until its prompt shows (twice in a row: one
 * frame of a CLI still drawing is no prompt yet), a question asks first, its process ends, or `BOOT_TIMEOUT_MS`.
 * Returns at once when a later start took the boot over. A screen that cannot be read ends it as the timeout does
 * (`unsure`): what was typed is never held for good.
 */
export async function watchBoot(nodeId: string, token: number, probe: BootProbe, wait = sleep, now = Date.now): Promise<void> {
  const started = now();
  let seen = false;
  try {
    while (bootOf(nodeId)?.token === token) {
      if (!probe.running()) return endBoot(nodeId, token, "gone");
      const screen = probe.screen();
      if (promptUp(probe.agent, screen)) {
        if (seen) return endBoot(nodeId, token, "ready");
        seen = true;
      } else {
        seen = false;
        if (probe.quietMs() >= BOOT_DIALOG_QUIET_MS && dialogOf(screen, probe.agent)) return endBoot(nodeId, token, "question");
      }
      if (now() - started >= BOOT_TIMEOUT_MS) return endBoot(nodeId, token, "unsure");
      await wait(BOOT_TICK_MS);
    }
  } catch (error) {
    console.warn(`terminal ${nodeId}: its prompt could not be read while it started`, error);
    return endBoot(nodeId, token, "unsure");
  }
}

/**
 * What xterm sends on its own, answering what its program or ConPTY asked (one or more in a row): a cursor position,
 * device attributes, a status, a mode, a window size, keyboard flags, focus in and out, an OSC colour, a DCS reply. No
 * key the user presses reads so, but for Ctrl+F3, encoded as a cursor report: sent at once, as before.
 */
const REPORTS =
  /^(?:\x1b\[\??\d+;\d+R|\x1b\[[?>=]?[\d;]*c|\x1b\[\d*n|\x1b\[\??[\d;]*\$y|\x1b\[[\d;]*t|\x1b\[\?[\d;]*u|\x1b\[[IO]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/;

/** Whether `data` from xterm's onData is its own answer to a query, not the user's input. */
export function isTerminalReport(data: string): boolean {
  return REPORTS.test(data);
}

/** Longest held text a card shows: the end of it. */
const PREVIEW_CHARS = 60;

/** What the user typed while it boots, as it reads: text and pastes, Backspace applied, an Enter as ↵, keys that edit nothing left out. */
export function heldPreview(chunks: readonly string[]): string {
  let chars: string[] = [];
  for (const chunk of chunks) {
    const pasted = /^\x1b\[200~([\s\S]*?)(?:\x1b\[201~)?$/.exec(chunk);
    if (pasted) {
      chars.push(...pasted[1].replace(/[\r\n]+/g, " "));
      continue;
    }
    if (chunk.startsWith("\x1b")) continue;
    for (const char of chunk) {
      if (char === "\x7f" || char === "\b") chars = chars.slice(0, -1);
      else if (char === "\r") chars.push(" ", "↵", " ");
      else if (char >= " ") chars.push(char);
    }
  }
  const text = chars.join("").trim();
  const all = [...text];
  return all.length > PREVIEW_CHARS ? `…${all.slice(-PREVIEW_CHARS).join("")}` : text;
}

/** What `nodeId` holds while it boots, for its card; undefined when it does not boot. */
export function useBoot(nodeId: string): readonly string[] | undefined {
  return useStore(bootStore, (s) => s.boots[nodeId]?.chunks);
}
