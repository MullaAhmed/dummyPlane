// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installNativeMenuRule } from "./nativeMenu";

let stop: () => void;

beforeEach(() => {
  stop = installNativeMenuRule(window);
});

afterEach(() => {
  stop();
  window.getSelection()?.removeAllRanges();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** The page's `html`, and the element `selector` names in it. */
function page(html: string, selector: string): Element {
  document.body.innerHTML = html;
  return document.querySelector(selector)!;
}

/** A right click on `target`, as the mouse makes it; whether Windows' menu would open. */
function opens(target: Element | Text, at: { x?: number; y?: number; button?: number } = {}): boolean {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: at.button ?? 2, clientX: at.x ?? 0, clientY: at.y ?? 0 });
  target.dispatchEvent(event);
  return !event.defaultPrevented;
}

/** Selects the text of `element`, drawn where `box` says (a test's page lays nothing out). */
function select(element: Element, box = { left: 10, right: 110, top: 20, bottom: 40 }) {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.getClientRects = () => [box] as unknown as DOMRectList;
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  vi.spyOn(selection, "getRangeAt").mockReturnValue(range);
}

describe("Windows' menu", () => {
  it.each([
    ["a text input", '<input id="at">'],
    ["a search input", '<input id="at" type="search">'],
    ["a password", '<input id="at" type="password">'],
    ["a number", '<input id="at" type="number">'],
    ["a textarea", '<textarea id="at"></textarea>'],
    ["a message field", '<div contenteditable="true"><p><span id="at">Hi</span></p></div>'],
    ["a link", '<a href="https://example.test/"><span id="at">docs</span></a>'],
    ["a terminal", '<div class="xterm"><div id="at">$ ls</div></div>'],
    ["the code editor's gutter", '<div class="cm-editor"><div id="at" class="cm-gutters">1</div></div>'],
  ])("stays on %s", (_, html) => {
    expect(opens(page(html, "#at"))).toBe(true);
  });

  it.each([
    ["the title bar", '<header data-tauri-drag-region><span id="at">dummyPlane</span></header>'],
    ["empty ground", '<main id="at"></main>'],
    ["a button", '<button id="at">Notes</button>'],
    ["a tick box", '<input id="at" type="checkbox">'],
    ["a slider", '<input id="at" type="range">'],
    ["a select", '<select id="at"></select>'],
    ["words of a message", '<div data-message><p id="at">Sign-out clears the cookie</p></div>'],
    ["a code block", '<pre><code id="at">const a = 1;</code></pre>'],
    ["an anchor that goes nowhere", '<a id="at">no address</a>'],
    ["a box that says it is not editable", '<div contenteditable="false" id="at">fixed</div>'],
  ])("does not open on %s", (_, html) => {
    expect(opens(page(html, "#at"))).toBe(false);
  });

  it("stays on selected text, not beside it", () => {
    const words = page("<p id=at>Sign-out clears the cookie</p>", "#at");
    select(words);
    expect(opens(words, { x: 50, y: 30 })).toBe(true);
    expect(opens(words, { x: 200, y: 30 })).toBe(false);
    expect(opens(words, { x: 50, y: 60 })).toBe(false);
  });

  it("stays between two lines of selected text, which the tint covers", () => {
    const words = page('<p id="at" style="line-height: 30px">Sign-out clears the cookie</p>', "#at");
    select(words);
    expect(opens(words, { x: 50, y: 44 })).toBe(true);
    expect(opens(words, { x: 50, y: 46 })).toBe(false);
  });

  it("stays for the Menu key where the selection is, and nowhere else", () => {
    document.body.innerHTML = '<p id="words">Sign-out clears the cookie</p><button id="other">Notes</button>';
    select(document.getElementById("words")!);
    expect(opens(document.getElementById("words")!, { button: 0 })).toBe(true);
    expect(opens(document.getElementById("other")!, { button: 0 })).toBe(false);
  });

  it("leaves the app's own menu to answer first: its handler sees a right click nobody took", () => {
    const tab = page("<div id=at>Tab</div>", "#at");
    let seen: boolean | null = null;
    tab.addEventListener("contextmenu", (event) => {
      seen = event.defaultPrevented;
      event.preventDefault();
    });
    expect(opens(tab)).toBe(false);
    expect(seen).toBe(false);
  });

  it("is the person's browser's again once stopped", () => {
    stop();
    expect(opens(page("<main id=at></main>", "#at"))).toBe(true);
  });
});
