// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectionText, watchSelectCopy, type SelectCopyHost } from "./selectCopy";

// The user's clipboard is theirs: no test writes it. `write` stands in for it everywhere here.
let written: string[];
let stop: () => void;
let fails: boolean;
let on: boolean;

function watch(over: Partial<SelectCopyHost> = {}) {
  stop = watchSelectCopy(window, {
    enabled: () => on,
    inScope: (element) => element.closest("[data-chat]") !== null,
    write: async (text) => {
      if (fails) throw new Error("denied");
      written.push(text);
    },
    word: () => "Copied",
    trusted: () => true,
    ...over,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  written = [];
  fails = false;
  on = true;
  document.body.innerHTML = `
    <div data-chat>
      <div role="log">
        <p id="a">Hello there, general.</p>
        <pre id="code"><span class="select-none" aria-hidden="true">1</span>const x = 1;<button data-slot="button" aria-label="Copy code"><svg></svg></button></pre>
        <p id="blank">   </p>
      </div>
      <textarea id="field">draft words</textarea>
      <input id="secret" type="password" value="hunter2" />
    </div>
    <p id="outside">Canvas text</p>`;
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  document.getSelection()?.removeAllRanges();
});

const byId = (id: string) => document.getElementById(id)!;
const pointer = (type: string, target: Element, extra: PointerEventInit = {}) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerType: "mouse", clientX: 40, clientY: 60, ...extra }));
/** Selects the contents of `node` as the browser does while the button is down, and says so. */
function select(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}
/** A drag with the mouse from `from` that selects `what`, let go over `to`. */
async function drag(from: Element, what: Node, to: Element = from, extra: PointerEventInit = {}) {
  pointer("pointerdown", from, extra);
  select(what);
  pointer("pointerup", to, extra);
  await vi.advanceTimersByTimeAsync(20);
}
const copiedShown = () => document.querySelector("[data-copied]")?.textContent ?? null;

describe("copy on select", () => {
  it("copies what the mouse selected once let go, says Copied by the pointer, and leaves the selection", async () => {
    watch();
    await drag(byId("a"), byId("a"));
    expect(written).toEqual(["Hello there, general."]);
    expect(copiedShown()).toBe("Copied");
    expect(String(document.getSelection())).toBe("Hello there, general.");
  });

  it("copies a double or triple click's word or line: each is a press, a change and a release", async () => {
    watch();
    pointer("pointerdown", byId("a"), { detail: 2 } as PointerEventInit);
    select(byId("a").firstChild!);
    pointer("pointerup", byId("a"));
    await vi.advanceTimersByTimeAsync(20);
    expect(written).toEqual(["Hello there, general."]);
  });

  it("copies code as it reads: no line numbers, no buttons", async () => {
    watch();
    await drag(byId("code"), byId("code"));
    expect(written).toEqual(["const x = 1;"]);
  });

  it("still copies a drag begun in the conversation and let go outside it", async () => {
    watch();
    await drag(byId("a"), byId("a"), byId("outside"));
    expect(written).toEqual(["Hello there, general."]);
  });

  it("copies nothing in the message box or any field, a password above all", async () => {
    watch();
    await drag(byId("field"), byId("field"));
    await drag(byId("secret"), byId("secret"));
    // A selection that reaches into a field, from a press in the conversation.
    pointer("pointerdown", byId("a"));
    const range = document.createRange();
    range.setStart(byId("a").firstChild!, 0);
    range.setEnd(byId("field").firstChild!, 3);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    pointer("pointerup", byId("a"));
    await vi.advanceTimersByTimeAsync(20);
    expect(written).toEqual([]);
    expect(copiedShown()).toBeNull();
  });

  it("copies nothing for an empty or blank selection", async () => {
    watch();
    pointer("pointerdown", byId("a"));
    document.dispatchEvent(new Event("selectionchange"));
    pointer("pointerup", byId("a"));
    await drag(byId("blank"), byId("blank"));
    expect(written).toEqual([]);
  });

  it("copies nothing the app or an agent selected, nor a selection made by the keyboard", async () => {
    watch();
    // No press: selected by code, or with Shift and the arrows.
    select(byId("a"));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", shiftKey: true, bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    // A click that changes nothing over a selection made before: no copy either.
    pointer("pointerdown", byId("a"));
    pointer("pointerup", byId("a"));
    await vi.advanceTimersByTimeAsync(20);
    expect(written).toEqual([]);
  });

  it("copies nothing on a press outside a chat (the canvas, a menu)", async () => {
    watch();
    await drag(byId("outside"), byId("outside"));
    expect(written).toEqual([]);
  });

  it("takes only the person's own events: none a page or script made up", async () => {
    watch({ trusted: undefined });
    await drag(byId("a"), byId("a"));
    expect(written).toEqual([]);
  });

  it("does nothing with the switch off", async () => {
    on = false;
    watch();
    await drag(byId("a"), byId("a"));
    expect(written).toEqual([]);
  });

  it("says nothing when the clipboard refused it", async () => {
    fails = true;
    watch();
    await drag(byId("a"), byId("a"));
    expect(copiedShown()).toBeNull();
  });

  it("leaves Ctrl+C to the browser: it neither hears nor stops it", () => {
    watch();
    select(byId("a"));
    const key = new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true });
    const copy = new Event("copy", { bubbles: true, cancelable: true });
    document.dispatchEvent(key);
    document.dispatchEvent(copy);
    expect(key.defaultPrevented || copy.defaultPrevented).toBe(false);
    expect(written).toEqual([]);
  });
});

describe("selectionText", () => {
  it("is empty for no selection", () => {
    document.getSelection()!.removeAllRanges();
    expect(selectionText(document.getSelection()!)).toBe("");
  });
});

describe("what of a selection is its text", () => {
  const textOf = (html: string) => {
    document.body.innerHTML = `<div id="cut">${html}</div>`;
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("cut")!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    return selectionText(document.getSelection()!);
  };

  it("keeps the words drawn as plain buttons: a link, a file name, a step's line", () => {
    expect(textOf('See <button type="button" class="underline">the guide</button> and open <button type="button">src/app.ts</button> now.')).toBe("See the guide and open src/app.ts now.");
  });

  it("leaves out controls: the interface's buttons, icons, labelled icon buttons, hidden marks", () => {
    expect(textOf('Done<button data-slot="button">Send again</button><button aria-label="Copy code"><svg></svg></button><span aria-hidden="true">•</span>.')).toBe("Done.");
  });

  it("keeps unselectable words, and leaves out only a gutter of line numbers or diff marks", () => {
    expect(textOf('<span class="select-none">Note:</span> kept <span class="select-none">12</span><span class="select-none">+</span>line')).toBe("Note: kept line");
  });
});

describe("what of a selection is its text, in the Chat view's client", () => {
  it("copies a file chip as the page's own copy writes it, and a labelled button that shows words", () => {
    document.body.innerHTML = '<p id="cut">Open <button aria-label="File options for app.ts" data-markdown-copy="src/app.ts"><span>app.ts</span></button> and <button aria-label="Thread on main">main</button> then <button aria-label="Copy"><svg></svg></button>go.</p>';
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("cut")!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    expect(selectionText(document.getSelection()!)).toBe("Open src/app.ts and main then go.");
  });
});
