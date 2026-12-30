// @vitest-environment happy-dom
/** A terminal large in a browser, and on its card: it says whether what is typed goes to the PC, and why not. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { themeStore } from "@/app/theme";
import { HELD } from "@/host/wire";
import { TERMINAL_THEMES } from "@/nodes/terminal/terminalTheme";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { AgentCard } from "../cards/AgentCard";
import { followerMessages } from "../messages";
import { routeStore } from "../route";
import type { ScreenDeps, ScreenState } from "./xtermScreen";
import { TerminalView } from "./TerminalView";

const made = vi.hoisted(() => [] as unknown[]);
const calls = vi.hoisted(() => ({ attach: [] as boolean[], interrupt: 0, focus: 0, disposed: 0 }));
vi.mock("./xtermScreen", () => ({
  createScreen: (deps: unknown) => {
    made.push(deps);
    return { mount: () => undefined, layout: () => undefined, attach: (on: boolean) => void calls.attach.push(on), focus: () => void calls.focus++, interrupt: () => void calls.interrupt++, dispose: () => void calls.disposed++ };
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const t = followerMessages.terminal;
let root: Root;
let box: HTMLElement;
let seen: ((entries: { isIntersecting: boolean }[]) => void) | null;
const deps = () => made.at(-1) as ScreenDeps;
const state = (more: Partial<ScreenState>) => act(async () => deps().onState({ held: HELD.no, shows: "live", size: { cols: 80, rows: 24 }, small: false, ...more }));
const show = (what: React.ReactNode) => act(async () => root.render(<TooltipProvider>{what}</TooltipProvider>));
const CLI = { title: "Docs", name: "Rogue", agent: "claude", cwd: "C:/p", shell: "default", command: "", sessionId: "s" };

beforeEach(() => {
  made.length = 0;
  Object.assign(calls, { attach: [], interrupt: 0, focus: 0, disposed: 0 });
  seen = null;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { constructor(heard: typeof seen) { seen = heard; } observe() {} disconnect() {} });
  nodesStore.setState({ nodes: { n: { workspaceId: "c", kind: "terminal", payload: CLI } as unknown as NodeRecord } });
  terminalStatusStore.setState({ statuses: { n: { state: "running" } } });
  routeStore.setState({ projectId: "p", canvasId: "c", page: null, threadId: null }, true);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("says nothing while keys go to the PC, and else why they do not", async () => {
  await show(<TerminalView nodeId="n" />);
  expect(box.textContent).toContain(t.waiting);
  await state({});
  expect(box.querySelector("footer")).toBeNull();
  const words = [[HELD.viewOnly, t.viewOnly], [HELD.starting, t.starting], [HELD.question, t.question], [HELD.dialog, t.dialog], [HELD.noRight, t.noRight], ["cut", t.cut]] as const;
  for (const [held, { title, why }] of words) {
    await state({ held });
    expect(box.querySelector("footer")?.textContent).toBe(`${title}: ${why}`);
    // No key of the agent's own is offered either.
    expect(box.textContent).not.toContain(t.interrupt);
  }
});

it("says why no screen is shown in the terminal's own ink, large and on the card, as its ground is dark in the light palette too", async () => {
  const ink = (color: string) => Object.assign(document.createElement("i"), { style: `color: ${color}` }).style.color;
  themeStore.setState({ choice: "calm" });
  for (const [what, words] of [[<TerminalView key="view" nodeId="n" />, t.waiting], [<AgentCard key="card" nodeId="n" />, t.waiting]] as const) {
    await show(what);
    const note = await vi.waitFor(() => {
      const one = box.querySelector<HTMLElement>("[data-terminal-note]");
      expect(one?.textContent).toBe(words);
      return one!;
    });
    expect(note.style.color).toBe(ink(TERMINAL_THEMES.calm.foreground));
  }
});

it("says that a key was lost each time, until it may type again", async () => {
  await show(<TerminalView nodeId="n" />);
  await state({ held: HELD.question });
  await act(async () => deps().onNotTyped?.("held"));
  const first = box.querySelector("[role=alert]");
  expect(first?.textContent).toBe(t.lost.held);
  await act(async () => deps().onNotTyped?.("held"));
  expect(box.querySelector("[role=alert]")).not.toBe(first);
  await state({});
  expect(box.querySelector("footer")).toBeNull();
  await act(async () => deps().onNotTyped?.("long"));
  expect(box.querySelector("[role=alert]")?.textContent).toBe(t.lost.long);
});

it("is closed from here, and says when it is not there any more", async () => {
  await show(<TerminalView nodeId="n" />);
  expect([calls.attach, calls.focus]).toEqual([[true], 1]);
  await act(async () => nodesStore.setState({ nodes: {} }));
  expect(box.textContent).toContain(t.gone);
  expect(calls.disposed).toBe(1);
  routeStore.setState({ terminalId: "n" });
  await act(async () => box.querySelector<HTMLButtonElement>(`button[aria-label="${t.close}"]`)!.click());
  expect(routeStore.getState().terminalId).toBeUndefined();
});

it("on its card is sent only while it is seen and large enough to read, takes no key, and opens large", async () => {
  await show(<AgentCard nodeId="n" />);
  await vi.waitFor(() => expect(made).toHaveLength(1));
  vi.useFakeTimers();
  expect([deps().types, calls.attach]).toEqual([false, []]);
  await act(async () => seen!([{ isIntersecting: true }]));
  expect(calls.attach).toEqual([true]);
  await state({ small: true });
  expect(box.textContent).toContain(t.small);
  vi.advanceTimersByTime(1_000);
  expect(calls.attach).toEqual([true, false]);
  await state({});
  expect(calls.attach.at(-1)).toBe(true);
  // Passed by for a moment: not let go.
  await act(async () => seen!([{ isIntersecting: false }]));
  vi.advanceTimersByTime(500);
  await act(async () => seen!([{ isIntersecting: true }]));
  vi.advanceTimersByTime(2_000);
  expect(calls.attach.at(-1)).toBe(true);
  await act(async () => [...box.querySelectorAll("button")].find((one) => one.textContent === followerMessages.agent.openTerminal)!.click());
  expect(routeStore.getState().terminalId).toBe("n");
});

it("of one that does not run shows its last words instead, and nothing to open", async () => {
  terminalStatusStore.setState({ statuses: { n: { state: "stopped" } } });
  await show(<AgentCard nodeId="n" />);
  expect(made).toHaveLength(0);
  expect(box.textContent).toContain(followerMessages.agent.onPc);
  expect(box.textContent).not.toContain(followerMessages.agent.openTerminal);
});
