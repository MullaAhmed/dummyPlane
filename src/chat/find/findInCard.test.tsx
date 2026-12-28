// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import type { ChatTool } from "@/engine/reducer";
import { ChatCard } from "../ChatCard";
import type { ChatShown } from "../shown";
import { actionsOf, shownOf } from "../testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const said = (id: string, text: string, role: "user" | "assistant" = "assistant"): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role, text, streaming: false, run: 1, at: 0 } });
const step = (id: string, input: string): ChatTool => ({ kind: "tool", id, type: "command_execution", title: "Ran command", input, status: "completed", run: 1, at: 1 });
const work = (id: string, ...steps: ChatTool[]): FeedRow => ({ kind: "work", id, run: 1, steps, live: false, files: 0, ms: null });

const ROWS: FeedRow[] = [
  said("m1", "Where is the walnut?", "user"),
  work("w1", step("s1", "ls"), step("s2", "grep -rn walnut src")),
  said("m2", "The **wal**nut is in `src`. A walnut and a WALNUT."),
];

let root: Root;
let host: HTMLDivElement;
let actions: ReturnType<typeof actionsOf>;
let shown: ChatShown;
/** What the page paints: the browser's own marks, which happy-dom has none of. */
let marks: Map<string, Set<Range>>;

const draw = (more: Partial<ChatShown> = {}) => act(async () => root.render(<ChatCard nodeId="batman" header={<header />} shown={(shown = { ...shown, ...more })} actions={actions} />));
const settle = (ms = 400) => act(async () => new Promise((done) => setTimeout(done, ms)));
const bar = () => host.querySelector<HTMLElement>('[role="search"]');
const field = () => bar()!.querySelector("input")!;
const count = () => bar()!.querySelector("[data-find-count]")!.textContent;
const now = () => [...(marks.get("dp-find-now") ?? [])].map((range) => range.toString());
/** The words the current mark stands in. */
const place = () => [...(marks.get("dp-find-now") ?? [])][0]?.startContainer.parentElement?.closest("[data-find]")?.getAttribute("data-find");
const press = (target: Element, key: string, more: KeyboardEventInit = {}) =>
  act(async () => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
    target.dispatchEvent(event);
    return event;
  });
const open = async () => {
  await press(host.querySelector("[data-chat-field]")!, "f", { ctrlKey: true });
  await settle(30);
};
const type = async (words: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), words);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};

beforeEach(async () => {
  marks = new Map();
  vi.stubGlobal("CSS", Object.assign(Object.create(globalThis.CSS ?? {}), { escape: (text: string) => text, highlights: marks }));
  vi.stubGlobal("Highlight", class extends Set<Range> { constructor(...ranges: Range[]) { super(ranges); } });
  actions = actionsOf();
  shown = shownOf({ rows: ROWS });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await draw();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("find in a chat's card", () => {
  it("opens on Ctrl+F while the card has the keyboard, takes the keyboard, and no key of it reaches the canvas", async () => {
    const heard = vi.fn();
    host.addEventListener("keydown", heard);
    expect(bar()).toBeNull();
    await open();
    expect(document.activeElement).toBe(field());
    await press(field(), "a");
    await press(field(), "Delete");
    expect(heard).not.toHaveBeenCalled();
  });

  it("counts every match of the conversation, a folded step's too, and goes round both ways", async () => {
    await open();
    await type("walnut");
    expect(count()).toBe("1/5");
    const seen: (string | null | undefined)[] = [place()];
    for (let i = 0; i < 5; i++) {
      await press(field(), "Enter");
      await settle();
      seen.push(place());
    }
    expect(seen).toEqual(["m1", "s2", "m2", "m2", "m2", "m1"]);
    expect(count()).toBe("1/5");
    await press(field(), "Enter", { shiftKey: true });
    await settle();
    expect([count(), now()]).toEqual(["5/5", ["WALNUT"]]);
  });

  it("opens the steps that hold the match it goes to, and leaves them open", async () => {
    await open();
    await type("grep -rn");
    expect(host.querySelector('[data-find="s2"]')?.textContent).toBe("Ran grep -rn walnut src");
    expect(now()).toEqual(["grep -rn"]);
    // As its line reads, its verb too.
    await type("ran grep");
    expect([count(), now()]).toEqual(["1/1", ["Ran grep"]]);
    await press(field(), "Escape");
    expect(host.querySelector('[data-find="s2"]')).not.toBeNull();
  });

  it("closes on Escape, its marks gone and the keyboard back in the message field; the chat keeps the keyboard", async () => {
    await open();
    await type("walnut");
    expect(marks.get("dp-find")?.size).toBeGreaterThan(0);
    await press(field(), "Escape");
    expect(bar()).toBeNull();
    expect([...(marks.get("dp-find") ?? []), ...(marks.get("dp-find-now") ?? [])]).toEqual([]);
    expect(document.activeElement).toBe(host.querySelector("[data-chat-field]"));
    expect(actions.leave).not.toHaveBeenCalled();
  });

  it("reads the older messages of a long chat once something is asked for, says so meanwhile, and keeps its place when they come", async () => {
    await draw({ more: true });
    await open();
    expect(actions.earlier).not.toHaveBeenCalled();
    await type("grep");
    expect(actions.earlier).toHaveBeenCalled();
    expect(bar()!.textContent).toContain("Reading older messages…");
    expect(count()).toBe("1/1");
    await draw({ more: false, rows: [said("m0", "grep it", "user"), ...ROWS] });
    await settle();
    expect(bar()!.textContent).not.toContain("older messages");
    expect([count(), place()]).toEqual(["2/2", "s2"]);
  });

  it("says plainly that older messages are not searched while they cannot be read", async () => {
    await draw({ more: true, link: { state: "reconnecting" } });
    await open();
    await type("walnut");
    expect(actions.earlier).not.toHaveBeenCalled();
    expect(bar()!.textContent).toContain("Older messages are not searched");
  });

  it("stands over the conversation, apart from what asks: it takes room, and lies over nothing", async () => {
    await open();
    const asks = host.querySelector("[data-chat-asks]")!;
    expect(bar()!.compareDocumentPosition(asks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar()!.className).toContain("shrink-0");
    expect(bar()!.className).not.toMatch(/absolute|fixed|sticky/);
    // In a low card what asks has no room to lose: the message field gives way until find closes.
    const column = host.querySelector("[data-chat-field]")!.closest("[data-node-chrome]")!;
    expect(column.className).toContain("in-data-finding:[@container(max-height:15rem)]:hidden");
    expect(column.closest("[data-finding]")).not.toBeNull();
    await press(field(), "Escape");
    expect(host.querySelector("[data-finding]")).toBeNull();
  });

  it("answers at once in a long chat, before its start is drawn, and goes there once it is", async () => {
    const resting: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (run: () => void) => resting.push(run));
    vi.stubGlobal("cancelIdleCallback", () => undefined);
    await act(async () => root.render(null));
    await draw({ rows: Array.from({ length: 2000 }, (_, i) => said(`l${i}`, i === 3 ? "the only walnut" : `line ${i}`)) });
    await open();
    const drawn = host.querySelectorAll("[data-find]").length;
    expect(drawn).toBeLessThan(100);
    await type("walnut");
    expect([count(), now()]).toEqual(["1/1", []]);
    // The search draws none of it sooner.
    expect(host.querySelectorAll("[data-find]")).toHaveLength(drawn);
    while (resting.length > 0) await act(async () => resting.splice(0).forEach((run) => run()));
    await settle();
    expect([place(), now()]).toEqual(["l3", ["walnut"]]);
  });
});
