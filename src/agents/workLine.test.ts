import { beforeEach, describe, expect, it } from "vitest";
import { personSaid } from "@/engine/personSaid";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { installChatTitles, workLine } from "./workLine";

const chat = (over: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "Claude · example-project", name: "Batman", agent: "claude", cwd: "D:/x/example-project", shell: "default", command: "", ...over }) as TerminalPayload;
const titleOf = () => terminalOf(nodesStore.getState().nodes.a1)?.title;

describe("what an agent works on", () => {
  it("is its task or its title, never the title the app gave nor its name", () => {
    expect(workLine(chat())).toBe("");
    expect(workLine(chat({ title: "Batman" }))).toBe("");
    expect(workLine(chat({ title: "Fix the sign-in loop" }))).toBe("Fix the sign-in loop");
    expect(workLine(chat({ spawnedBy: "a0", task: "Write four tests for the loop." }))).toMatch(/^Write four tests/);
  });
});

describe("a chat's title", () => {
  beforeEach(() => {
    nodesStore.setState({ nodes: { a1: { kind: "terminal", workspaceId: "w1", payload: chat() } as never } });
    return installChatTitles();
  });
  it("comes from the first message that names a task, and stays", () => {
    personSaid("a1", "/compact keep the plan please");
    personSaid("a1", "yes");
    expect(titleOf()).toBe("Claude · example-project");
    personSaid("a1", "Fix the sign-in loop");
    expect(titleOf()).toBe("Fix the sign-in loop");
    personSaid("a1", "Now write the tests for it");
    expect(titleOf()).toBe("Fix the sign-in loop");
  });
});
