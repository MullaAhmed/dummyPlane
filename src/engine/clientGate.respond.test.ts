/**
 * An answer from the Chat view's client against the real gate, at each moment of an approval's life. The engine (t3
 * 0.1.16, `ClaudeAdapterV2.ts`) stores an approval in three writes of their own, in this order: its node, the request,
 * then the turn item with its words, the guard's among them. A page can answer between any two.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GUARD_MARKER } from "@/agents/dialogScreen";

const world = vi.hoisted(() => ({ projection: {} as Record<string, unknown[]>, reads: 0 }));

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("./sessions", () => ({
  connected: async () => ({
    call: async (_tag: string, { threadId }: { threadId: string }) => {
      world.reads += 1;
      return { projection: threadId === "t-ada" ? structuredClone(world.projection) : { runtimeRequests: [], turnItems: [] } };
    },
  }),
}));

const { judge } = await import("./clientGate");

const AT = "2026-12-26T00:39:51.656Z";
const OPEN = GUARD_MARKER.slice(0, -1);
const GUARD_WORDS = "A recursive delete outside the chat's folder";
/** The engine words an approval the same in all of them, but for the reason the CLI itself gives. */
const MODES = ["approval-required", "auto-accept-edits", "auto", "plan"] as const;

/** The engine's writes for one approval of call `call`, as it stores them. */
function writes(id: string, call: string, words: { prompt?: string; reason?: string }) {
  const ref = { driver: "claudeAgent", nativeId: call, strength: "strong" };
  const node = { id: `node:${id}`, kind: "approval_request", status: "waiting", runtimeRequestId: id };
  const request = { id, nodeId: node.id, nativeRequestRef: ref, kind: "command", status: "pending", responseCapability: { type: "live", providerSessionId: "s", supportsFeedback: true }, createdAt: AT, resolvedAt: null };
  const item = { id: `turn-item:${id}`, nodeId: node.id, nativeItemRef: ref, status: "waiting", type: "approval_request", requestId: id, requestKind: "command", startedAt: AT, ...words };
  return [
    { nodes: [node], runtimeRequests: [], turnItems: [] },
    { nodes: [node], runtimeRequests: [request], turnItems: [] },
    { nodes: [node], runtimeRequests: [request], turnItems: [item] },
  ];
}

const answer = async (requestId: string, decision: string | undefined, threadId = "t-ada") => {
  const payload = { type: "runtime-request.respond", commandId: "c", threadId, requestId, ...(decision ? { decision } : { answers: { a: "Yes" } }) };
  return (await judge({ id: 1, tag: "orchestration.dispatchCommand", command: "runtime-request.respond", threadId, about: "aside", payload })).kind;
};

const YES = ["accept", "acceptForSession", undefined] as const;

beforeEach(() => {
  world.reads = 0;
});

describe.each(MODES)("an answer from the client, in a chat in mode %s", (mode) => {
  const own = mode === "auto" ? { reason: "Blocked by the classifier" } : {};
  const guard = writes("g", "toolu_g", { prompt: "rm -rf ../other", reason: `${OPEN}:toolu_g] ${GUARD_WORDS}` });
  // A tool that is no command: the guard's words stand in place of the prompt.
  const tool = writes("w", "toolu_w", { prompt: `${OPEN}:toolu_w] ${GUARD_WORDS}\n\nWrite: x` });
  const ordinary = writes("o", "toolu_o", { prompt: "npm test", ...own });

  it("never says yes to the guard's question, whichever of the engine's writes are in", async () => {
    for (const [id, all] of [["g", guard], ["w", tool]] as const) {
      for (const [step, projection] of all.entries()) {
        world.projection = projection;
        for (const decision of YES) expect(await answer(id, decision), `${id}, write ${step + 1}, ${decision}`).toBe("refuse");
      }
    }
  });

  it("says yes to an ordinary one once its words are here, and not before", async () => {
    for (const decision of YES) {
      world.projection = ordinary[1];
      expect(await answer("o", decision)).toBe("refuse");
      world.projection = ordinary[2];
      expect(await answer("o", decision)).toBe("pass");
    }
  });

  it("says no at any moment, without a word to the engine first", async () => {
    for (const [id, all] of [["g", guard], ["o", ordinary]] as const) {
      for (const projection of all) {
        world.projection = projection;
        for (const decision of ["decline", "cancel"]) expect(await answer(id, decision)).toBe("pass");
      }
    }
    expect(world.reads).toBe(0);
  });
});

describe("other ways to a yes", () => {
  const [, early, whole] = writes("g", "toolu_g", { prompt: "rm -rf ../other", reason: `${OPEN}:toolu_g] ${GUARD_WORDS}` });
  const [, , ordinary] = writes("o", "toolu_o", { prompt: "npm test" });
  const both = (a: typeof early, b: typeof early) => ({ nodes: [], runtimeRequests: [...a.runtimeRequests, ...b.runtimeRequests], turnItems: [...a.turnItems, ...b.turnItems] });

  it("is not another request's words, nor an answer on another thread", async () => {
    world.projection = both(early, ordinary);
    expect(await answer("g", "accept")).toBe("refuse");
    expect(await answer("o", "accept")).toBe("pass");
    world.projection = both(whole, ordinary);
    expect(await answer("g", "accept", "t-other")).toBe("refuse");
    expect(await answer("o", "accept", "t-other")).toBe("refuse");
  });

  it("is not a request answered already", async () => {
    const [request] = ordinary.runtimeRequests;
    world.projection = { ...ordinary, runtimeRequests: [{ ...request, status: "resolved" }] } as never;
    expect(await answer("o", "accept")).toBe("refuse");
  });
});
