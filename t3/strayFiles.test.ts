// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { keepStrayFiles } from "./strayFiles";

let stop: () => void;
beforeEach(() => void (stop = keepStrayFiles(window)));
afterEach(() => {
  stop();
  document.body.replaceChildren();
});

function drag(type: "dragover" | "drop", on: Element, types: string[]) {
  const dataTransfer = { types, dropEffect: "copy" };
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
  on.dispatchEvent(event);
  return { kept: event.defaultPrevented, effect: dataTransfer.dropEffect };
}

it("keeps the browser from opening a file that nothing in the page takes", () => {
  const list = document.body.appendChild(document.createElement("nav"));
  expect(drag("dragover", list, ["Files"])).toEqual({ kept: true, effect: "none" });
  expect(drag("drop", list, ["Files"]).kept).toBe(true);
});

it("leaves the page the files it takes, and every other drag", () => {
  const thread = document.body.appendChild(document.createElement("main"));
  thread.addEventListener("dragover", (event) => event.preventDefault());
  expect(drag("dragover", thread, ["Files"]).effect).toBe("copy");
  expect(drag("drop", document.body, ["text/plain"]).kept).toBe(false);
});
