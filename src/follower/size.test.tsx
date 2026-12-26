// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { LEAST_HEIGHT, LEAST_WIDTH, useFits } from "./size";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
const now = { fits: false };
function Reader() {
  now.fits = useFits();
  return null;
}
function open(width: number, height: number) {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  root = createRoot(document.createElement("div"));
  act(() => root!.render(<Reader />));
}
const resize = (width: number, height: number) =>
  act(() => {
    Object.assign(window, { innerWidth: width, innerHeight: height });
    window.dispatchEvent(new Event("resize"));
  });
afterEach(() => act(() => root?.unmount()));

it("is the whole app's from 960 by 500, and gives way to the chats under it", () => {
  open(1280, 700);
  expect(now.fits).toBe(true);
  resize(960, 500);
  expect(now.fits).toBe(true);
  resize(959, 700);
  expect(now.fits).toBe(false);
  resize(1024, 499);
  expect(now.fits).toBe(false);
  resize(1024, 700);
  expect(now.fits).toBe(true);
});

it("takes a height lost while someone writes for their keyboard", () => {
  open(1180, 760);
  const field = document.body.appendChild(document.createElement("textarea"));
  field.focus();
  resize(1180, 380);
  expect(now.fits).toBe(true);
  // Turned upright meanwhile: that is a smaller screen.
  resize(760, 380);
  expect(now.fits).toBe(false);
  field.remove();
});

it("is the same rule in the page's first script and in the chats' button", () => {
  const root = join(__dirname, "../..");
  expect(readFileSync(join(root, "app.html"), "utf8")).toContain(`window.innerWidth < ${LEAST_WIDTH} || window.innerHeight < ${LEAST_HEIGHT}`);
  expect(readFileSync(join(root, "t3/wholeApp.ts"), "utf8")).toContain(`(min-width: ${LEAST_WIDTH}px) and (min-height: ${LEAST_HEIGHT}px)`);
});
