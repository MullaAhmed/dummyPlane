// @vitest-environment happy-dom
/** Restart and close from a browser, on agents of a project the window does not show. */
// First: its stand-ins must be there before what they stand in for is read.
import { refused, row, startWorld, TABLET, type World } from "./world.test.helper";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerStartsWith, startShownStore, type StartAnswer } from "@/agents/startQuestion";
import { cachedElements } from "@/canvas/sceneCache";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { actMessages as t } from "./messages";

const relaunched = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/nodes/terminal/registry", async (original) => ({
  ...(await original<object>()),
  relaunchTerminal: (...args: unknown[]) => {
    relaunched.push(args);
    return Promise.resolve();
  },
}));

let world: World;
const CHAT = { engine: { threadId: "t1", model: "m", mode: "auto", launched: true } };
beforeEach(async () => {
  relaunched.length = 0;
  world = await startWorld({ rows: [row("bea", "Bea", CHAT), row("kid", "Kid", { sessionId: "k", spawnedBy: "bea" }), row("cli", "Cli", { sessionId: "s" })] });
});
afterEach(() => {
  answerStartsWith(null);
  startShownStore.setState({ shown: null });
  world.end();
});

const standing = () => cachedElements("b1")!.filter((e) => !e.isDeleted).map((e) => e.id);
const works = (id: string) => {
  terminalStatusStore.setState({ statuses: { [id]: { state: "running" } } });
  agentActivityStore.setState({ activities: { [id]: { activity: "working", since: 1 } } });
};

describe("a restart", () => {
  it("of a terminal goes on with its own conversation, and is asked about on the PC first", async () => {
    let answer: (given: StartAnswer) => void = () => undefined;
    answerStartsWith((place) => {
      startShownStore.setState({ shown: place });
      return new Promise((resolve) => (answer = resolve));
    });
    const asked = world.ask("restart", { nodeId: "cli" });
    await vi.waitFor(() => expect(world.said.at(-1)).toMatchObject({ state: "waiting" }));
    expect(relaunched).toEqual([]);
    startShownStore.setState({ shown: null });
    answer("start");
    expect(await asked).toMatchObject({ state: "done" });
    expect(relaunched).toEqual([["cli", expect.objectContaining({ sessionId: "s" }), "resume"]]);
    expect(world.told).toEqual(["Chrome on Windows: Cli, restarted it"]);
  });

  it("given up on the PC starts nothing, and says so", async () => {
    answerStartsWith(() => Promise.resolve("cancelled"));
    expect(await world.ask("restart", { nodeId: "cli" })).toEqual(refused(t.givenUp));
    expect(relaunched).toEqual([]);
  });

  it("of a browser removed while the PC was asked is dropped", async () => {
    answerStartsWith(() => {
      world.paired = [];
      return Promise.resolve("start");
    });
    await world.ask("restart", { nodeId: "cli" });
    expect(relaunched).toEqual([]);
    expect(world.told).toEqual([`Chrome on Windows: ${t.asked.restart}, ${t.told.dropped}`]);
  });

  it("of a chat at work is not done: its work is stopped first", async () => {
    world.projection = { runs: [{ id: "run-1", ordinal: 1, status: "running", startedAt: "2026-06-20T00:00:00.000Z" }] };
    expect(await world.ask("restart", { nodeId: "bea" })).toEqual(refused(t.stopFirst));
    expect(world.sent).toEqual([]);
  });
});

describe("a close", () => {
  it("takes the agent and the sub-agents named off their canvas, and its Undo brings them back", async () => {
    expect(await world.ask("close", { nodeId: "bea", also: ["kid", "cli"], working: false })).toMatchObject({ state: "done" });
    // Cli is none of its sub-agents.
    expect(standing()).toEqual(["cli"]);
    expect(world.told).toEqual(["Chrome on Windows: Bea, closed it and 1 sub-agent"]);
    const { undoChange } = await import("@/agents/agentChanges");
    await undoChange(world.keys[0]);
    expect(standing().sort()).toEqual(["bea", "cli", "kid"]);
  });

  it("leaves the sub-agents not named", async () => {
    await world.ask("close", { nodeId: "bea", also: [], working: false });
    expect(standing()).toEqual(["kid", "cli"]);
  });

  it("said yes to at rest is not done once it works", async () => {
    works("kid");
    expect(await world.ask("close", { nodeId: "bea", also: ["kid"], working: false })).toEqual(refused(t.worksNow));
    expect(standing()).toHaveLength(3);
    expect(await world.ask("close", { nodeId: "bea", also: ["kid"], working: true })).toMatchObject({ state: "done" });
  });

  it("from two browsers is one", async () => {
    const both = await Promise.all([world.ask("close", { nodeId: "cli", also: [], working: true }), world.ask("close", { nodeId: "cli", also: [], working: true }, TABLET)]);
    expect(both.map((one) => one.state)).toEqual(["done", "refused"]);
    expect(await world.ask("message", { nodeId: "cli", text: "x" })).toEqual(refused(t.gone));
  });
});
