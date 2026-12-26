import { expect, it } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { doingOf } from "./doing";

const payload = (more: Partial<TerminalPayload>): TerminalPayload => ({ title: "Quill", name: "Quill", agent: "claude", cwd: "D:/Projects/example-project", shell: "default", command: "", ...more });

it("says what an agent is on: its step under way, else its task, and nothing for a card that only bears its name", () => {
  const steps = [
    { title: "Find the loop", state: "fait" as const },
    { title: "Fix the guard", state: "en_cours" as const },
  ];
  expect(doingOf(payload({ title: "Sign-in loop", steps }))).toBe("Fix the guard");
  expect(doingOf(payload({ title: "Sign-in loop", steps: [steps[0]!] }))).toBe("Sign-in loop");
  expect(doingOf(payload({ title: "Sign-in loop" }))).toBe("Sign-in loop");
  expect(doingOf(payload({}))).toBeUndefined();
});
