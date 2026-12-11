import { describe, expect, it } from "vitest";
import { cloneTerminalPayload } from "@/agents/clone";
import { readTerminalPayload } from "@/nodes/types";

const stored = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" };

describe("autonomy in a terminal's saved payload", () => {
  it("keeps the switch and the Decider's mark through a reload, only when true", () => {
    expect(readTerminalPayload({ ...stored, autonomous: true })?.autonomous).toBe(true);
    expect(readTerminalPayload({ ...stored, decider: true })?.decider).toBe(true);
    for (const value of [false, "true", 1, null]) {
      const read = readTerminalPayload({ ...stored, autonomous: value, decider: value })!;
      expect("autonomous" in read, String(value)).toBe(false);
      expect("decider" in read, String(value)).toBe(false);
    }
  });

  it("leaves both out of a duplicate: the switch is the user's for one agent, and there is one Decider", () => {
    const copy = cloneTerminalPayload({ ...readTerminalPayload(stored)!, autonomous: true, decider: true }, "Robin");
    expect(copy.autonomous).toBeUndefined();
    expect(copy.decider).toBeUndefined();
  });
});
