// @vitest-environment happy-dom
/** An agent started from a browser on a canvas the window does not show: how it runs is the window's word alone. */
// First: its stand-ins must be there before what they stand in for is read.
import { refused, startWorld, TABLET, type World } from "./world.test.helper";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { agentsStore } from "@/agents/agentsStore";
import { defaultAgentStore } from "@/agents/defaultAgent";
import { answerStartsWith, startShownStore, type StartAnswer } from "@/agents/startQuestion";
import { cachedElements, loadScene } from "@/canvas/sceneCache";
import type { Cli } from "@/follower/actWire";
import { nodesStore, terminalOf } from "@/store/nodes";
import { screenTabId } from "@/store/screen";
import { projectsStore } from "@/store/projects";
import { actMessages as t } from "./messages";

let world: World;
beforeEach(async () => {
  agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "codex", available: true }, { id: "shell", available: true }, { id: "gemini", available: false }] as never, shells: ["default"], loaded: true });
  world = await startWorld();
});
afterEach(() => {
  answerStartsWith(null);
  startShownStore.setState({ shown: null });
  world.end();
});

const standing = () => cachedElements("b1")!.filter((e) => !e.isDeleted).map((e) => e.id);
const madeBy = (acted: object) => (acted as { made?: string }).made!;

it("starts as the PC starts one, in its canvas's folder, and says its node", async () => {
  const acted = await world.ask("launch", { canvasId: "b1", agent: "claude" });
  expect(acted).toMatchObject({ state: "done", made: expect.any(String) });
  const made = terminalOf(nodesStore.getState().nodes[madeBy(acted)])!;
  expect(made).toMatchObject({ agent: "claude", cwd: "C:/b", command: "", engine: { mode: "auto" } });
  expect(standing()).toContain(madeBy(acted));
  // The PC's own screen stays where it is.
  expect(screenTabId()).toBe("a1");
  expect(world.told).toEqual([`Chrome on Windows: ${made.name}, started it`]);
  const { undoChange } = await import("@/agents/agentChanges");
  await undoChange(world.keys[0]);
  expect(standing()).not.toContain(madeBy(acted));
});

it("waits for the PC where what others wrote in the project's setup must be looked at, and starts nothing before", async () => {
  let answer: (given: StartAnswer) => void = () => undefined;
  answerStartsWith((place) => {
    startShownStore.setState({ shown: place });
    return new Promise((resolve) => (answer = resolve));
  });
  const asked = world.ask("launch", { canvasId: "b1", agent: "claude" });
  await vi.waitFor(() => expect(world.said.at(-1)).toMatchObject({ state: "waiting" }));
  expect(startShownStore.getState().shown).toMatchObject({ projectId: "b", browser: "Chrome on Windows" });
  expect(standing()).toHaveLength(3);
  startShownStore.setState({ shown: null });
  answer("cancelled");
  expect(await asked).toEqual(refused(t.givenUp));
  expect(standing()).toHaveLength(3);
});

it("goes on when its tab was closed while it waited, and not when its browser was removed: the PC says so", async () => {
  let answer: (given: StartAnswer) => void = () => undefined;
  answerStartsWith((place) => {
    startShownStore.setState({ shown: place });
    return new Promise((resolve) => (answer = resolve));
  });
  const leave = async (meanwhile: () => void) => {
    const asked = world.ask("launch", { canvasId: "b1", agent: "claude" });
    await vi.waitFor(() => expect(startShownStore.getState().shown).not.toBeNull());
    // All the window hears, of a tab closed as of a browser removed.
    world.left();
    meanwhile();
    startShownStore.setState({ shown: null });
    answer("start");
    await asked;
  };
  await leave(() => undefined);
  expect(standing()).toHaveLength(4);
  await leave(() => (world.paired = [TABLET.id]));
  expect(standing()).toHaveLength(4);
  expect(world.told).toEqual([expect.stringContaining("started it"), `Chrome on Windows: ${t.asked.launch}, ${t.told.dropped}`]);
});

it("leaves the agent this PC last used as it is", async () => {
  const last = { last: "claude" as const };
  defaultAgentStore.setState(last);
  expect(await world.ask("launch", { canvasId: "b1", agent: "codex" })).toMatchObject({ state: "done" });
  expect(defaultAgentStore.getState()).toMatchObject(last);
});

it("is refused for what is no agent, is not installed, or stands nowhere", async () => {
  for (const agent of ["shell", "custom", "ollama"]) expect((await world.ask("launch", { canvasId: "b1", agent: agent as Cli })).state, agent).toBe("refused");
  expect(await world.ask("launch", { canvasId: "b1", agent: "gemini" })).toMatchObject({ state: "refused", why: expect.stringContaining("not installed") });
  expect(await world.ask("launch", { canvasId: "zz", agent: "claude" })).toEqual(refused(t.canvasGone));
  projectsStore.setState(({ projects }) => ({ projects: projects.map((one) => ({ ...one, missing: true })) }));
  expect(await world.ask("launch", { canvasId: "b1", agent: "claude" })).toEqual(refused(t.folderGone));
  await loadScene("b1");
  expect(standing()).toHaveLength(3);
});

it("from two browsers is two agents, each with a name and a place of its own", async () => {
  const both = await Promise.all([world.ask("launch", { canvasId: "b1", agent: "claude" }), world.ask("launch", { canvasId: "b1", agent: "claude" }, TABLET)]);
  const [one, two] = both.map(madeBy);
  expect(one).not.toBe(two);
  const name = (id: string) => terminalOf(nodesStore.getState().nodes[id])!.name;
  expect(name(one)).not.toBe(name(two));
  const at = (id: string) => cachedElements("b1")!.find((e) => e.id === id)!;
  expect([at(one).x, at(one).y]).not.toEqual([at(two).x, at(two).y]);
});
