// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { installInStep } from "./inStep";

function start(name: string, animations: { animationName: string; startTime: number }[]) {
  const mark = document.createElement("span");
  document.body.append(mark);
  mark.getAnimations = () => animations as unknown as Animation[];
  mark.dispatchEvent(Object.assign(new Event("animationstart", { bubbles: true }), { animationName: name }));
}

it("starts every spinner and waiting dot at the same time, and no other animation", () => {
  const off = installInStep();
  const [turn, pulse, enter] = ["dp-turn", "dp-pulse", "dp-enter"].map((animationName) => ({ animationName, startTime: 1234 }));
  start("dp-turn", [turn, enter]);
  start("dp-pulse", [pulse]);
  start("dp-enter", [enter]);
  expect([turn.startTime, pulse.startTime, enter.startTime]).toEqual([0, 0, 1234]);
  off();
  const late = { animationName: "dp-turn", startTime: 9 };
  start("dp-turn", [late]);
  expect(late.startTime).toBe(9);
});
