// @vitest-environment happy-dom
/** Messages and answers from a browser, to a chat of a project the window does not show, through the engine's own calls. */
// First: its stand-ins must be there before what they stand in for is read.
import { refused, startWorld, TABLET, type World } from "./world.test.helper";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUARD_MARKER } from "@/agents/dialogScreen";
import { closeChat } from "@/engine/chatSession";
import { workspacesStore } from "@/store/workspaces";
import { actMessages as t } from "./messages";

const OPEN = GUARD_MARKER.slice(0, -1);
let world: World;
beforeEach(async () => {
  world = await startWorld();
});
afterEach(() => world.end());
const commands = (type: string) => world.sent.filter((one) => one.type === type);

/** Each case has requests of its own, as the engine has. */
const pending = (id: string, kind: string) => ({ id, kind, status: "pending", responseCapability: { type: "live" }, nativeRequestRef: { nativeId: `call-${id}` } });
const GUARDED = { runtimeRequests: [pending("g", "command")], turnItems: [{ id: "ig", type: "approval_request", requestId: "g", prompt: "rm -rf ../other", reason: `${OPEN}:call-g] A delete outside the folder` }] };
const ORDINARY = { runtimeRequests: [pending("r", "command")], turnItems: [{ id: "ir", type: "approval_request", requestId: "r", prompt: "npm test" }] };
const QUESTION = {
  runtimeRequests: [pending("q", "user_input")],
  turnItems: [{ id: "iq", type: "user_input_request", requestId: "q", questions: [{ id: "which", header: "", question: "Which?", options: [{ label: "One" }, { label: "Two" }], allowCustomAnswer: false }] }],
};

describe("a message from a browser", () => {
  it("reaches the chat as the person's, under the act's id, and the window says who sent it and stays where it is", async () => {
    expect(await world.ask("message", { nodeId: "bea", text: "Go on" })).toMatchObject({ state: "done" });
    expect(commands("message.dispatch")).toEqual([expect.objectContaining({ threadId: "t1", text: "Go on", createdBy: "user", messageId: world.said[0].acted, commandId: world.said[0].acted })]);
    expect(world.told).toEqual(["Chrome on Windows: Bea, wrote to it"]);
    expect(workspacesStore.getState()).toMatchObject({ projectId: "a", activeId: "a1" });
  });

  it("goes to no terminal, whose Enter could answer the delete guard, and to nothing that is no agent", async () => {
    expect(await world.ask("message", { nodeId: "cli", text: "y" })).toEqual(refused(t.terminalLater));
    expect(await world.ask("message", { nodeId: "board", text: "y" })).toEqual(refused(t.gone));
    expect(await world.ask("message", { nodeId: "nobody", text: "y" })).toEqual(refused(t.gone));
    expect(await world.ask("message", { nodeId: "bea", text: "  " })).toEqual(refused(t.empty));
    expect(world.sent).toEqual([]);
  });

  it("takes the place of an ordinary approval, and never of the guard's", async () => {
    world.projection = ORDINARY;
    expect(await world.ask("message", { nodeId: "bea", text: "Not that" })).toMatchObject({ state: "done" });
    expect(world.sent.map((one) => [one.type, one.decision])).toEqual([["runtime-request.respond", "decline"], ["message.dispatch", undefined]]);
    closeChat("bea");
    world.sent.length = 0;
    world.projection = GUARDED;
    expect(await world.ask("message", { nodeId: "bea", text: "Not that" })).toEqual(refused(t.guarded));
    expect(commands("runtime-request.respond").concat(commands("message.dispatch"))).toEqual([]);
  });
});

describe("an answer from a browser", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true }));
  afterEach(() => vi.advanceTimersByTime(10_000));

  const allow = { nodeId: "bea", threadId: "t1", requestId: "r", decision: "accept" } as const;

  it("reaches the agent that asked", async () => {
    world.projection = ORDINARY;
    expect(await world.ask("approve", allow)).toMatchObject({ state: "done" });
    expect(world.sent).toEqual([expect.objectContaining({ type: "runtime-request.respond", threadId: "t1", requestId: "r", decision: "accept" })]);
    expect(world.told).toEqual(["Chrome on Windows: Bea, allowed what it asked"]);
  });

  it("is no yes while the words of what is asked are not here: they may be the guard's", async () => {
    world.projection = { ...GUARDED, turnItems: [] };
    for (const decision of ["accept", "acceptForSession"] as const) expect(await world.ask("approve", { ...allow, requestId: "g", decision })).toEqual(refused(t.wordless));
    expect(world.sent).toEqual([]);
    expect(await world.ask("approve", { ...allow, requestId: "g", decision: "decline" })).toMatchObject({ state: "done" });
  });

  it("is never a yes to the delete guard; a No goes, as nothing runs by it", async () => {
    world.projection = GUARDED;
    for (const decision of ["accept", "acceptForSession"] as const) expect(await world.ask("approve", { ...allow, requestId: "g", decision })).toEqual(refused(t.guarded));
    expect(world.sent).toEqual([]);
    expect(await world.ask("approve", { ...allow, requestId: "g", decision: "decline" })).toMatchObject({ state: "done" });
    expect(world.sent.map((one) => one.decision)).toEqual(["decline"]);
  });

  it("counts from the first of two browsers that press at once", async () => {
    world.projection = ORDINARY;
    const both = await Promise.all([world.ask("approve", allow), world.ask("approve", { ...allow, decision: "decline" }, TABLET)]);
    expect(both.map((one) => one.state)).toEqual(["done", "refused"]);
    expect(world.sent).toHaveLength(1);
  });

  it("is refused for what does not wait, and for another thread's", async () => {
    world.projection = ORDINARY;
    expect(await world.ask("approve", { ...allow, requestId: "gone" })).toEqual(refused(t.answered));
    expect(await world.ask("approve", { ...allow, threadId: "t9" })).toEqual(refused(t.answered));
    expect(world.sent).toEqual([]);
  });

  it("to a question is one of its choices where it takes no other, or none at all", async () => {
    world.projection = QUESTION;
    const answer = { nodeId: "bea", threadId: "t1", requestId: "q" };
    expect(await world.ask("reply", { ...answer, answers: { which: "Three" } })).toEqual(refused(t.notItsAnswer));
    expect(await world.ask("reply", { ...answer, answers: { other: "One" } })).toEqual(refused(t.notItsAnswer));
    expect(await world.ask("reply", { ...answer, answers: { which: "Two" } })).toMatchObject({ state: "done" });
    expect(await world.ask("reply", { ...answer, answers: null })).toEqual(refused(t.answered));
    // Still there long after: the engine had it lapse, or asks again.
    vi.advanceTimersByTime(10_000);
    expect(await world.ask("reply", { ...answer, answers: null })).toMatchObject({ state: "done" });
    // Skipped as on the PC: the engine takes no dismissal of a question its agent waits on.
    expect(world.sent.map(({ type, decision, answers: given }) => [type, decision, given])).toEqual([["runtime-request.respond", undefined, { which: "Two" }], ["runtime-request.respond", "cancel", {}]]);
  });
});
