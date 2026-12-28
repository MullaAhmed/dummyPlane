// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NEW_MISSION, type Mission } from "@/mission/mission";
import { setAnswerHold } from "@/lib/answerHold";
import { actWith, type Actor } from "../acts";
import { planMark } from "../actWire";
import { FleetAsks, PlanFacts } from "./FleetAsks";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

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

const NIGHT: Mission = {
  ...NEW_MISSION,
  state: "plan",
  overnight: true,
  permission: "work",
  maxAgents: 6,
  budgetMin: 480,
  router: false,
  tickets: { kind: "github", label: "ready" },
  plan: [{ title: "Sign-in", brief: "Fix the form", agent: "nouveau", budgetMin: 25, level: "eleve" }],
};

it("shows how it will run as the PC does: a night's length, tickets and rights, the router, each task's level and time", async () => {
  await show(NIGHT);
  for (const words of ["8 h", "6 at once", "label ready", "Edit and run", "Every command runs unasked", "Model routerOff", "high · 25 min"]) expect(box.textContent).toContain(words);
  await show({ ...NEW_MISSION, state: "plan", maxAgents: 3, plan: NIGHT.plan });
  for (const words of ["up to 3 agents at once", "As in Settings on the PC"]) expect(box.textContent).toContain(words);
});

it("says yes to all of it: anything of the mission that changed since is another plan", () => {
  const mark = planMark(NIGHT);
  const changes: Partial<Mission>[] = [{ budgetMin: 60 }, { router: true }, { router: undefined }, { tickets: { kind: "backlog" } }, { permission: "ask" }, { maxAgents: 7 }, { autoLaunch: true }, { boardChoice: "new" }, { task: "More" }, { folders: { reports: "r" } as never }];
  for (const change of changes) expect(planMark({ ...NIGHT, ...change }), JSON.stringify(change)).not.toBe(mark);
  expect(planMark({ ...NIGHT, state: "lancement", error: "no room" })).toBe(mark);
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
