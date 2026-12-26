// @vitest-environment happy-dom
/** Stop, pause and resume from a browser, on agents of a project the window does not show. */
// First: its stand-ins must be there before what they stand in for is read.
import { refused, startWorld, TABLET, type World } from "./world.test.helper";
import { afterEach, beforeEach, expect, it } from "vitest";
import { pausedStore } from "@/agents/broadcast";
import { chatStore } from "@/engine/chatStore";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { actMessages as t } from "./messages";

let world: World;
beforeEach(async () => {
  world = await startWorld();
});
afterEach(() => world.end());

const RUN = { runs: [{ id: "run-1", ordinal: 1, status: "running", startedAt: "2026-06-20T00:00:00.000Z" }] };
/** The chat as its hooks and its roster say it, which the engine's stand-in does not. */
const at = (activity: "working" | "idle") => {
  terminalStatusStore.setState({ statuses: { bea: { state: "running" } } });
  agentActivityStore.setState({ activities: { bea: { activity, since: 1 } } });
};

it("stops a chat's work as its own Stop does, once, and says who did", async () => {
  world.projection = RUN;
  expect(await world.ask("stop", { nodeId: "bea" })).toMatchObject({ state: "done" });
  expect(world.sent).toEqual([expect.objectContaining({ type: "run.interrupt", runId: "run-1", holdQueue: true })]);
  expect(world.told).toEqual(["Chrome on Windows: Bea, stopped it"]);
});

it("has nothing to stop in a chat at rest, nor in a terminal that does not run", async () => {
  expect(await world.ask("stop", { nodeId: "bea" })).toEqual(refused(t.notWorking));
  expect(await world.ask("stop", { nodeId: "cli" })).toEqual(refused(t.notRunning));
  expect(world.sent).toEqual([]);
  expect(world.commands).not.toContain("pty_kill");
});

it("ends a terminal's process, and never types in it", async () => {
  terminalStatusStore.setState({ statuses: { cli: { state: "running" } } });
  agentActivityStore.setState({ activities: { cli: { activity: "working", since: 1 } } });
  expect(await world.ask("pause", { nodeId: "cli" })).toEqual(refused(t.terminalLater));
  expect(await world.ask("resume", { nodeId: "cli" })).toEqual(refused(t.terminalLater));
  expect(await world.ask("stop", { nodeId: "cli" })).toMatchObject({ state: "done" });
  expect(world.commands.filter((command) => command.startsWith("pty_"))).toEqual(["pty_kill"]);
});

it("pauses a chat and goes on with it, from another browser too, and once", async () => {
  world.projection = RUN;
  at("working");
  expect(await world.ask("pause", { nodeId: "bea" })).toMatchObject({ state: "done" });
  expect(pausedStore.getState().pausedAt.bea).toBeDefined();
  // The engine settled the run.
  chatStore.getState().update("bea", (chat) => ({ ...chat, runs: {}, stopping: [] }));
  at("idle");
  world.sent.length = 0;
  const both = await Promise.all([world.ask("resume", { nodeId: "bea" }), world.ask("resume", { nodeId: "bea" }, TABLET)]);
  expect(both.map((one) => one.state)).toEqual(["done", "refused"]);
  expect(world.sent.filter((one) => one.type === "message.dispatch")).toHaveLength(1);
});
