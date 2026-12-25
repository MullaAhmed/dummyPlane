// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ViewSwitch } from "./ViewSwitch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("answers the pointer's hover and press the fill on the view it is not in, the press as every button", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<ViewSwitch />));
  const sides = [...host.querySelectorAll("button")];
  expect(sides).toHaveLength(2);
  for (const side of sides) {
    // The fill is written for the unpressed one alone: the pressed keeps its own.
    expect([...side.classList]).toEqual(expect.arrayContaining(["aria-[pressed=false]:hover:bg-dp-hover", "active:scale-[0.97]", "aria-pressed:bg-dp-pill-on"]));
  }
  await act(async () => root.unmount());
  host.remove();
});
