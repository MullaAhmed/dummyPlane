// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { takeToasts } from "./toasts";

it("holds how high the app's notices reach, and nothing without them or for a message it cannot read", () => {
  const root = document.documentElement;
  takeToasts(root, 91.6);
  expect(root.style.getPropertyValue("--dp-toasts")).toBe("92px");
  for (const odd of ["12px", NaN, -4, undefined]) takeToasts(root, odd);
  expect(root.style.getPropertyValue("--dp-toasts")).toBe("92px");
  takeToasts(root, 0);
  expect(root.style.getPropertyValue("--dp-toasts")).toBe("");
});
