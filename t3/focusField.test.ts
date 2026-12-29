// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { focusField } from "./focusField";

const field = () => document.querySelector<HTMLElement>("[contenteditable=true]")!;
const drawn = () => new Promise((done) => setTimeout(done, 0));
/** Whether the caret stands after everything the field holds. */
const atEnd = () => {
  const range = document.getSelection()!.getRangeAt(0);
  const rest = document.createRange();
  rest.selectNodeContents(field());
  rest.setStart(range.endContainer, range.endOffset);
  return range.collapsed && rest.toString() === "";
};
const caretAtStart = () => document.getSelection()!.collapse(field().firstChild, 0);

beforeEach(() => {
  document.body.innerHTML = '<div contenteditable="true" tabindex="0"><p>the first pick</p></div>';
});
afterEach(() => {
  focusField(null);
  vi.useRealTimers();
});

it("gives the field the keyboard, the caret after its words", () => {
  focusField(field());
  expect(document.activeElement).toBe(field());
  expect(atEnd()).toBe(true);
});

it("follows the words that are drawn after it", async () => {
  focusField(field());
  field().insertAdjacentHTML("beforeend", "<p>the second pick</p>");
  caretAtStart();
  await drawn();
  expect(atEnd()).toBe(true);
});

it("leaves the caret alone once the person types", async () => {
  focusField(field());
  field().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  field().insertAdjacentHTML("beforeend", "<p>more</p>");
  caretAtStart();
  await drawn();
  expect(atEnd()).toBe(false);
});

it("leaves it alone once the words had their time", async () => {
  vi.useFakeTimers();
  focusField(field());
  vi.advanceTimersByTime(1500);
  vi.useRealTimers();
  field().insertAdjacentHTML("beforeend", "<p>more</p>");
  caretAtStart();
  await drawn();
  expect(atEnd()).toBe(false);
});
