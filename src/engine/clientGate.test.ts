import { describe, expect, it } from "vitest";
import { capped, modeAsked } from "./clientGateModes";

describe("the Chat view's gate", () => {
  it("never lets a mode past the chat's ceiling, full access included", () => {
    expect(capped({ type: "thread.runtime-mode.set", runtimeMode: "full-access" }, "auto").runtimeMode).toBe("auto");
    expect(capped({ type: "thread.runtime-mode.set", runtimeMode: "auto" }, "asks").runtimeMode).toBe("approval-required");
    expect(capped({ type: "thread.runtime-mode.set", runtimeMode: "auto-accept-edits" }, "edits").runtimeMode).toBe("auto-accept-edits");
  });

  it("caps a launch's mode and keeps plan", () => {
    const launch = capped({ threadId: "t", runtimeMode: "full-access", interactionMode: "default" }, "edits");
    expect(launch).toMatchObject({ runtimeMode: "auto-accept-edits", interactionMode: "default" });
    expect(modeAsked({ runtimeMode: "auto", interactionMode: "plan" })).toBe("plan");
    expect(capped({ threadId: "t", runtimeMode: "auto", interactionMode: "plan" }, "auto")).toMatchObject({ runtimeMode: "approval-required", interactionMode: "plan" });
  });

  it("reads a mode it does not know as asks", () => {
    expect(modeAsked({ runtimeMode: "something-new" })).toBe("asks");
  });
});
