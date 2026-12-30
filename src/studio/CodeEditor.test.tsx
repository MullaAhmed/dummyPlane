// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { highlightingFor } from "@codemirror/language";
import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { themeStore, type ThemeChoice } from "@/app/theme";
import { readSource } from "@/theme/cssBlocks";
import { CodeEditor, revealLine } from "./CodeEditor";
import { syntaxStyleFor } from "./syntaxTheme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  // Only the flash's own timers: CodeMirror measures on animation frames.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(<CodeEditor path="a.ts" text={"one\ntwo\nthree\n"} revision={{ id: 0, kind: "open" }} onChange={() => {}} onSave={() => {}} />),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const view = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
/**
 * Go to `line`. The editor is blurred first: happy-dom fires selectionchange at once, inside
 * CodeMirror's update, where a browser fires it later; unfocused, the update writes no selection.
 */
const reveal = (line: number) =>
  act(async () => {
    view().contentDOM.blur();
    revealLine(view(), line);
  });
const lit = () => [...host.querySelectorAll(".cm-dp-flash")].map((line) => line.textContent);
const fading = () => [...host.querySelectorAll(".cm-dp-flash-out")].map((line) => line.textContent);

it("lights the line reached at once, holds it, fades it out, then puts it out", async () => {
  await reveal(2);
  expect(lit()).toEqual(["two"]);
  await act(async () => vi.advanceTimersByTime(1199));
  expect(lit()).toEqual(["two"]);
  await act(async () => vi.advanceTimersByTime(1));
  expect([lit(), fading()]).toEqual([[], ["two"]]);
  await act(async () => vi.advanceTimersByTime(200));
  expect([lit(), fading()]).toEqual([[], []]);
});

it("keeps a new reveal lit its full time: the last reveal's timer is cleared", async () => {
  await reveal(1);
  await act(async () => vi.advanceTimersByTime(1000));
  await reveal(3);
  await act(async () => vi.advanceTimersByTime(1000));
  // The first reveal's 1200 ms have passed: its timer must not fade the second.
  expect([lit(), fading()]).toEqual([["three"], []]);
});

it("clears its flash's timer when the editor goes", async () => {
  const set = vi.spyOn(globalThis, "setTimeout");
  await reveal(2);
  // The flash's step is the last timer the reveal sets.
  const flashTimer = set.mock.results[set.mock.results.length - 1].value;
  const clear = vi.spyOn(globalThis, "clearTimeout");
  await act(async () => root.render(<></>));
  expect(clear).toHaveBeenCalledWith(flashTimer);
  set.mockRestore();
  clear.mockRestore();
});

it("fades on a one-shot class, never a transition on the editor's lines", () => {
  const editor = readSource("studio/CodeEditor.tsx");
  expect(editor).toContain('".cm-dp-flash-out": { animation: "dp-flash-out var(--dp-dur) var(--dp-ease-out) both" }');
  expect(editor).not.toMatch(/"\.cm-(line|activeLine)[^"]*":\s*\{[^}]*transition/);
  expect(readSource("index.css")).toMatch(/@keyframes dp-flash-out \{\s*from \{\s*background-color: var\(--dp-accent-soft\);\s*\}\s*\}/);
});

it("recolors the code at once when the palette changes", async () => {
  const before = themeStore.getState().choice;
  const keyword = () => highlightingFor(view().state, [tags.keyword]);
  try {
    for (const palette of ["calm", "expressive"] as ThemeChoice[]) {
      await act(async () => themeStore.setState({ choice: palette }));
      expect(keyword(), palette).toBe(syntaxStyleFor(palette).style([tags.keyword]));
      expect(view().state.facet(EditorView.darkTheme), palette).toBe(palette !== "calm");
    }
  } finally {
    await act(async () => themeStore.setState({ choice: before }));
  }
});

it("draws the matched brackets, the gutter and special characters in the palette's tokens, not CodeMirror's colors", () => {
  const editor = readSource("studio/CodeEditor.tsx");
  expect(editor).toContain('"&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--dp-accent-soft)", outline: "1px solid var(--dp-text-3)" }');
  expect(editor).toContain('"&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "transparent", outline: "1px solid var(--dp-danger)" }');
  expect(editor).toContain('".cm-specialChar": { color: "var(--dp-danger)" }');
  expect(editor).toContain('".cm-gutters": { backgroundColor: "transparent", color: "var(--dp-text-3)", border: "none" }');
});

describe("find in a file", () => {
  const bar = () => host.querySelector<HTMLElement>("[data-file-find]");
  const named = <T extends HTMLElement>(name: string) => bar()!.querySelector<T>(`[aria-label="${name}"]`)!;
  const worded = (words: string) => [...bar()!.querySelectorAll("button")].find((b) => b.textContent === words)!;
  const count = () => bar()!.querySelector("[data-find-count]")!.textContent;
  const type = (name: string, words: string) =>
    act(async () => {
      const field = named<HTMLInputElement>(name);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const key = (name: string, press: KeyboardEventInit) => act(async () => void named(name).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...press })));
  const open = async () => {
    await act(async () => {
      view().contentDOM.blur();
      openSearchPanel(view());
    });
  };

  it("opens the app's own bar with the keyboard in it, counts the matches and goes through them", async () => {
    await open();
    expect(document.activeElement).toBe(named("Find in this file"));
    // Not the editor's own bar, with its boxes and its lower-case words.
    expect(host.querySelector(".cm-search, .cm-textfield, .cm-button")).toBeNull();
    expect(count()).toBe("");
    await type("Find in this file", "e");
    expect(count()).toBe("3");
    await key("Find in this file", { key: "Enter" });
    expect(count()).toBe("1/3");
    await key("Find in this file", { key: "Enter" });
    expect(count()).toBe("2/3");
    await key("Find in this file", { key: "Enter", shiftKey: true });
    expect(count()).toBe("1/3");
    await act(async () => named("Previous match").click());
    expect(count()).toBe("3/3");
    await type("Find in this file", "zebra");
    expect(count()).toBe("0/0");
    expect(named<HTMLButtonElement>("Next match").disabled).toBe(true);
  });

  it("matches as asked: the case, whole words, a pattern; a pattern that is none finds nothing and says so", async () => {
    await open();
    await type("Find in this file", "T");
    expect(count()).toBe("2");
    await act(async () => named("Match case").click());
    expect(named("Match case").getAttribute("aria-pressed")).toBe("true");
    expect(count()).toBe("0/0");
    await act(async () => named("Match case").click());
    await type("Find in this file", "on");
    expect(count()).toBe("1");
    await act(async () => named("Whole word").click());
    expect(count()).toBe("0/0");
    await act(async () => named("Whole word").click());
    await act(async () => named("Regular expression").click());
    await type("Find in this file", "t[wh]");
    expect(count()).toBe("2");
    await type("Find in this file", "t[");
    expect(count()).toBe("0/0");
    expect(named("Find in this file").getAttribute("aria-invalid")).toBe("true");
  });

  it("replaces one, then all, and Escape closes it", async () => {
    await open();
    await type("Find in this file", "e");
    await type("Replace with", "E");
    await key("Find in this file", { key: "Enter" });
    await key("Replace with", { key: "Enter" });
    expect(view().state.doc.toString()).toBe("onE\ntwo\nthree\n");
    await act(async () => worded("Replace all").click());
    expect(view().state.doc.toString()).toBe("onE\ntwo\nthrEE\n");
    // Held back: happy-dom would fire selectionchange inside the editor's update, as in `reveal`.
    const focus = vi.spyOn(view(), "focus").mockImplementation(() => {});
    await key("Find in this file", { key: "Escape" });
    expect(bar()).toBeNull();
    expect(focus, "the text takes the keyboard again").toHaveBeenCalled();
  });
});
