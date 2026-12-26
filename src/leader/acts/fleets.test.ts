// @vitest-environment happy-dom
/** A Fleet's go-ahead and its Land from a browser: a yes counts for what the person read, once, and git checks it again. */
// First: its stand-ins must be there before what they stand in for is read.
import { refused, startWorld, TABLET, type World } from "./world.test.helper";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planMark } from "@/follower/actWire";
import type { Landed } from "@/ipc/mission";
import { NEW_MISSION, readMission, type Mission } from "@/mission/mission";
import { missionOf, setMission } from "@/mission/store";
import { nodesStore } from "@/store/nodes";
import { actMessages as t } from "./messages";

const mocks = vi.hoisted(() => ({ land: vi.fn(), launch: vi.fn() }));
vi.mock("@/ipc/mission", async (original) => ({ ...(await original<object>()), missionLand: mocks.land }));
vi.mock("@/mission/launch", async (original) => ({ ...(await original<object>()), launchMission: mocks.launch }));
vi.mock("@/mission/events", async (original) => ({ ...(await original<object>()), notify: vi.fn() }));

const session = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/b", shell: "default", command: "", role: "orchestrator" };
const TASK = { title: "Sign-in", brief: "Fix it", agent: "nouveau", budgetMin: 10 };
const PLAN: Mission = { ...NEW_MISSION, state: "plan", name: "Auth", task: "Rework it", plan: [TASK] };
/** The plan as a browser has it: as the window reads it, through JSON and Rust, which sorts the keys. */
const sorted = (_: string, value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort()) : value);
const told = JSON.parse(JSON.stringify(readMission(PLAN), sorted)) as Mission;
const landing = { target: "main", branch: "dummyplane/auth", tip: "a1b2c3d4".repeat(5), commits: ["a1b2c3d API"], count: 1, fastForward: true, at: 7 };
const DONE: Mission = { ...NEW_MISSION, state: "terminee", name: "Auth", project: "C:/b", slug: "auth", branch: "dummyplane/auth", worktree: "C:/w/auth", base: "main", landing };

let world: World;
const start = async (mission: Mission) => {
  world = await startWorld({ rows: [{ id: "chef", kind: "orchestrator", payloadJson: JSON.stringify({ name: "Night team", session, mission }) }] });
};
const now = () => missionOf(nodesStore.getState().nodes.chef);
beforeEach(() => {
  mocks.land.mockReset();
  mocks.launch.mockReset();
});
afterEach(() => world.end());

describe("a go-ahead", () => {
  beforeEach(() => start(PLAN));

  it("starts the plan the person read, and is told", async () => {
    mocks.launch.mockImplementation(async (id: string) => setMission(id, { state: "en_cours" }));
    const plan = planMark(told);
    expect(await world.ask("goAhead", { nodeId: "chef", plan })).toMatchObject({ state: "done" });
    expect(mocks.launch).toHaveBeenCalledExactlyOnceWith("chef");
    expect(world.told).toEqual(["Chrome on Windows: Night team, started its mission"]);
    expect(await world.ask("goAhead", { nodeId: "chef", plan }, TABLET)).toEqual(refused(t.noPlan));
  });

  it("to another plan than the one that stands starts nothing", async () => {
    const plan = planMark({ ...told, plan: [{ ...TASK, brief: "Fix it all" }] });
    expect(await world.ask("goAhead", { nodeId: "chef", plan })).toEqual(refused(t.planChanged));
    expect(mocks.launch).not.toHaveBeenCalled();
  });

  it("that did not start says why", async () => {
    mocks.launch.mockImplementation(async (id: string) => setMission(id, { error: "no room on the disk" }));
    expect(await world.ask("goAhead", { nodeId: "chef", plan: planMark(told) })).toEqual(refused(t.notStarted("no room on the disk")));
    expect(world.told).toEqual([]);
  });
});

describe("a Land", () => {
  beforeEach(() => start(DONE));
  const yes = { nodeId: "chef", at: 7, yes: true };

  it("brings the very commit the person was shown, once, whoever says yes with them", async () => {
    mocks.land.mockResolvedValue({ kind: "landed", target: "main", from: "1".repeat(40), to: "2".repeat(40) } satisfies Landed);
    const both = await Promise.all([world.ask("land", yes), world.ask("land", yes, TABLET)]);
    expect(both.map((one) => one.state).sort()).toEqual(["done", "refused"]);
    expect(mocks.land).toHaveBeenCalledExactlyOnceWith("C:/b", "C:/w/auth", "main", landing.tip);
    expect(world.told).toEqual([expect.stringContaining("Night team, landed its mission on main")]);
  });

  it("to an older question does nothing", async () => {
    expect(await world.ask("land", { ...yes, at: 6 })).toEqual(refused(t.landAnswered));
    expect(mocks.land).not.toHaveBeenCalled();
    expect(now()?.landing?.at).toBe(7);
  });

  it("whose turn comes once its browser was removed touches no branch, and is asked again", async () => {
    world.paired = [];
    await world.ask("land", yes);
    expect(mocks.land).not.toHaveBeenCalled();
    expect(now()?.landing?.at).toBe(7);
    expect(world.told).toEqual([`Chrome on Windows: ${t.asked.land}, ${t.told.dropped}`]);
  });

  it("answered Not now touches no branch", async () => {
    expect(await world.ask("land", { ...yes, yes: false })).toMatchObject({ state: "done" });
    expect(mocks.land).not.toHaveBeenCalled();
    expect(now()?.landing).toBeUndefined();
  });

  it("stopped by the person's own changes says what is in the way, and is not told as done", async () => {
    mocks.land.mockResolvedValue({ kind: "dirty", checkout: "C:/b", files: ["a.ts"] } satisfies Landed);
    expect(await world.ask("land", yes)).toEqual(refused(t.landDirty("main", "a.ts")));
    expect(world.told).toEqual([]);
  });
});
