import { describe, expect, it } from "vitest";
import { launchPermission, TERMINAL_PERMISSION } from "./terminalView";
import type { TerminalPayload } from "./types";

const terminal: TerminalPayload = { title: "t", name: "Batman", agent: "claude", cwd: "C:/api", shell: "default", command: "" };

describe("a chat's mode in terminal view", () => {
  it("is never full access for the app: its sub-agents and dialogs are held to ask or edits", () => {
    expect(Object.values(TERMINAL_PERMISSION)).not.toContain("work");
    expect(TERMINAL_PERMISSION).toEqual({ asks: "ask", edits: "edits", auto: "edits", plan: "ask" });
  });

  it("starts its Claude in the chat's own mode, asks when it had none", () => {
    for (const [mode, flag] of [["asks", "ask"], ["edits", "edits"], ["auto", "auto"], ["plan", "plan"]] as const) {
      expect(launchPermission({ ...terminal, chatAside: { threadId: "t", model: "m", mode } }, "work")).toBe(flag);
    }
    expect(launchPermission({ ...terminal, chatAside: { threadId: "t", model: "m" } }, undefined)).toBe("ask");
  });

  it("leaves any other terminal's permission as it was read", () => {
    expect(launchPermission(terminal, "work")).toBe("work");
    expect(launchPermission(terminal, undefined)).toBeUndefined();
  });
});
