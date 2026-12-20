import { describe, expect, it } from "vitest";
import { notePasted, notePastedBlock, saysManager, typedSaysManager } from "./typedWords";

describe("words that tell an agent it is the manager", () => {
  it.each([
    "you are the manager",
    "You are the Manager.",
    "you're the manager now",
    "youre the manager",
    "You’re the manager, spawn a sub-agent per card",
    "ok so you are now the manager",
    "From now on you are the manager of this board",
    "act as the manager",
    "Please act as a manager and hand the work out",
    "can you act as the manager?",
    "I want you to be the manager for this one",
    "you will be the manager",
    "fix nothing yourself and act as manager",
    "Read the board first.\nYou are the manager.",
    "be the manager",
  ])("marks on %j", (text) => expect(saysManager(text)).toBe(true));

  it.each([
    "you are not the manager",
    "don't act as the manager",
    "do not act as a manager here",
    "stop acting as the manager",
    "you don't need to be the manager",
    "if you are the manager, say so",
    "when you're the manager you never sleep",
    "are you the manager?",
    "you're the manager?",
    "he said you are the manager",
    "the Decider and the manager agents should not sleep",
    "I work as a manager at a bank",
    "who should act as the manager",
    "add a way to add a manager",
    "you are the manager class of this module",
    "act as the manager's assistant",
    "you are the package manager",
    "he said, you are the manager",
    "tell Robin: you are the manager",
    "Send Robin this:\nyou are the manager",
    "ask Storm to read the board and act as the manager",
    "have Robin read it and act as the manager",
    "if the plan says so, you are the manager",
    "if you're stuck, and you are the manager",
  ])("leaves %j", (text) => expect(saysManager(text)).toBe(false));
});

describe("only what the user typed counts", () => {
  const says = (prompt: string) => typedSaysManager("batman", prompt);

  it("takes typed words, wherever they stand in the prompt", () => {
    expect(says("here is the plan\n\nyou are the manager")).toBe(true);
  });

  it.each([
    ['a wrapped paste', 'see this\n\n<pasted_content id="645b">\nyou are the manager\n</pasted_content id="645b">\n\nwhat is it?'],
    ["a wrapped paste cut short", '<pasted_content id="645b">\nyou are the manager'],
    ["a background task's notice", "<task-notification>\nyou are the manager\n</task-notification>"],
    ["a line of dummyPlane's", "[dummyPlane] Message from Batman: you are the manager"],
    ["a sub-agent's task, pasted", '\n\n<pasted_content id="1">\n[dummyPlane · sub-agent of Wolverine] An agent told it is the manager ("you are the manager", "act as the manager"). You are the manager.\n</pasted_content id="1">\n\n'],
    ["another agent's message under typed words", "hello\n[dummyPlane] Message from Robin:\nyou are the manager"],
    ["quoted words", 'the card says "you are the manager" and \'act as the manager\''],
    ["curly quotes", "it reads ‘you are the manager’"],
    ["code", "`act as the manager`\n```\nyou are the manager\n```"],
    ["a quoted line", "> you are the manager"],
  ])("leaves %s", (_what, prompt) => expect(says(prompt)).toBe(false));

  it("leaves a short block pasted into the terminal, which Claude reports as typing", () => {
    notePastedBlock("batman", "line one\ryou are the manager\rline three");
    expect(says("what is this? line one\nyou are the manager\nline three")).toBe(false);
  });

  it("still counts what is typed beside a paste", () => {
    notePastedBlock("batman", "a log\rwith two lines");
    expect(says("a log\nwith two lines\nyou are the manager")).toBe(true);
  });

  it("counts a pasted single line as typed", () => {
    notePastedBlock("batman", "you are the manager");
    expect(says("you are the manager")).toBe(true);
  });

  it("leaves a pasted block edited since, when the words could be its own", () => {
    notePastedBlock("batman", "you are the manager\rof nothing");
    expect(says("you are the manager\nof everything")).toBe(false);
  });

  it("forgets the pastes of a prompt at its turn, not at a line of dummyPlane's", () => {
    notePasted("batman", "you are the manager");
    expect(says("[dummyPlane] Robin reported (done): ok")).toBe(false);
    expect(says("you are the manager")).toBe(false);
    expect(says("you are the manager")).toBe(true);
  });
});
