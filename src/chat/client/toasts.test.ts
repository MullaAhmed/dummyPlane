// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./bridge", () => ({ tellClient: vi.fn() }));
const { toastsReach } = await import("./toasts");

afterEach(() => document.body.replaceChildren());

/** The app's toasts, each 60 px high, their list 106 px from the window's top or 72 from its foot. */
function toasts(place: "top" | "bottom", count: number) {
  document.body.innerHTML = `<ol data-sonner-toaster data-y-position="${place}" style="${place}: ${place === "top" ? 106 : 72}px">${"<li data-sonner-toast></li>".repeat(count)}</ol>`;
  for (const one of document.querySelectorAll("li")) Object.defineProperty(one, "offsetHeight", { value: 60 });
}

it("says how far down the page the app's toasts reach, for the page's own to keep off them", () => {
  expect(toastsReach(42)).toBe(0);
  toasts("top", 1);
  expect(toastsReach(42)).toBe(124);
  toasts("top", 3);
  expect(toastsReach(42)).toBe(106 + 3 * 60 + 2 * 14 - 42);
  // One on its way out counts no more.
  document.querySelector("li")!.setAttribute("data-removed", "true");
  expect(toastsReach(42)).toBe(106 + 2 * 60 + 14 - 42);
  // At the canvas's foot they are not over the page.
  toasts("bottom", 2);
  expect(toastsReach(42)).toBe(0);
});
