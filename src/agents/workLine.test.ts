import { beforeEach, describe, expect, it } from "vitest";
import { personSaid } from "@/engine/personSaid";
import { readTerminalPayload, type TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { installChatTitles, titleFromNote, workLine } from "./workLine";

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

describe("a chat's short name", () => {
  const ASKED = "1. [Image 1] these needs to be glass morphic\n2. [Image 2] effort needs to be a solid value and a slider";
  const reset = (over: Partial<TerminalPayload> = {}) => nodesStore.setState({ nodes: { a1: { kind: "terminal", workspaceId: "w1", payload: chat(over) } as never } });
  beforeEach(() => {
    reset();
    return installChatTitles();
  });
  it("is made from the message without its pictures, numbering and lead-ins", () => {
    personSaid("a1", ASKED);
    expect(titleOf()).toBe("These needs to be glass morphic");
  });
  it("is cut at a word to fit a header", () => {
    personSaid("a1", "hey, can you please make the settings page remember the width of every column after a restart");
    expect(titleOf()).toBe("Make the settings page remember the width of…");
  });
  it("waits for words: a picture alone names nothing", () => {
    personSaid("a1", "[Image 1]");
    personSaid("a1", "1. [Image 1]\n2. [Image 2] fix this");
    expect(titleOf()).toBe("Claude · example-project");
  });
  it("gives way to the first line of the first quick note, once", () => {
    personSaid("a1", ASKED);
    titleFromNote("a1", "Glass morphic effort slider\nRead the card");
    expect(titleOf()).toBe("Glass morphic effort slider");
    titleFromNote("a1", "Run the tests");
    personSaid("a1", "Now write the tests for it");
    expect(titleOf()).toBe("Glass morphic effort slider");
  });
  it("takes the note's line when no message named it", () => {
    titleFromNote("a1", "- fix login redirect.");
    expect(titleOf()).toBe("Fix login redirect");
  });
  it("never replaces a title someone gave", () => {
    reset({ title: "Review the sign-in" });
    titleFromNote("a1", "Fix login redirect");
    expect(titleOf()).toBe("Review the sign-in");
    reset();
    personSaid("a1", ASKED);
    nodesStore.getState().update("a1", { title: "My chat" });
    titleFromNote("a1", "Fix login redirect");
    expect(titleOf()).toBe("My chat");
  });
  it("is known as automatic after a restart", () => {
    personSaid("a1", ASKED);
    const saved = readTerminalPayload(JSON.parse(JSON.stringify(terminalOf(nodesStore.getState().nodes.a1))));
    expect(saved?.autoTitle).toBe(saved?.title);
  });
});
