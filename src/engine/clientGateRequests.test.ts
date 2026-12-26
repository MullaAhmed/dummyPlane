import { describe, expect, it } from "vitest";
import { GUARD_MARKER } from "@/agents/dialogScreen";
import { respondable } from "./clientGateRequests";

const OPEN = GUARD_MARKER.slice(0, -1);
/** A thread's pending approval of call `call`, its words as the engine keeps them on its turn item. */
const thread = (requestId: string, call: string, prompt: string, reason?: string) => ({
  threadId: "t",
  runtimeRequests: [{ id: requestId, kind: "command_execution", status: "pending", responseCapability: { type: "live" }, nativeRequestRef: { nativeId: call } }],
  turnItems: [{ type: "approval_request", requestId, prompt, ...(reason ? { reason } : {}) }],
});

describe("what the client may answer (N6)", () => {
  it("answers an ordinary approval of the engine's", () => {
    expect(respondable(thread("r1", "toolu_1", "npm test"), "r1")).toBe("ok");
  });

  it("never answers the delete guard's question: dummyPlane's own window does", () => {
    const guard = thread("r2", "toolu_2", "rm -rf ../other", `${OPEN}:toolu_2] A recursive delete outside the chat's folder`);
    expect(respondable(guard, "r2")).toBe("guarded");
    // Marked anywhere in its words: still the person's in dummyPlane.
    expect(respondable(thread("r3", "toolu_3", `${OPEN}:other] rm -rf x`), "r3")).toBe("guarded");
  });

  it("never says yes to a request whose words come later: they may be the guard's", () => {
    const { turnItems, ...early } = thread("r4", "toolu_4", "rm -rf ../other", `${OPEN}:toolu_4] A recursive delete`);
    expect(respondable({ ...early, turnItems: [] }, "r4")).toBe("wordless");
    expect(respondable({ ...early, turnItems }, "r4")).toBe("guarded");
  });

  it("never answers a request it cannot find among those that wait", () => {
    expect(respondable(thread("r1", "toolu_1", "npm test"), "r9")).toBe("unknown");
    expect(respondable({ threadId: "t", runtimeRequests: [], turnItems: [] }, "r1")).toBe("unknown");
  });

  it("answers a question the agent asks", () => {
    const asked = {
      threadId: "t",
      runtimeRequests: [{ id: "q1", kind: "user_input", status: "pending", responseCapability: { type: "live" } }],
      turnItems: [{ type: "user_input_request", requestId: "q1", questions: [{ id: "a", header: "H", question: "Which?", options: [{ label: "One" }] }] }],
    };
    expect(respondable(asked, "q1")).toBe("ok");
  });
});
