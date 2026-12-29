import { describe, expect, it } from "vitest";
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

describe("a title that is still the raw first message, saved before chats got short names", () => {
  it("is said as the short name it would get now, with no mark of a picture", () => {
    expect(doingOf(payload({ name: "Batman", title: "[Image 1] these needs to be glass like the wheel" }))).toBe("These needs to be glass like the wheel");
    expect(doingOf(payload({ name: "Batman", title: "so [Image 1] [Image 2] the list is too long" }))).toBe("The list is too long");
  });

  it("says nothing where only pictures, or the name again, are left", () => {
    expect(doingOf(payload({ name: "Batman", title: "[Image 1]" }))).toBeUndefined();
    expect(doingOf(payload({ name: "Fix the login", title: "[Image 1] fix the login" }))).toBeUndefined();
  });

  it("leaves every other title as it was written", () => {
    expect(doingOf(payload({ name: "Batman", title: "so be it: the long name a parent gave this agent, kept to its last word" }))).toBe("so be it: the long name a parent gave this agent, kept to its last word");
  });
});
