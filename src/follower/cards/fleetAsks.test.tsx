// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NEW_MISSION, type Mission } from "@/mission/mission";
import { actWith, type Actor } from "../acts";
import { planMark } from "../actWire";
import { FleetAsks, PlanFacts } from "./FleetAsks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ask = vi.fn(async () => ({ state: "done" as const }));
let root: Root;
let box: HTMLElement;
beforeEach(() => {
  ask.mockClear();
  actWith({ do: ask, forget: () => undefined, start: () => () => undefined } as unknown as Actor);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  actWith(null);
});
const show = (mission: Mission) =>
  act(async () =>
    root.render(
      <>
        <PlanFacts mission={mission} />
        <FleetAsks nodeId="chef" mission={mission} />
      </>,
    ),
  );
const press = (label: string) => act(async () => [...box.querySelectorAll("button")].find((one) => one.textContent === label)!.click());

it("shows the whole plan, and says yes to that one", async () => {
  const mission: Mission = { ...NEW_MISSION, state: "plan", plan: [{ title: "Sign-in", brief: "Fix the form", agent: "nouveau", budgetMin: 1 }], queue: [{ title: "Docs", brief: "Say so", budgetMin: 1, waitsFor: ["Sign-in"] }] };
  await show(mission);
  for (const words of ["Sign-in", "Fix the form", "New agent", "Docs", "after Sign-in"]) expect(box.textContent).toContain(words);
  await press("Start the mission");
  expect(ask).toHaveBeenCalledExactlyOnceWith("goAhead", { nodeId: "chef", plan: planMark(mission) });
});

it("asks before it lands with what the branch would get, and sends the answer to that question alone", async () => {
  await show({ ...NEW_MISSION, state: "terminee", landing: { target: "main", branch: "dummyplane/auth", tip: "a", commits: ["a1b2c3d API"], count: 3, fastForward: false, at: 7 } });
  for (const words of ["Land the mission on main?", "3 commits", "Nothing is pushed", "a1b2c3d API", "+2 more", "main moved"]) expect(box.textContent).toContain(words);
  expect(ask).not.toHaveBeenCalled();
  await press("Land");
  expect(ask).toHaveBeenCalledExactlyOnceWith("land", { nodeId: "chef", at: 7, yes: true });
});

it("has nothing to press while a mission runs, a change to its plan being for the PC", async () => {
  await show({ ...NEW_MISSION, state: "en_cours", amendment: { task: "More", tasks: [], drop: [] } as unknown as Mission["amendment"] });
  expect(box.querySelectorAll("button")).toHaveLength(0);
  expect(box.textContent).toContain("answered on the PC");
});
